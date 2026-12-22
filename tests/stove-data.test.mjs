import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { BAND_MARGIN, NO_LAG, aggregateTrace, burnDaysEmpty, burnReading, burnSessions, clockOffset, compareBurn, currentReading, holdBand, mergeReadings, observeLag, reading, roomResponse, summarize, trendShown, trendText, unitProblem, withTimeout } from '../dashboard/stove-data.js';

const minute = 60_000;

const point = (seconds, value) => ({ time: seconds * 1000, value });

test('the current reading requires a connection and follows the precise band before rounding', () => {
  const input = state => ({ state, last_changed: new Date(1000).toISOString() });
  const config = { unit: '°F', bands: [{ below: 900, label: 'lower' }, { below: null, label: 'upper' }] };
  const display = (v, connected = true, now = 1200) => currentReading(input(v), connected, now, config);

  assert.equal(display(899.75).band.label, 'lower');
  assert.equal(display(899.75).number, '<900');
  assert.equal(display(900).band.label, 'upper');
  assert.equal(display(677, false).number, undefined);
  assert.equal(display('unavailable').number, undefined);
  assert.equal(display(677, true, 92000).recent, false);
  assert.equal(display(0).number, '0');
});

test('day and week keep real bucket timestamps, gaps and maxima separate from averages', () => {
  const hour = 60 * minute;

  const rows = [
    { start: 0, mean: 250, max: 650 },
    { start: hour, mean: null, max: null },
    { start: 3 * hour, mean: 510, max: 870 },
  ];

  const week = aggregateTrace(rows, 10080, 4 * hour);
  const day = aggregateTrace(rows, 1440, 4 * hour);
  const sixHour = aggregateTrace(rows, 360, 4 * hour);

  assert.equal(week.gap, hour);
  assert.deepEqual(week.maxima.map(p => p.value), [650, null, 870]);
  assert.deepEqual(week.points.map(p => p.value), [250, null, 510]);
  assert.equal(week.points[2].time, 3.5 * hour);
  assert.equal(day.gap, 5 * minute);
  assert.equal(day.maxima.length, 0);
  assert.equal(day.peak.value, 870);
  assert.equal(sixHour.gap, 5 * minute);
  assert.equal(sixHour.maxima.length, 0);
  assert.equal(sixHour.points[2].time, 3 * hour + 2.5 * minute);
});

test('intraday traces extend 5-minute statistics with the live tail without bridging outages', () => {
  const rows = [
    { start: 0, mean: 500, max: 520 },
    { start: 5 * minute, mean: 560, max: 590 },
  ];

  // 4 minutes after last bucket end: bridges through midpoint so gap stays <= 5 min.
  const live = [
    { time: 10 * minute + 30_000, value: 600 },
    { time: 12 * minute, value: 640 },
    { time: 14 * minute, value: 680 },
  ];

  const bridged = aggregateTrace(rows, 360, 14 * minute, live);
  assert.equal(bridged.points.length, 4);
  assert.equal(bridged.points[2].time, 12.5 * minute);
  assert.equal(bridged.points[3].time, 14 * minute);
  assert.equal(bridged.points[3].value, 680);
  assert.equal(bridged.peak.value, 680);
  assert.ok(bridged.points[2].time - bridged.points[1].time <= 5 * minute);
  assert.ok(bridged.points[3].time - bridged.points[2].time <= 5 * minute);

  // Real 10-minute outage after last bucket stays separated by > 5 min.
  const afterOutage = aggregateTrace(rows, 360, 21 * minute, [{ time: 21 * minute, value: 420 }]);
  assert.equal(afterOutage.points.length, 3);
  assert.ok(afterOutage.points[2].time - afterOutage.points[1].time > 5 * minute);

  // The week leaves live readings out of the hourly means.
  const hourly = [{ start: 0, mean: 500, max: 520 }, { start: 60 * minute, mean: 560, max: 590 }];
  const week = aggregateTrace(hourly, 10080, 125 * minute, [{ time: 124 * minute, value: 700 }]);
  assert.equal(week.points.length, 2);
});

