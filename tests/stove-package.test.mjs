import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { readConfig, resolveConfig } from '../src/config.mjs';
import { ownEntity } from '../src/entity-id.mjs';
import { buildPackage } from '../src/package-builder.mjs';

const config = resolveConfig(readConfig(new URL('../config.json', import.meta.url)));
const renamed = (entities, hotBurn = {}) => ({ ...config, entities: { ...config.entities, ...entities }, hotBurn: { ...config.hotBurn, ...hotBurn } });
const automation = (pkg, id) => pkg.automation.find((a) => a.id === id);
const sensors = (pkg) => [...pkg.template.flatMap((t) => t.binary_sensor ?? []), ...pkg.sensor];

// Real Jinja, with stand-ins for the Home Assistant functions. Skipped where Python has no jinja2.
const hasJinja = spawnSync('python3', ['-c', 'import jinja2']).status === 0;
const render = (template, { now = '2026-12-22T10:00:00', states = {}, trigger = {} } = {}) => {
  const r = spawnSync('python3', ['-I', new URL('./render-template.py', import.meta.url).pathname], { input: JSON.stringify({ template, now, states, trigger }), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().toLowerCase();
};
const jinja = { skip: hasJinja ? false : 'python3 with jinja2 is not installed' };

// Home Assistant makes an entity id from the name: lowercase, anything else becomes "_".
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

// --- 1. names follow the entity ids

test('default names are the ones the package always had', () => {
  const pkg = buildPackage(config);
  assert.deepEqual(sensors(pkg).map((s) => s.name), [
    'Wood stove hot burn range', 'Wood stove over fire', 'Wood stove flue not reporting', 'Wood stove fire at last reading',
    'Wood stove flue high last hour', 'Wood stove flue average last hour', 'Wood stove flue low last hour', 'Wood stove hot burn today',
  ]);
  assert.deepEqual(Object.values(pkg.input_text).map((h) => h.name), ['Wood stove burn days']);
  assert.deepEqual(Object.values(pkg.input_datetime).map((h) => h.name), ['Wood stove last hot burn']);
  assert.deepEqual(Object.values(pkg.counter).map((h) => h.name), ['Wood stove hot burns']);
});

test('a renamed entity id gives a name that Home Assistant turns back into the same id', () => {
  const entities = {
    hotBurnRange: 'binary_sensor.stove_in_hot_range', hotBurnToday: 'sensor.stove_hot_time_today',
    flueHighLastHour: 'sensor.stove_peak_last_hour', flueAverageLastHour: 'sensor.stove_average_last_hour', flueLowLastHour: 'sensor.stove_low_last_hour',
    overFire: 'binary_sensor.stove_too_hot', flueNotReporting: 'binary_sensor.stove_probe_silent', fireAtLastReading: 'binary_sensor.stove_fire_lit',
    burnDays: 'input_text.stove_2_burn_days', lastHotBurn: 'input_datetime.stove_last_hot', hotBurnCount: 'counter.stove_hot_days',
  };
  const pkg = buildPackage(renamed(entities));
  const created = [...sensors(pkg)];
  const byId = Object.fromEntries(created.map((s) => [s.unique_id, s.name]));
  for (const key of ['hotBurnRange', 'hotBurnToday', 'flueHighLastHour', 'flueAverageLastHour', 'flueLowLastHour', 'overFire', 'flueNotReporting', 'fireAtLastReading']) {
    const id = entities[key].split('.')[1];
    assert.ok(byId[id], `${key} was not created as ${id}`);
    assert.equal(slug(byId[id]), id, `${key}: name "${byId[id]}" does not round-trip`);
  }
  assert.equal(byId.stove_in_hot_range, 'Stove in hot range');
  assert.deepEqual(Object.keys(pkg.input_text), ['stove_2_burn_days']);
  assert.equal(pkg.input_text.stove_2_burn_days.name, 'Stove 2 burn days');
  assert.equal(slug(pkg.input_text.stove_2_burn_days.name), 'stove_2_burn_days');
  assert.deepEqual(Object.keys(pkg.input_datetime), ['stove_last_hot']);
  assert.deepEqual(Object.keys(pkg.counter), ['stove_hot_days']);
  // the automations still point at the configured ids
  const count = automation(pkg, 'wood_stove_count_hot_burn');
  assert.equal(count.triggers[0].entity_id, 'sensor.stove_hot_time_today');
  assert.equal(count.actions[0].target.entity_id, 'counter.stove_hot_days');
  assert.ok(!JSON.stringify(pkg).includes('wood_stove_hot_burn_today'));
});

test('an entity id with the wrong domain or characters that would not round-trip is rejected', () => {
  const bad = {
    hotBurnToday: ['binary_sensor.wood_stove_hot_burn_today', 'sensor.', 'sensor', 'sensor.a.b', 'sensor.Wood_stove', 'sensor.wood-stove', 'sensor.wood__stove', 'sensor._wood', 'sensor.wood_', 'sensor.wood stove', 'sensor.wöod', '', null, 5],
    hotBurnRange: ['sensor.wood_stove_hot_burn_range'],
    overFire: ['sensor.wood_stove_over_fire', 'binary_sensor.over__fire'],
    flueNotReporting: ['binary_sensor.'],
    fireAtLastReading: ['input_boolean.fire'],
    flueHighLastHour: ['binary_sensor.high'],
    burnDays: ['sensor.burn_days'],
    lastHotBurn: ['input_text.last'],
    hotBurnCount: ['input_number.count'],
  };
  for (const [key, values] of Object.entries(bad)) {
    for (const value of values) {
      assert.throws(() => buildPackage(renamed({ [key]: value })), (e) => e instanceof TypeError && e.message.includes(`entities.${key}`), `${key}=${JSON.stringify(value)}`);
    }
  }
  assert.throws(() => buildPackage(renamed({ hotBurnToday: undefined })), /entities\.hotBurnToday/);
  assert.deepEqual(ownEntity({ x: 'sensor.a1_b2' }, 'x', 'sensor'), { id: 'a1_b2', name: 'A1 b2' });
});

// --- 2. install day: a new input_datetime is today 00:00:00

const countCondition = (hours) => automation(buildPackage(config), 'wood_stove_count_hot_burn').conditions[0].value_template.replace(/0\.5833/g, String(hours));
const reading = (state, at) => ({ state: String(state), last_updated: at });
const count = (last, { value = 0.6, at = '2026-12-22T18:30:00', hours = 0.5833 } = {}) =>
  render(countCondition(hours), { states: { [config.entities.lastHotBurn]: { state: last } }, trigger: { to_state: reading(value, at) } });

test('the first hot burn on install day is counted: midnight means never', jinja, () => {
  assert.equal(count('2026-12-22 00:00:00'), 'true');
  assert.equal(count('1970-01-01 00:00:00'), 'true');
  assert.equal(count('2026-12-22 00:00:01'), 'false');
  assert.equal(count('2026-12-22 08:15:00'), 'false');
  assert.equal(count('2026-12-21 19:40:12'), 'true');
  assert.equal(count('unknown'), 'true');
  assert.equal(count('unavailable'), 'true');
});

// --- 3. a target reached while Home Assistant was down

test('the count runs on every change of the hot-burn sensor, not on a crossing', () => {
  const a = automation(buildPackage(config), 'wood_stove_count_hot_burn');
  assert.deepEqual(a.triggers, [{ trigger: 'state', entity_id: config.entities.hotBurnToday }]);
  assert.equal(a.mode, 'queued');
  assert.doesNotMatch(JSON.stringify(a), /numeric_state/);
  assert.match(a.conditions[0].value_template, /seen\.state \| float >= 0\.5833/);
  assert.equal(a.actions[0].action, 'counter.increment');
  assert.equal(a.actions[1].data.timestamp, '{{ trigger.to_state.last_updated.timestamp() }}');
});

test('it counts at or above the target, once per day, and by the day of the reading', jinja, () => {
  assert.equal(count('2026-12-21 20:00:00', { value: 0.5833 }), 'true', 'exactly the target');
  assert.equal(count('2026-12-21 20:00:00', { value: 0.58 }), 'false', 'just below');
  assert.equal(count('2026-12-21 20:00:00', { value: 3 }), 'true', 'far above: a burn that finished while HA was down');
  assert.equal(count('2026-12-22 18:00:00', { value: 3 }), 'false', 'already counted today');
  for (const value of ['unavailable', 'unknown', '', 'nan']) assert.equal(count('2026-12-21 20:00:00', { value }), 'false', value);
  // the day is the day of the reading, even if the automation runs after midnight
  assert.equal(count('2026-12-21 23:59:58', { value: 0.7, at: '2026-12-21T23:59:59.900000' }), 'false', 'counted already at 23:59:58 that day');
  assert.equal(count('2026-12-20 20:00:00', { value: 0.7, at: '2026-12-21T23:59:59.900000' }), 'true');
  assert.equal(count('2026-12-21 23:59:59', { value: 0.7, at: '2026-12-22T00:00:20' }), 'true', 'a new day counts again');
  // run by hand from Developer tools: no reading, nothing to count
  assert.equal(render(countCondition(0.5833), { states: { [config.entities.lastHotBurn]: { state: 'unknown' } }, trigger: {} }), 'false');
  assert.equal(render(countCondition(0.5833), { states: {}, trigger: { to_state: null } }), 'false');
});

// --- 4. a probe dropout above the threshold is not a burn day

const logCondition = automation(buildPackage(config), 'wood_stove_log_burn_days').conditions[0].value_template;
const logged = (id, { from, to = '500', hot = '0', flue = '300' } = {}) => render(logCondition, {
  states: { [config.entities.hotBurnToday]: { state: hot }, [config.entities.flue]: { state: flue } },
  trigger: { id, ...(from === undefined ? {} : { from_state: from === null ? null : { state: from } }), to_state: { state: to } },
});

test('cold start and warm reload need a real reading at or below the threshold before the rise', jinja, () => {
  for (const [id, limit] of [['cold_start', 120], ['warm_reload', 400]]) {
    assert.equal(logged(id, { from: String(limit - 30) }), 'true', `${id} from a real reading`);
    assert.equal(logged(id, { from: String(limit) }), 'true', `${id} from exactly the limit`);
    assert.equal(logged(id, { from: '20.5' }), 'true');
    for (const from of ['unavailable', 'unknown', '', 'None', String(limit + 1), '900', null]) assert.equal(logged(id, { from }), 'false', `${id} from ${JSON.stringify(from)}`);
    assert.equal(logged(id), 'false', `${id} without a previous state`);
  }
});

test('progress and midday still log, and use their own tests', jinja, () => {
  assert.equal(logged('progress', { hot: '0.2' }), 'true');
  assert.equal(logged('progress', { hot: '0' }), 'false');
  assert.equal(logged('progress', { hot: 'unavailable' }), 'false');
  assert.equal(logged('midday', { flue: '351' }), 'true');
  assert.equal(logged('midday', { flue: '350' }), 'false');
  assert.equal(logged('midday', { flue: 'unavailable' }), 'false');
});

test('the thresholds in the log conditions come from the config', () => {
  const c = automation(buildPackage(renamed({}, { burnAbove: 60, reloadAbove: 333, middayAbove: 222 })), 'wood_stove_log_burn_days');
  assert.match(c.conditions[0].value_template, /before \| float <= 60\)/);
  assert.match(c.conditions[0].value_template, /before \| float <= 333\)/);
  assert.match(c.conditions[0].value_template, /> 222/);
});

