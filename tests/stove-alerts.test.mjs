import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAlerts } from '../src/alerts.mjs';
import { readConfig, resolveConfig } from '../src/config.mjs';
import { buildPackage } from '../src/package-builder.mjs';
import { stoveTrace } from '../src/stove-cards.mjs';
import { buildView } from '../src/view.mjs';

const config = resolveConfig(readConfig(new URL('../config.json', import.meta.url)));
const withAlerts = (alerts = {}, extra = {}) => ({
  ...config, ...extra,
  alerts: { ...config.alerts, ...alerts, overFire: { ...config.alerts.overFire, ...alerts.overFire }, probeLost: { ...config.alerts.probeLost, ...alerts.probeLost } },
});
const byName = (list, name) => list.flatMap((t) => t.binary_sensor ?? []).find((s) => s.name === name);
const byId = (list, id) => list.find((a) => a.id === id);

test('over-fire threshold is the 900 band edge, not a second copy', () => {
  const moved = withAlerts({ overFire: { clearBelow: 920 } }, { flue: { ...config.flue, bands: config.flue.bands.map((b, i) => (i === 4 ? { ...b, below: 950 } : b)) } });
  const { template } = buildAlerts(moved);
  const state = byName(template, 'Wood stove over fire').state;
  assert.match(state, /t \| float >= 950 or/);
  assert.doesNotMatch(state, /900/);
});

test('over-fire sensor holds state through unavailable and has no attributes', () => {
  const sensor = byName(buildAlerts(config).template, 'Wood stove over fire');
  assert.match(sensor.state, /\{% else %\}\{\{ this\.state == 'on' \}\}\{% endif %\}/);
  assert.equal('attributes' in sensor, false);
  assert.match(sensor.state, /float >= 875/);
});

test('fire sensor is trigger-based, keeps state without a reading, and is not called "wood stove burning"', () => {
  const { template } = buildAlerts(config);
  const group = template.find((t) => t.binary_sensor.some((s) => s.name === 'Wood stove fire at last reading'));
  assert.ok(group.triggers.length === 1 && group.triggers[0].entity_id === config.entities.flue);
  const sensor = group.binary_sensor[0];
  assert.match(sensor.state, /float >= 400 or \(this\.state == 'on' and t \| float >= 350\)/);
  assert.match(sensor.state, /\{% else %\}\{\{ this\.state == 'on' \}\}/);
  assert.notEqual(sensor.unique_id, 'wood_stove_burning');
  assert.doesNotMatch(sensor.name, /burning/i);
});

test('the fire sensor release offset scales for a Celsius config', () => {
  const celsius = withAlerts({ probeLost: { above: 205 } }, { unit: '°C' });
  const sensor = byName(buildAlerts(celsius).template, 'Wood stove fire at last reading');
  assert.match(sensor.state, /t \| float >= 205 or \(this\.state == 'on' and t \| float >= 177\)/);
});

test('without notify only the persistent notification is created', () => {
  const { automation } = buildAlerts(config);
  for (const a of automation) {
    const calls = a.actions.filter((x) => x.action);
    assert.deepEqual(calls.map((c) => c.action), ['persistent_notification.create']);
  }
});

test('with notify the persistent notification is created first and a failing phone action cannot stop it', () => {
  const { automation } = buildAlerts(withAlerts({ notify: 'notify.mobile_app_my_phone' }));
  const over = byId(automation, 'wood_stove_over_fire_alert');
  const calls = over.actions.filter((x) => x.action);
  assert.deepEqual(calls.map((x) => x.action), ['persistent_notification.create', 'notify.mobile_app_my_phone']);
  const phone = calls[1];
  assert.equal(phone.continue_on_error, true);
  assert.deepEqual(phone.data.data, {
    tag: 'wood_stove_over_fire', ttl: 0, priority: 'high', channel: 'alarm_stream',
    push: { 'interruption-level': 'critical', sound: { name: 'default', critical: 1, volume: 1 } },
  });
  assert.match(phone.data.message, /Turn the air down/);
  assert.equal(calls[0].data.notification_id, phone.data.data.tag);
});

test('probe-lost phone alert is normal priority with its own stable tag', () => {
  const { automation } = buildAlerts(withAlerts({ notify: 'notify.mobile_app_my_phone' }));
  const lost = byId(automation, 'wood_stove_probe_lost_alert');
  const phone = lost.actions.find((x) => x.action === 'notify.mobile_app_my_phone');
  assert.deepEqual(phone.data.data, { tag: 'wood_stove_probe_lost' });
});