test('the week counts live readings after the last statistic in its peak and hourly-peak line', () => {
  const hour = 60 * minute;
  const rows = [{ start: 0, mean: 500, max: 520 }, { start: hour, mean: 560, max: 590 }];
  const end = 2 * hour + 40 * minute;
  const fireAgo = 5 * minute;
  const live = [{ time: end - 50 * minute, value: 610 }, { time: end - fireAgo, value: 974 }, { time: end - 1000, value: 900 }];
  const week = aggregateTrace(rows, 10080, end, live);

  assert.equal(week.peak.value, 974);
  assert.equal(week.peak.time, end - fireAgo);
  assert.deepEqual(week.points.map(p => p.value), [500, 560]);
  assert.deepEqual(week.maxima.map(p => p.value), [520, 590, 974]);
  // One hourly-peak point per live hour, placed inside its own hour and never after "now".
  assert.equal(week.maxima[2].time, 2 * hour + 30 * minute);
  assert.ok(week.maxima.at(-1).time - week.maxima[1].time <= hour);

  const spans = aggregateTrace(rows, 10080, 3 * hour + 10 * minute, [
    { time: 2 * hour + 20 * minute, value: 700 }, { time: 3 * hour + 5 * minute, value: 650 },
  ]);

  assert.deepEqual(spans.maxima.slice(2).map(p => p.value), [700, 650]);
  assert.equal(spans.maxima[3].time, 3 * hour + 10 * minute);

  // Readings the statistics already cover, outages and later times change nothing.
  const covered = aggregateTrace(rows, 10080, end, [
    { time: 30 * minute, value: 999 }, { time: end - minute, value: null }, { time: end + minute, value: 999 },
  ]);

  assert.equal(covered.peak.value, 590);
  assert.equal(covered.maxima.length, 2);
  assert.equal(aggregateTrace(rows, 10080, end, []).peak.value, 590);
  // No statistics at all: live readings still make a peak.
  assert.equal(aggregateTrace([], 10080, end, live).peak.value, 974);
});

test('a state change survives a slower history request, with unknown values kept as breaks', () => {
  const offline = reading({ last_changed: new Date(15000).toISOString(), state: 'unavailable' });
  const live = [offline, point(20, 540), point(21, 550)];
  const history = [point(0, 400), point(5, 405), point(20, 500)];

  assert.deepEqual(mergeReadings(history, live, 5000), [point(5, 405), point(15, null), point(20, 540), point(21, 550)]);
  assert.equal(reading({ state: '', last_changed: new Date().toISOString() }).value, null);
});

test('time in range follows elapsed time, not the number of updates', () => {
  const data = [point(0, 550), point(1, 551), point(3, 570), point(60, 750), point(120, 800)];
  const info = summarize(data, 1000, 120000, [550, 750]);

  assert.equal(info.inRange, 59000);
  assert.equal(info.peak.value, 800);
  assert.equal(info.rate, null);
});

test('a two minute ramp gives degrees per minute, gaps and faults invalidate the rate', () => {
  const points = Array.from({ length: 9 }, (_, i) => point(i * 15, 400 + i * 3));
  const summary = (data) => summarize(data, 0, 120000, [400, 550]);

  assert.equal(summary(points).rate, 12);
  points[5].value = null;
  assert.equal(summary(points).rate, null);
  assert.equal(summary(points).inRange, 105000);
  assert.equal(summary([points[0], points.at(-1)]).inRange, 0);
});

test('the headline uses the two-minute boundary, even if readings are irregular', () => {
  const data = [point(0, 300), point(25, 410), point(90, 420), point(147, 426)];
  const summary = summarize(data, 0, 150000, [400, 550]);

  assert.equal(summary.change, 16);
  assert.equal(summary.rate, 8);
  assert.equal(trendText(summary, '°F'), 'Up 16° in 2 min');
  data[2].value = null;
  assert.equal(trendText(summarize(data, 0, 150000, [400, 550]), '°F'), 'Waiting for 2 min of data');
});