// --- 5. yesterday's minutes just after midnight

const logValue = automation(buildPackage(config), 'wood_stove_log_burn_days').actions[0].data.value;
const written = ({ log = 'unknown', hot = '0.63', updated = '2026-12-22T00:00:20', now = '2026-12-22T00:00:30' } = {}) => render(logValue, {
  now,
  states: { [config.entities.burnDays]: { state: log }, [config.entities.hotBurnToday]: { state: hot, last_updated: updated } },
});

test('the hot-burn sensor counts only if it was updated today', jinja, () => {
  assert.equal(written({ updated: '2026-12-22T00:00:20' }), '2026-12-22:37');
  assert.equal(written({ updated: '2026-12-21T23:59:54' }), '2026-12-22:0', 'still holding yesterday');
  assert.equal(written({ updated: '2026-12-21T23:59:54', log: '2026-12-21:42' }), '2026-12-21:42,2026-12-22:0');
  assert.equal(written({ updated: '2026-12-22T09:00:00', now: '2026-12-22T21:00:00' }), '2026-12-22:37');
  assert.equal(written({ updated: '2026-12-20T09:00:00', now: '2026-12-22T21:00:00', hot: '0' }), '2026-12-22:0');
  assert.equal(written({ hot: 'unavailable' }), '2026-12-22:0');
});

