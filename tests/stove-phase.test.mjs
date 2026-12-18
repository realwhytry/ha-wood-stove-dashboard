import assert from 'node:assert/strict';
import test from 'node:test';
import { BUCKET, MINUTE, fluePhases, dailyMinutes, priorHeat, traceCooling } from '../dashboard/stove-data.js';

// Keep the reference thresholds independent of the installer's config.json.
const trace = { unit: '°F', bands: [{ below: 100 }, { below: 400 }], target: [550, 750] };

const samples = values => values.map((value, i) => ({ value, time: i * MINUTE }));

const phases = values => fluePhases(samples(values), trace);

const flat = n => Array(10).fill(n);

test('a five-degree move must persist for two minutes after a full ten-minute window', () => {
  const rising = phases([...flat(251), 256, 256, 256]);
  assert.deepEqual(rising.slice(-3), [null, null, 'Warming up']);
  assert.equal(phases([...flat(261), 256, 256, 256]).at(-1), 'Cooling down');
  assert.equal(phases([...flat(260), 256, 256, 256]).at(-1), null);
  assert.equal(phases([...flat(261), 256, 261, 256]).at(-1), null);
});

test('remember an earlier hot flue through a rebound and clear that memory on a cold start', () => {
  assert.equal(phases([80, ...flat(180), 210, 230, 256]).at(-1), 'Starting up');
  assert.equal(phases([450, ...flat(180), 210, 230, 256]).at(-1), 'Warming again');
  assert.equal(phases([450, 80, ...flat(180), 210, 230, 256]).at(-1), 'Starting up');
  assert.equal(phases([...flat(530), 490, 480, 460]).at(-1), 'Cooling down');

  for (const value of [90, 550, 750, 900, 1100]) {
    assert.equal(phases([...flat(310), 250, 210, 200, value]).at(-1), null);
  }
});

test('unavailable samples or a long gap break direction evidence', () => {
  const rows = samples([...flat(300), 200, 200, 200, 185]);
  rows[13].time += MINUTE;
  assert.equal(fluePhases(rows, trace).at(-1), null);
  assert.equal(phases([...flat(300), 220, 220, 220, null, 200]).at(-1), null);
});

test('five-minute chart needs two agreeing deltas, hourly means cannot resolve a ten-minute trend', () => {
  const history = [520, 510, 460, 430].map((value, i) => ({time: i * BUCKET, value}));
  assert.deepEqual(fluePhases(history, trace, BUCKET), [null, null, null, 'Cooling down']);
  assert.deepEqual(fluePhases(history, trace, 60 * MINUTE), [null, null, null, null]);
});

test('hot minutes remain visible after reaching the goal', () => {
  assert.equal(dailyMinutes(null, 35), 'Unavailable');
  assert.equal(dailyMinutes(17 / 60, 35), '17 of 35 min');
  assert.equal(dailyMinutes(0.5833, 35), '34 of 35 min');
  assert.equal(dailyMinutes(35 / 60, 35), '35 min · Target met');
  assert.equal(dailyMinutes(84 / 60, 35), '84 min · Target met');
});

test('older history distinguishes warm rebounds from cold starts without guessing across gaps', () => {
  const rows = [470, 340, 260].map((max, i) => ({start: i * BUCKET, max}));

  assert.equal(priorHeat(rows, 3 * BUCKET, trace.bands), true);
  assert.equal(priorHeat(rows, 6 * BUCKET, trace.bands), null);
  rows[1].max = 90;
  assert.equal(priorHeat(rows, 3 * BUCKET, trace.bands), false);
});

test('brief fluctuations do not interrupt a sustained decline or suppress a warning', () => {
  const history = Array.from({ length: 901 }, (_, i) => ({
    time: i * 1000, value: 270 - i / 90 + (i % 2 ? 1 : -1),
  }));

  assert.equal(fluePhases(history, trace).at(-1), 'Cooling down');
  history.push({time: 901000, value: 900});
  assert.equal(fluePhases(history, trace).at(-1), null);
});

test('metric trends compare temperature differences in Celsius', () => {
  const metric = { unit: '°C', bands: [{ below: 38 }, { below: 204 }], target: [288, 399] };
  const label = value => fluePhases(samples([...flat(120), value, value, value]), metric).at(-1);
  assert.equal(label(117.3), null);
  assert.equal(label(117.2), 'Cooling down');
});

test('slow steady cooldowns below 5° per 10 min still register as cooling, while plateaus clear', () => {
  const slowCool = Array.from({ length: 40 }, (_, i) => ({ time: i * MINUTE, value: 230 - i * 0.35 }));
  assert.equal(fluePhases(slowCool, trace).at(-1), 'Cooling down');

  const plateau = [
    ...Array.from({ length: 15 }, (_, i) => ({ time: i * MINUTE, value: 230 - i * 0.7 })),
    ...Array.from({ length: 16 }, (_, i) => ({ time: (15 + i) * MINUTE, value: 219.5 })),
  ];

  assert.equal(fluePhases(plateau, trace).at(-1), null);
});

test('traceCooling colours slow cooldowns continuously and switches at exact peaks and troughs', () => {
  const buckets = values => values.map((value, i) => ({ time: i * BUCKET, value }));

  const slowTail = buckets(Array.from({ length: 48 }, (_, i) => 240 - i * 2));
  assert.equal(traceCooling(slowTail, trace, BUCKET).every(Boolean), true);

  const burn = buckets([150, 350, 600, 560, 450, 310, 365, 340, 312, 420, 780]);
  assert.deepEqual(
    traceCooling(burn, trace, BUCKET),
    [false, false, false, true, true, true, false, true, true, false, false],
  );

  const cruise = buckets([500, 675, 663, 685, 676, 681, 695]);
  assert.deepEqual(traceCooling(cruise, trace, BUCKET), cruise.map(() => false));

  const toCold = buckets([120, 108, 99, 92, 85, 78]);
  assert.equal(traceCooling(toCold, trace, BUCKET).every(Boolean), true);

  assert.deepEqual(traceCooling(burn, trace, 60 * MINUTE), burn.map(() => false));
});

test('traceCooling respects outages, gaps and Celsius thresholds', () => {
  const withGap = [
    { time: 0, value: 200 },
    { time: BUCKET, value: 400 },
    { time: 2 * BUCKET, value: null },
    { time: 3 * BUCKET, value: 500 },
    { time: 4 * BUCKET, value: 440 },
    { time: 5 * BUCKET, value: 380 },
  ];

  assert.deepEqual(traceCooling(withGap, trace, BUCKET), [false, false, false, true, true, true]);

  const celsius = { ...trace, unit: '°C' };
  const gentleC = [100, 99, 98, 97, 96].map((value, i) => ({ time: i * BUCKET, value }));
  assert.equal(traceCooling(gentleC, celsius, BUCKET).every(Boolean), true);
});