test('the headline distinguishes small fluctuations from a spike and recovery in either unit', () => {
  const label = (mid, last, unit = '°F') => trendText(summarize(
    [point(0, 500), point(55, mid), point(120, last)], 0, 120000, [400, 550],
  ), unit);

  assert.equal(label(501.35, 500.45), 'Steady over 2 min');
  assert.equal(label(500, 498.2), 'Down 2° in 2 min');
  assert.equal(label(520, 500), 'No net change in 2 min');
  assert.equal(label(500.75, 500.25, '°C'), 'Steady over 2 min');
  assert.equal(label(500.75, 501, '°C'), 'Up 1°C in 2 min');
});

const buckets = (values) => values.map((mean, i) => ({
  start: i * 5 * minute, end: (i + 1) * 5 * minute, mean, max: mean,
}));

test('burn comparison aligns by elapsed time, excludes partial starts and never projects forward', () => {
  const sequence = [210, 220, ...Array(6).fill(75)];

  for (const temp of [400, 500, 600]) sequence.push(temp, temp + 20, 360, ...Array(6).fill(70));

  sequence.push(520, 530);
  const sessions = burnSessions(buckets(sequence), 120);

  assert.equal(sessions.length, 4);
  const { points, typical, count } = compareBurn(sessions, 3);

  assert.equal(points.length, 2);
  assert.deepEqual(typical.map(p => p.value), [500, 520]);
  assert.equal(count, 3);
  assert.equal(compareBurn(sessions, 1).typical[0].value, null);
});

test('brief dips merge, missing statistics break the session, unobserved starts stay excluded', () => {
  const data = buckets([70, 400, 300, 100, 250, 300, 350, 400, 450, 70, 300, 350]);
  data.splice(6, 1);
  const sessions = burnSessions(data, 120);

  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].length, 5);
  assert.equal(sessions[1][0].mean, 300);
});

test('the comparison follows the selected five minutes, including when only the early part has peers', () => {
  const sessions = [[400, 510], [480, 600], [450, 630], [460, 560, 580]].map(buckets);
  const burn = compareBurn(sessions, 3);

  assert.deepEqual(burnReading(burn, 0, '°F'), {
    elapsed: 5 * minute, selected: '460°F', usual: '450°F', count: 3, headline: '10°F hotter than usual',
  });
  assert.equal(burnReading(burn, 1, '°F').headline, '40°F cooler than usual');
  assert.deepEqual(burnReading(burn, 2, '°F'), {
    elapsed: 15 * minute, selected: '580°F', usual: null, count: 0, headline: null,
  });
  const tied = compareBurn([[200, 245], [200, 235], [200, 240], [200.2, 260]].map(buckets), 3);
  assert.equal(burnReading(tied, 0, '°C').headline, 'About the same as usual');
  assert.equal(burnReading(tied, 1, '°C').headline, '20°C hotter than usual');
});

test('room response uses the state at ignition, first observed degree and fixed elapsed times', () => {
  const history = [point(-600, 65), point(500, 65.7), point(1800, 66.2), point(4500, 68)];
  const response = roomResponse(history, 0, 7200000);

  assert.equal(response.firstDegree, 1800000);
  assert.equal(response.hour, 1.2);
  assert.equal(response.twoHours, 3);
  assert.equal(roomResponse(history, 0, 4000000).twoHours, null);
  assert.equal(roomResponse(history.slice(1), 0, 7200000), null);
  history.splice(3, 0, point(4000, null));
  assert.equal(roomResponse(history, 0, 7200000).twoHours, null);
  assert.equal(roomResponse(history, 0, 7200000).hour, 1.2);
});

