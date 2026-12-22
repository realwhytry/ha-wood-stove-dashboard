import assert from 'node:assert/strict';
import test from 'node:test';
import { MINUTE, flueStatus, lastGood } from '../dashboard/stove-data.js';

const NOW = Date.parse('2026-12-22T18:00:00Z');

const bands = [
  { below: 100, label: 'Cold' },
  { below: 400, label: 'Low temperature' },
  { below: 900, label: 'Hot burn' },
  { below: 1050, label: 'Too hot', action: 'Turn the air down' },
  { below: 1112, label: 'Near probe limit, reading unreliable', action: 'Turn the air down' },
  { below: null, label: 'Probe limit reached', action: 'Turn the air down' },
];

const legacy = bands.map(({ action, ...band }, i) => i === 3 ? { ...band, label: 'Too hot, turn the air down' } : band);
const config = { unit: '°F', high: 900, bands, offline: 'Sensor offline' };
const summary = { change: 41, swing: 41 };
const still = { change: 0, swing: 0 };

const status = (value, over = {}) => {
  const { age = 0, attributes, input = {} } = over;
  const state = value === undefined ? undefined
    : { state: String(value), attributes, last_changed: new Date(NOW - age).toISOString() };

  return flueStatus({ state, connected: true, now: NOW, config, summary, phase: null, lastGood: null, ...input, ...over.input });
};

test('over-fire starts at exactly the high limit and ends below it', () => {
  for (const [value, over] of [[899.75, false], [900, true], [1049, true], [1050, true], [1111, true], [1112, true], [1300, true]]) {
    assert.equal(status(value).tone === 'over', over, String(value));
    assert.equal(status(value).alert, over ? 'over' : null, String(value));
  }

  const hot = status(946);
  assert.equal(hot.primary, 'Turn the air down');
  assert.equal(hot.secondary, 'Too hot, up 41° in 2 min');
  assert.equal(hot.number, '946');
});

test('the action stays at every value above high, with the band label and trend below it', () => {
  for (const [value, label] of [[1049, 'Too hot'], [1050, 'Near probe limit, reading unreliable'], [1111, 'Near probe limit, reading unreliable'], [1112, 'Probe limit reached'], [2000, 'Probe limit reached']]) {
    const s = status(value);
    assert.equal(s.primary, 'Turn the air down');
    assert.equal(s.secondary, label + ', up 41° in 2 min');
  }
});

test('legacy bands with no action use the label once, then the trend', () => {
  const at = value => status(value, { input: { config: { ...config, bands: legacy } } });

  assert.equal(at(946).primary, 'Too hot, turn the air down');
  assert.equal(at(946).secondary, 'Up 41° in 2 min');
  assert.equal(at(1112).primary, 'Too hot, turn the air down');
  assert.equal(at(1112).secondary, 'Probe limit reached, up 41° in 2 min');
  assert.equal(at(899.75).tone, 'normal');

  for (const value of [946, 1060, 1200]) {
    const s = at(value);
    assert.ok(!s.secondary.includes('turn the air down'), s.secondary);
  }
});

test('missing or unusable limits never throw and never invent an alarm', () => {
  assert.equal(status(950, { input: { config: { ...config, high: undefined } } }).tone, 'normal');
  assert.equal(status(950, { input: { config: { unit: '°F', high: 900 } } }).primary.length > 0, true);
  assert.equal(status(null).tone, 'problem');
  assert.equal(status('unavailable').primary, 'Sensor offline');
  assert.equal(status('').alert, 'offline');
});