test('probe-lost timers use the config minutes and the dropout runs off the helper that ignores unavailable vs unknown', () => {
  const lost = byId(buildAlerts(withAlerts({ probeLost: { minutes: 7, frozenMinutes: 12 } })).automation, 'wood_stove_probe_lost_alert');
  const dropout = lost.triggers.find((t) => t.id === 'dropout');
  assert.equal(dropout.entity_id, config.entities.flueNotReporting);
  assert.deepEqual(dropout.for, { minutes: 7 });
  assert.deepEqual(lost.triggers.find((t) => t.id === 'frozen').for, { minutes: 12 });
  assert.ok(lost.triggers.some((t) => t.trigger === 'homeassistant' && t.event === 'start'));
  assert.equal(lost.mode, 'single');
});

test('over-fire automation waits overFire.minutes on the sensor, also from a Home Assistant start', () => {
  const over = byId(buildAlerts(withAlerts({ overFire: { minutes: 2 } })).automation, 'wood_stove_over_fire_alert');
  assert.deepEqual(over.triggers, [
    { id: 'sustained', trigger: 'state', entity_id: config.entities.overFire, to: 'on', for: { minutes: 2 } },
    { id: 'restart', trigger: 'homeassistant', event: 'start' },
  ]);
  assert.deepEqual(over.actions[0].then[0].timeout, { minutes: 2 });
  assert.equal(over.conditions.length, 1);
});

test('bad alert settings are rejected', () => {
  for (const notify of ['', 'my_phone', 'notify.', 'notify.a b', 'notify.x\nnotify.y', 5]) {
    assert.throws(() => buildAlerts(withAlerts({ notify })), TypeError, JSON.stringify(notify));
  }
  assert.throws(() => buildAlerts(withAlerts({ overFire: { clearBelow: 900 } })), RangeError);
  assert.throws(() => buildAlerts(withAlerts({ overFire: { clearBelow: 950 } })), RangeError);
  assert.throws(() => buildAlerts(withAlerts({ probeLost: { above: 40 } })), RangeError);
});

test('the package carries the alerts and keeps the existing hot-burn automations', () => {
  const pkg = buildPackage(config);
  const ids = pkg.automation.map((a) => a.id);
  assert.deepEqual(ids, ['wood_stove_count_hot_burn', 'wood_stove_log_burn_days', 'wood_stove_over_fire_alert', 'wood_stove_probe_lost_alert']);
  assert.ok(byName(pkg.template, 'Wood stove hot burn range'));
  assert.ok(byName(pkg.template, 'Wood stove flue not reporting'));
});

test('bands above 900 carry the advice; the trace card passes it through and omits it when absent', () => {
  const actions = config.flue.bands.map((b) => b.action);
  assert.deepEqual(actions, [undefined, undefined, undefined, undefined, undefined, 'Turn the air down', 'Turn the air down', 'Turn the air down']);
  assert.equal(config.flue.bands[5].label, 'Too hot');
  const trace = stoveTrace({ entity: config.entities.flue, hour: {}, flue: config.flue, unit: config.unit, sessionStart: 120, highClear: 875 });
  assert.equal(trace.bands[5].action, 'Turn the air down');
  assert.equal('action' in trace.bands[4], false);
});

test('the trace card gets the over-fire release point next to the over-fire line', () => {
  const card = (c) => {
    const found = [];
    JSON.stringify(buildView(c), (_, v) => { if (v?.type === 'custom:stove-trace') found.push(v); return v; });
    return found[0];
  };
  assert.deepEqual([card(config).high, card(config).highClear], [900, 875]);
  const celsius = resolveConfig(readConfig(new URL('../config.json', import.meta.url)), '°C');
  assert.deepEqual([card(celsius).unit, card(celsius).high, card(celsius).highClear], ['°C', 480, 470]);
  assert.deepEqual(Object.keys(card(config)).slice(0, 6), ['type', 'entity', 'unit', 'target', 'high', 'highClear']);
});

test('alert sensors take their names from the configured entity ids', () => {
  const entities = { ...config.entities, overFire: 'binary_sensor.stove_too_hot', flueNotReporting: 'binary_sensor.probe_is_silent', fireAtLastReading: 'binary_sensor.fire_is_lit' };
  const { template } = buildAlerts({ ...config, entities });
  const sensors = template.flatMap((t) => t.binary_sensor);
  assert.deepEqual(sensors.map((s) => [s.name, s.unique_id]), [
    ['Stove too hot', 'stove_too_hot'], ['Probe is silent', 'probe_is_silent'], ['Fire is lit', 'fire_is_lit'],
  ]);
  assert.throws(() => buildAlerts({ ...config, entities: { ...entities, overFire: 'sensor.stove_too_hot' } }), /entities\.overFire must look like binary_sensor\./);
});

test('the reference ladder still reads "Too hot, turn the air down"', () => {
  const found = [];
  JSON.stringify(buildView(config), (_, v) => { if (v && typeof v.content === 'string' && /Aim for/.test(v.content)) found.push(v.content); return v; });
  assert.equal(found.length, 1);
  assert.match(found[0], /^- \*\*900° and up\*\* Too hot, turn the air down$/m);
  assert.doesNotMatch(found[0], /Near probe limit, reading unreliable, turn/);
});