test('the band holds going down until the reading is below the edge by the margin, and rises at once', () => {
  const bands = [{ below: 100, label: 'a' }, { below: 550, label: 'b' }, { below: 900, label: 'c' }, { below: null, label: 'd' }];
  const next = (value, previous, unit = '°F') => holdBand(bands, value, previous, unit)?.label;

  assert.equal(next(899.9, null), 'c');
  assert.equal(next(900, bands[2]), 'd');
  assert.equal(next(900, bands[0]), 'd');
  assert.equal(next(899, bands[3]), 'd');
  assert.equal(next(900 - BAND_MARGIN, bands[3]), 'd');
  assert.equal(next(900 - BAND_MARGIN - 0.1, bands[3]), 'c');
  assert.equal(next(549, bands[2]), 'c');
  assert.equal(next(550 - BAND_MARGIN - 0.1, bands[2]), 'b');
  // A fall of several bands at once lands on the band the reading is in.
  assert.equal(next(300, bands[3]), 'b');
  assert.equal(next(50, bands[3]), 'a');
  // Going down one band does not skip past one the reading is still near.
  assert.equal(next(548, bands[3]), 'c');
  assert.equal(next(0, null), 'a');
  assert.equal(holdBand(bands, 1000, undefined, '°F'), bands[3]);
});

test('the Celsius margin is the same size in degrees as the Fahrenheit one', () => {
  const bands = [{ below: 290, label: 'low' }, { below: null, label: 'high' }];
  const margin = BAND_MARGIN * 5 / 9;

  assert.equal(holdBand(bands, 290 - margin + 0.01, bands[1], '°C').label, 'high');
  assert.equal(holdBand(bands, 290 - margin - 0.01, bands[1], '°C').label, 'low');
  // In °C a 2°F-sized dip is not enough to drop a band.
  assert.equal(holdBand(bands, 289, bands[1], '°C').label, 'high');
  assert.equal(holdBand(bands, 287, bands[1], '°C').label, 'low');
});

test('the number is the real reading and says "<edge" only while the label is the band below', () => {
  const bands = [{ below: 550, label: 'lower' }, { below: null, label: 'upper' }];
  const config = { unit: '°F', bands };
  const input = state => ({ state, last_changed: new Date(1000).toISOString() });
  const show = (v, previous) => currentReading(input(v), true, 1200, config, previous);

  assert.equal(show(549.6, null).number, '<550');
  assert.equal(show(549.6, null).band.label, 'lower');
  assert.equal(show(549.6, bands[0]).number, '<550');
  // Held in the band above: the label is "upper" so the number says 550, not "<550".
  assert.equal(show(549.6, bands[1]).band.label, 'upper');
  assert.equal(show(549.6, bands[1]).number, '550');
  assert.equal(show(548.2, bands[1]).number, '548');
  assert.equal(show(540, bands[1]).band.label, 'lower');
  assert.equal(show(540, bands[1]).number, '540');
  assert.equal(show(550, bands[0]).number, '550');
  assert.equal(show(550, bands[0]).band.label, 'upper');
});

test('°C readings use the same band rules and round to whole degrees', () => {
  const bands = [{ below: 40, label: 'cold' }, { below: 290, label: 'low' }, { below: null, label: 'hot' }];
  const config = { unit: '°C', bands };
  const input = state => ({ state, last_changed: new Date(1000).toISOString() });
  const show = (v, previous) => currentReading(input(v), true, 1200, config, previous);

  assert.equal(show(289.6, null).number, '<290');
  assert.equal(show(289.6, bands[2]).number, '290');
  assert.equal(show(289.6, bands[2]).band.label, 'hot');
  assert.equal(show(288, bands[2]).band.label, 'low');
  assert.equal(show(39.5, null).number, '<40');
  assert.equal(show(0.4, null).number, '0');
});

test('trendShown reports the direction the header text shows', () => {
  assert.deepEqual(trendShown({ change: 12, swing: 12 }, '°F'), { text: 'Up 12° in 2 min', direction: 1 });
  assert.deepEqual(trendShown({ change: -12, swing: 12 }, '°F'), { text: 'Down 12° in 2 min', direction: -1 });
  assert.equal(trendShown({ change: 1, swing: 1 }, '°F').direction, 0);
  assert.equal(trendShown({ change: 0.2, swing: 5 }, '°F').direction, 0);
  assert.equal(trendShown({ change: null, swing: null }, '°F').direction, 0);
  // The °C steady limit is 1°C, not 1°F, and the amount keeps the unit.
  assert.deepEqual(trendShown({ change: -2, swing: 2 }, '°C'), { text: 'Down 2°C in 2 min', direction: -1 });
  assert.equal(trendShown({ change: 0.9, swing: 0.99 }, '°C').text, 'Steady over 2 min');
  assert.equal(trendShown({ change: 1, swing: 1 }, '°C').text, 'Up 1°C in 2 min');
  assert.equal(trendShown({ change: 1.5, swing: 1.5 }, '°F').text, 'Steady over 2 min');
  assert.equal(trendShown({ change: 2.5, swing: 2.5 }, '°F').text, 'Up 3° in 2 min');
});