test('a reading in the wrong unit shows no number and says so', () => {
  const s = status(500, { attributes: { unit_of_measurement: '°C' } });

  assert.equal(s.number, null);
  assert.equal(s.primary, 'Sensor reports °C, dashboard expects °F');
  assert.equal(s.alert, 'unit');
  assert.equal(s.tone, 'problem');
  assert.equal(status(950, { attributes: { unit_of_measurement: '°C' } }).tone, 'problem');
  assert.equal(status(500, { attributes: { unit_of_measurement: '°F' } }).number, '500');
  assert.equal(status(500, { attributes: { unit_of_measurement: '' } }).number, '500');
  assert.equal(status(500, { attributes: {} }).number, '500');
  assert.equal(status(500, { input: { config: { ...config, unit: '°C' } }, attributes: { unit_of_measurement: '°F' } }).primary, 'Sensor reports °F, dashboard expects °C');
  assert.equal(status(500, { input: { config: { ...config, unit: '°C' } }, attributes: { unit_of_measurement: '°C' } }).number, '500');
});

test('a hot reading unchanged for more than 10 minutes is frozen, and the boundary is exact', () => {
  assert.equal(status(500, { age: 10 * MINUTE }).tone, 'normal');
  assert.equal(status(500, { age: 10 * MINUTE + 1 }).tone, 'frozen');

  const s = status(500, { age: 12 * MINUTE + 5000 });
  assert.equal(s.tone, 'frozen');
  assert.equal(s.primary, 'No change for 12 min');
  assert.equal(s.secondary, 'Check the probe');
  assert.equal(s.alert, null);
  assert.equal(status(100, { age: 15 * MINUTE }).tone, 'frozen');
  assert.equal(status(99.9, { age: 15 * MINUTE }).tone, 'normal');
  assert.equal(status(500, { age: 75 * MINUTE }).primary, 'No change for 1h 15m');
});

test('over-fire wins over a frozen probe and keeps the notice as its second line', () => {
  const s = status(950, { age: 12 * MINUTE });

  assert.equal(s.tone, 'over');
  assert.equal(s.primary, 'Turn the air down');
  assert.equal(s.secondary, 'No change for 12 min. Check the probe');
});

test('a cold unchanged probe is steady and never an alarm', () => {
  const s = status(72, { age: 3 * 60 * MINUTE });

  assert.equal(s.tone, 'normal');
  assert.equal(s.primary, 'Steady');
  assert.equal(s.secondary, 'Cold');
  assert.equal(s.alert, null);
  assert.equal(status(99.9, { age: 30 * MINUTE }).primary, 'Steady');
});

test('between the live window and the frozen limit the existing last-change text stays', () => {
  const s = status(500, { age: 3 * MINUTE });

  assert.equal(s.tone, 'normal');
  assert.equal(s.primary, 'Last change 3 min ago');
  assert.equal(s.secondary, 'Hot burn');
});

test('normal readings keep the trend and the phase over the band label', () => {
  const falling = { change: -41, swing: 41 };

  assert.deepEqual([status(500).primary, status(500).secondary], ['Up 41° in 2 min', 'Hot burn']);
  assert.equal(status(500, { input: { phase: 'Cooling down', summary: falling } }).secondary, 'Cooling down');
  assert.equal(status(500, { input: { phase: 'Cooling down', summary: falling } }).phase, 'Cooling down');
  assert.equal(status(500, { age: 3 * MINUTE, input: { phase: 'Cooling down', summary: falling } }).phase, null);
  assert.equal(status(500, { input: { summary: still } }).primary, 'Steady over 2 min');
});

