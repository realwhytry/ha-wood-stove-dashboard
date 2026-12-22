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

test('the first cooling leg starts at the running high, not at the start of the view', () => {
  const buckets = values => values.map((value, i) => ({ time: i * BUCKET, value }));
  const rise = buckets([400, 402, 404, 406, 380, 360]);

  // Barely rising, then a real drop: only the drop is cooling.
  assert.deepEqual(traceCooling(rise, trace, BUCKET), [false, false, false, false, true, true]);

  const plateau = buckets([500, 501, 500, 501, 500, 460]);
  assert.deepEqual(traceCooling(plateau, trace, BUCKET), [false, false, false, false, true, true]);

  const wander = buckets([300, 304, 301, 306, 303, 305, 280]);
  // The leg runs from the highest sample (306), through the wobble after it.
  assert.deepEqual(traceCooling(wander, trace, BUCKET), [false, false, false, false, true, true, true]);

  // Starting at the high is still cooling from the first sample.
  assert.deepEqual(traceCooling(buckets([450, 430, 410]), trace, BUCKET), [true, true, true]);
  // Cooling that follows a rise, and a later wobble, keep their own turning points.
  assert.deepEqual(traceCooling(buckets([400, 402, 404, 406, 380, 360, 400, 440]), trace, BUCKET), [false, false, false, false, true, true, false, false]);
});

test('a slow dip that did not meet the threshold before a rise is never cooling', () => {
  const buckets = values => values.map((value, i) => ({ time: i * BUCKET, value }));
  const dip = buckets([400, 398, 396, 394, 420, 450]);

  assert.deepEqual(traceCooling(dip, trace, BUCKET), [false, false, false, false, false, false]);
  assert.deepEqual(traceCooling(buckets([400, 398, 396, 394, 420, 380]), trace, BUCKET), [false, false, false, false, false, true]);
});

test('Celsius traces start the first cooling leg at the running high with the Celsius threshold', () => {
  const celsius = { ...trace, unit: '°C' };
  const buckets = values => values.map((value, i) => ({ time: i * BUCKET, value }));

  assert.deepEqual(traceCooling(buckets([300, 301, 302, 303, 288, 280]), celsius, BUCKET), [false, false, false, false, true, true]);
  assert.deepEqual(traceCooling(buckets([100, 101, 102, 103, 99, 98]), celsius, BUCKET), [false, false, false, false, true, true]);
  // Below about 70°C the 2.78°C base step rules: 2.7 is under it, 2.8 over.
  assert.deepEqual(traceCooling(buckets([50, 50, 50, 47.3]), celsius, BUCKET), [false, false, false, false]);
  assert.deepEqual(traceCooling(buckets([50, 50, 50, 47.2]), celsius, BUCKET), [false, false, false, true]);
  // Above it 4% of the peak rules: 12.12°C at 303.
  assert.deepEqual(traceCooling(buckets([300, 301, 302, 303, 291]), celsius, BUCKET), [false, false, false, false, false]);
  assert.deepEqual(traceCooling(buckets([300, 301, 302, 303, 290.8]), celsius, BUCKET), [false, false, false, false, true]);
});

test('a reading hovering on a band edge does not flip the phase label on and off', () => {
  const cooling = [...flat(120), ...Array.from({ length: 19 }, (_, i) => 119 - i)];
  const run = tail => phases([...cooling, ...tail]).slice(-tail.length);

  // 100 is the cold edge. Dipping a degree under it while cooling keeps the label.
  assert.deepEqual(run([99.5, 100.5, 99.5, 100.5, 99.5]), Array(5).fill('Cooling down'));
  // Clearly under the edge it hands over to the band label, and 100 again does not flip it back at once.
  assert.deepEqual(run([99, 97.5]), ['Cooling down', null]);
  assert.equal(run([97.5, 99.5, 99.9]).at(-1), null);
  assert.equal(run([97.5, 99.5, 100.5]).at(-1), 'Cooling down');

  // The target edge works the same way when it is also a band edge, as in the shipped ladders.
  const ladder = { ...trace, bands: [{ below: 100 }, { below: 400 }, { below: 550 }, { below: 750 }, { below: null }] };
  const hot = [...flat(580), ...Array.from({ length: 19 }, (_, i) => 579 - i * 1.5)];
  const edge = tail => fluePhases(samples([...hot, ...tail]), ladder).slice(-tail.length);

  // Coming down from above 550 the label stays the band until 548 and under.
  assert.deepEqual(edge([551.5, 550.5, 549.5, 550.2, 549.9, 548.1]), Array(6).fill(null));
  // Under 548 it is "Below target"; the label only goes up again once the reading reaches 550.
  assert.deepEqual(edge([547.5, 548.9, 549.9]), Array(3).fill('Cooling down'));
  assert.equal(edge([547.5, 548.9, 550.2]).at(-1), null);
});

test('Celsius phases use the Celsius edges for hysteresis as well as the 5/1.8 trend step', () => {
  const metric = { unit: '°C', bands: [{ below: 40 }, { below: 200 }, { below: 290 }], target: [290, 400] };
  const run = values => fluePhases(samples([...flat(120), ...values]), metric).at(-1);

  assert.equal(run([117, 117, 117]), 'Cooling down');
  assert.equal(run([117.3, 117.3, 117.3]), null);

  const down = [...flat(60), ...Array.from({ length: 19 }, (_, i) => 59 - i * 1)];
  const edge = tail => fluePhases(samples([...down, ...tail]), metric).slice(-tail.length);
  // The 40°C cold edge with a 1.1°C margin.
  assert.deepEqual(edge([39.5, 40.4, 39.4]), Array(3).fill('Cooling down'));
  assert.equal(edge([38, 38.5]).at(-1), null);
});