test('unitProblem names only a reported unit that differs', () => {
  const at = unit => ({ attributes: { unit_of_measurement: unit } });

  assert.equal(unitProblem(at('°C'), '°F'), '°C');
  assert.equal(unitProblem(at(' °C '), '°F'), '°C');
  assert.equal(unitProblem(at('°F'), '°F'), null);
  assert.equal(unitProblem(at(''), '°F'), null);
  assert.equal(unitProblem(at(undefined), '°F'), null);
  assert.equal(unitProblem(at(5), '°F'), null);
  assert.equal(unitProblem({}, '°F'), null);
  assert.equal(unitProblem(undefined, '°F'), null);
});

test('clock offset is the smallest lag since connecting, so late readings are never taken for a wrong clock', () => {
  const received = Date.parse('2026-12-22T12:00:00Z');
  const pushed = ago => ({ last_updated: new Date(received - ago).toISOString() });
  const learn = (...lags) => lags.reduce((seen, lag) => observeLag(seen, pushed(lag), received), NO_LAG);

  // Browser 5 minutes ahead: every push looks 5 min old plus delay. Smallest wins.
  assert.equal(clockOffset(learn(300_900, 300_200, 301_000)), 300_200);
  // Browser 5 minutes behind: pushes look to be from the future.
  assert.equal(clockOffset(learn(-299_000, -299_800, -298_000)), -299_800);
  // A link that slows down later delivers old readings. They must still look old.
  assert.equal(clockOffset(learn(400, 700, 500, ...Array(50).fill(120_000))), 0);
  assert.equal(clockOffset(learn(4_999, 6_000, 8_000)), 0);
  assert.equal(clockOffset(learn(5_000, 6_000, 8_000)), 5_000);
  // Too few samples and bad timestamps say nothing.
  assert.equal(clockOffset(learn(300_000, 301_000)), null);
  assert.equal(clockOffset(NO_LAG), null);
  assert.equal(observeLag(NO_LAG, { last_updated: 'x' }, received), NO_LAG);
  assert.equal(observeLag(NO_LAG, undefined, received), NO_LAG);
});

test('withTimeout settles with the answer, the failure or a timeout and clears its timer', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });

  try {
    const answered = withTimeout(Promise.resolve('rows'), 30_000);
    assert.equal(await answered, 'rows');

    const failed = withTimeout(Promise.reject(new Error('boom')), 30_000);
    await assert.rejects(failed, /boom/);

    const hung = withTimeout(new Promise(() => {}), 30_000);
    const outcome = assert.rejects(hung, /timed out/);
    mock.timers.tick(29_999);
    mock.timers.tick(1);
    await outcome;

    // A late answer after the timeout is ignored, not thrown.
    let late;
    const slow = withTimeout(new Promise(ok => { late = ok; }), 10);
    const expired = assert.rejects(slow, /timed out/);
    mock.timers.tick(10);
    await expired;
    late('too late');
  } finally {
    mock.timers.reset();
  }
});

test('an empty or unknown burn-days helper means no days yet, a missing or unavailable one does not', () => {
  assert.equal(burnDaysEmpty(''), true);
  assert.equal(burnDaysEmpty('unknown'), true);
  assert.equal(burnDaysEmpty('unavailable'), false);
  assert.equal(burnDaysEmpty(undefined), false);
  assert.equal(burnDaysEmpty('2026-12-20:30'), false);
});