test('the log keeps its existing behaviour: higher minutes win, newest days kept, bad parts dropped', jinja, () => {
  assert.equal(written({ log: '2026-12-22:50', hot: '0.5' }), '2026-12-22:50');
  assert.equal(written({ log: '2026-12-22:10', hot: '0.5' }), '2026-12-22:30');
  assert.equal(written({ log: 'junk,2026-12-20:5,a:b:c', hot: '0.5' }), '2026-12-20:5,2026-12-22:30');
  assert.equal(written({ log: 'unavailable' }), '2026-12-22:37');
  const days = Array.from({ length: 14 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}:1440`).join(',');
  const kept = written({ log: days, hot: '0.1' }).split(',');
  assert.equal(kept.length, 14);
  assert.equal(kept[0], '2026-12-02:1440');
  assert.equal(kept.at(-1), '2026-12-22:6');
});

test('the log template reads the sensor by its configured id', () => {
  const t = automation(buildPackage(renamed({ hotBurnToday: 'sensor.stove_hot_time_today' })), 'wood_stove_log_burn_days').actions[0].data.value;
  assert.match(t, /states\['sensor\.stove_hot_time_today'\]/);
  assert.doesNotMatch(t, /wood_stove_hot_burn_today/);
});

// --- 6. keepDays and the 255-character helper

test('keepDays above 16 is rejected before the log can overflow', () => {
  const worstCase = (days) => Array.from({ length: days }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}:1440`).join(',');
  assert.equal(worstCase(16).length, 255);
  assert.equal(worstCase(17).length, 271);
  assert.equal(buildPackage(renamed({}, { keepDays: 16 })).input_text.wood_stove_burn_days.max, 255);
  for (const keepDays of [17, 20, 100]) {
    assert.throws(() => buildPackage(renamed({}, { keepDays })), (e) => e instanceof RangeError && /hotBurn\.keepDays is \d+/.test(e.message) && /255-character/.test(e.message) && /1 to 16/.test(e.message), String(keepDays));
  }
  for (const keepDays of [0, -1, 1.5, '14', null, undefined, NaN]) assert.throws(() => buildPackage(renamed({}, { keepDays })), /hotBurn\.keepDays/, String(keepDays));
  for (const keepDays of [1, 7, 14, 16]) assert.doesNotThrow(() => buildPackage(renamed({}, { keepDays })), String(keepDays));
});