test('a phase the shown 2-minute trend contradicts falls back to the band label', () => {
  const up = { change: 41, swing: 41 };
  const down = { change: -41, swing: 41 };
  const quiet = { change: 1, swing: 1 };
  const flat = { change: 0.2, swing: 30 };
  const at = (phase, summary, extra = {}) => status(500, { input: { phase, summary, ...extra } });

  for (const [phase, summary, kept] of [
    ['Cooling down', up, false], ['Cooling down', down, true], ['Cooling down', still, true], ['Cooling down', quiet, true], ['Cooling down', flat, true],
    ['Warming up', down, false], ['Warming again', down, false], ['Starting up', down, false],
    ['Warming up', up, true], ['Starting up', still, true], ['Warming again', flat, true],
  ]) {
    const s = at(phase, summary);

    assert.equal(s.phase, kept ? phase : null, phase + ' ' + JSON.stringify(summary));
    assert.equal(s.secondary, kept ? phase : 'Hot burn');
  }

  // No trend yet: the phase is not opposed by anything.
  assert.equal(at('Cooling down', { change: null, swing: null }).phase, 'Cooling down');
  // The same rule in °C, where a degree of swing counts for more.
  const metric = { ...config, unit: '°C', high: 480, bands: [{ below: 40, label: 'Cold' }, { below: 480, label: 'Hot' }, { below: null, label: 'Too hot', action: 'Turn the air down' }] };
  const c = (phase, summary) => status(300, { input: { config: metric, phase, summary } }).phase;

  assert.equal(c('Cooling down', { change: 3, swing: 3 }), null);
  assert.equal(c('Cooling down', { change: 0.4, swing: 0.9 }), 'Cooling down');
  assert.equal(c('Warming up', { change: -3, swing: 3 }), null);
});

test('the band label keeps its band until the reading is clearly below the edge, and rises at once', () => {
  const shown = (value, band) => status(value, { input: { band } });
  const hot = shown(905).band;

  assert.equal(hot.label, 'Too hot');
  // Remembered "Too hot" stays through a dip just under 900, but the red header ends there.
  const dip = shown(899, hot);
  assert.equal(dip.band.label, 'Too hot');
  assert.equal(dip.tone, 'normal');
  assert.equal(dip.secondary, 'Too hot');
  assert.equal(dip.number, '899');
  assert.equal(shown(897, hot).band.label, 'Hot burn');
  assert.equal(shown(899.6, shown(905).band).number, '900');
  assert.equal(shown(899.6).number, '<900');
  assert.equal(shown(899.6).band.label, 'Hot burn');
  assert.equal(shown(900, shown(890).band).band.label, 'Too hot');
  // Outages and a wrong unit end the memory so the next reading starts fresh.
  assert.equal(status('unavailable', { input: { band: hot } }).band, null);
  assert.equal(status(500, { input: { band: hot }, attributes: { unit_of_measurement: '°C' } }).band, null);
  assert.equal(status(899, { input: { connected: false, band: hot } }).band, null);
});

test('the red header holds from the limit down to highClear and then ends', () => {
  const clear = { ...config, highClear: 875 };
  const at = (value, over) => status(value, { input: { config: clear, over } });

  assert.equal(at(899, false).tone, 'normal');
  assert.equal(at(900, false).tone, 'over');
  assert.equal(at(900, false).episode, true);
  assert.equal(at(899.9, true).tone, 'over');
  assert.equal(at(875, true).tone, 'over');
  assert.equal(at(874.9, true).tone, 'normal');
  assert.equal(at(874.9, true).episode, false);
  assert.equal(at(880, false).tone, 'normal');
  assert.equal(at(880, false).episode, false);

  // A flapping reading is one episode: the same alert key throughout, so it is spoken once.
  let over = false;
  const keys = [899, 900, 899, 901, 876, 899.9, 900, 875, 874].map(value => {
    const s = at(value, over);
    over = s.episode;

    return s.alert;
  });

  assert.deepEqual(keys, [null, 'over', 'over', 'over', 'over', 'over', 'over', 'over', null]);

  // Inside the hold zone the action stays, and the label names the band the number is in.
  const held = at(880, true);

  assert.equal(held.primary, 'Turn the air down');
  assert.equal(held.secondary, 'Hot burn, up 41° in 2 min');
  assert.equal(held.number, '880');
  assert.equal(held.announcement, 'Flue 880°. Turn the air down');
  assert.equal(at(899.9, true).secondary, 'Hot burn, up 41° in 2 min');
  assert.equal(at(950, true).secondary, 'Too hot, up 41° in 2 min');
});

