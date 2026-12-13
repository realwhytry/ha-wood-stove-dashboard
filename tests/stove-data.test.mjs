import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateTrace, burnReading, burnSessions, compareBurn, currentReading, mergeReadings, reading, roomResponse, summarize, trendText } from '../dashboard/stove-data.js';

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

  // Weekly chart uses hourly buckets and ignores live tail.
  const hourly = [{ start: 0, mean: 500, max: 520 }, { start: 60 * minute, mean: 560, max: 590 }];
  const week = aggregateTrace(hourly, 10080, 125 * minute, [{ time: 124 * minute, value: 700 }]);
  assert.equal(week.points.length, 2);
  assert.equal(week.peak.value, 590);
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
  assert.equal(trendText(summary, '°F'), 'Up 16°F in 2 min');
  data[2].value = null;
  assert.equal(trendText(summarize(data, 0, 150000, [400, 550]), '°F'), 'Waiting for 2 min of data');
});

test('the headline distinguishes small fluctuations from a spike and recovery in either unit', () => {
  const label = (mid, last, unit = '°F') => trendText(summarize(
    [point(0, 500), point(55, mid), point(120, last)], 0, 120000, [400, 550],
  ), unit);

  assert.equal(label(501.35, 500.45), 'Steady over 2 min');
  assert.equal(label(500, 498.2), 'Down 2°F in 2 min');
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