test('without highClear the header ends at the limit, and a clear level above it is capped', () => {
  assert.equal(status(899.9, { input: { over: true } }).tone, 'normal');
  assert.equal(status(900, { input: { over: true } }).tone, 'over');
  assert.equal(status(899.9, { input: { over: true, config: { ...config, highClear: 950 } } }).tone, 'normal');
  assert.equal(status(899.9, { input: { over: true, config: { ...config, highClear: null } } }).tone, 'normal');
  assert.equal(status(899.9, { input: { over: true, config: { ...config, highClear: 'x' } } }).tone, 'normal');
  assert.equal(status(880, { input: { over: true, config: { ...config, high: undefined, highClear: 875 } } }).tone, 'normal');
});

test('an outage ends the red header but a hot return is red again, a cooler one is not', () => {
  const clear = { ...config, highClear: 875 };
  const out = status('unavailable', { input: { config: clear, over: true } });

  assert.equal(out.tone, 'problem');
  assert.equal(out.episode, true);
  assert.equal(status(870, { input: { connected: false, config: clear, over: true } }).episode, true);
  assert.equal(status('unavailable', { input: { config: clear, over: false } }).episode, false);
  assert.equal(status(880, { input: { config: clear, over: out.episode } }).tone, 'over');
  assert.equal(status(870, { input: { config: clear, over: out.episode } }).tone, 'normal');
  assert.equal(status(870, { input: { config: clear, over: out.episode } }).episode, false);
  // A wrong unit is not a measurement, so it does not carry an episode.
  assert.equal(status(950, { input: { config: clear, over: true }, attributes: { unit_of_measurement: '°C' } }).episode, false);
});

test('the red header drops "waiting for 2 min of data" and shows just the label', () => {
  const waiting = { change: null, swing: null };
  const s = status(946, { input: { summary: waiting } });

  assert.equal(s.tone, 'over');
  assert.equal(s.secondary, 'Too hot');
  assert.equal(s.primary, 'Turn the air down');
  assert.equal(status(1112, { input: { summary: waiting } }).secondary, 'Probe limit reached');
  assert.equal(status(946, { input: { summary: waiting, config: { ...config, bands: legacy } } }).secondary, '');
  assert.equal(status(946, { age: 12 * MINUTE, input: { summary: waiting } }).secondary, 'No change for 12 min. Check the probe');
  // The ordinary header still says it.
  assert.equal(status(500, { input: { summary: waiting } }).primary, 'Waiting for 2 min of data');
  // A stale reading shows its age, not the waiting text.
  assert.equal(status(946, { age: 3 * MINUTE, input: { summary: waiting } }).secondary, 'Too hot, last change 3 min ago');
});

test('offline and lost keep the dash and fill the second line from the last good reading', () => {
  const good = { time: Date.parse('2026-12-22T13:41:00'), value: 870.4 };
  const off = status('unavailable', { input: { lastGood: good } });

  assert.equal(off.number, null);
  assert.equal(off.primary, 'Sensor offline');
  assert.match(off.secondary, /^Last 870° at 1:41\s?PM$/i);
  assert.equal(off.alert, 'offline');

  const lost = status(870, { input: { connected: false, lastGood: good } });
  assert.equal(lost.primary, 'Connection lost');
  assert.equal(lost.alert, 'lost');
  assert.match(lost.secondary, /^Last 870° at/);
  assert.equal(status('unavailable').secondary, '');
  assert.equal(status(undefined, { input: { connected: false } }).secondary, '');
  assert.equal(status(870, { input: { connected: false } }).number, null);
});

test('only entering over-fire, probe loss, connection loss or a unit mismatch is announced', () => {
  const announced = [status(950), status('unavailable'), status(870, { input: { connected: false } }), status(500, { attributes: { unit_of_measurement: '°C' } })];

  assert.deepEqual(announced.map(s => s.alert), ['over', 'offline', 'lost', 'unit']);
  assert.ok(announced.every(s => s.announcement));
  assert.equal(announced[0].announcement, 'Flue 950°. Turn the air down');

  for (const quiet of [status(500), status(500, { age: 20 * MINUTE }), status(72, { age: 20 * MINUTE }), status(899.75)]) {
    assert.equal(quiet.alert, null);
    assert.equal(quiet.announcement, null);
  }

  // The same continuing state keeps the same alert key, so the card speaks once.
  assert.equal(status(950).alert, status(1200, { age: 20 * MINUTE }).alert);
});

test('°C configs use their own high limit and suffix', () => {
  const metric = { unit: '°C', high: 480, bands: [{ below: 40, label: 'Cold' }, { below: 480, label: 'Hot' }, { below: null, label: 'Too hot', action: 'Turn the air down' }] };
  const at = value => status(value, { input: { config: metric, summary: { change: 3, swing: 3 } } });

  assert.equal(at(479.9).tone, 'normal');
  assert.equal(at(480).tone, 'over');
  assert.equal(at(480).announcement, 'Flue 480°C. Turn the air down');
  assert.equal(at(480).secondary, 'Too hot, up 3°C in 2 min');
});

test('a full °C ladder holds its bands, clear level and offline text with °C throughout', () => {
  const ladder = [40, 200, 290, 400, 480, 565, 600, null].map((below, i) => ({
    below, label: ['Cold', 'Low', 'Below target', 'Sweet spot', 'Hot burn', 'Too hot', 'Near limit', 'Limit'][i], action: i >= 5 ? 'Turn the air down' : undefined,
  }));

  const metric = { unit: '°C', high: 480, highClear: 470, bands: ladder, offline: 'Sensor offline' };
  const at = (value, extra = {}) => status(value, { input: { config: metric, summary: { change: -6, swing: 6 }, ...extra } });

  assert.equal(at(289.6).number, '<290');
  assert.equal(at(289.6).band.label, 'Below target');
  assert.equal(at(289.6, { band: ladder[3] }).number, '290');
  assert.equal(at(288, { band: ladder[3] }).band.label, 'Below target');
  assert.equal(at(479.9).tone, 'normal');
  assert.equal(at(480).tone, 'over');
  assert.equal(at(475, { over: true }).tone, 'over');
  assert.equal(at(470, { over: true }).tone, 'over');
  assert.equal(at(469.9, { over: true }).tone, 'normal');
  assert.equal(at(475, { over: true }).secondary, 'Hot burn, down 6°C in 2 min');
  assert.equal(at(475, { over: true }).announcement, 'Flue 475°C. Turn the air down');
  assert.equal(at(570).announcement, 'Flue 570°C. Turn the air down');
  assert.equal(at(570).secondary, 'Near limit, down 6°C in 2 min');
  assert.equal(at(300, { phase: 'Cooling down' }).secondary, 'Cooling down');
  assert.equal(at(300, { phase: 'Warming up' }).secondary, 'Sweet spot');
  assert.match(status('unavailable', { input: { config: metric, lastGood: { time: NOW, value: 301.6 } } }).secondary, /^Last 302°C at/);
  assert.equal(status(300, { attributes: { unit_of_measurement: '°F' }, input: { config: metric } }).primary, 'Sensor reports °F, dashboard expects °C');
  assert.equal(status(20, { age: 15 * MINUTE, input: { config: metric } }).primary, 'Steady');
  assert.equal(status(41, { age: 15 * MINUTE, input: { config: metric } }).tone, 'frozen');
});

test('lastGood skips breaks in the trace', () => {
  assert.equal(lastGood([]), null);
  assert.equal(lastGood([{ time: 1, value: null }]), null);
  assert.deepEqual(lastGood([{ time: 1, value: 5 }, { time: 2, value: null }]), { time: 1, value: 5 });
});
