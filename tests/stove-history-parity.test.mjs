import assert from 'node:assert/strict';
import test from 'node:test';
import { historyReading, summarize } from '../dashboard/stove-data.js';
import { combineHistory, historyPlan } from '../dashboard/stove-history.js';

const windowMs = 4_410_000;
const now = 1_700_000_000_000;

// Recorder includes the state in effect at the start of a full request.
// An incremental request returns changes only, including explicit outages.
function recorder(rows, start, end, initial) {
  const boundary = rows.findLast(row => row.lu * 1000 <= start);
  const result = rows.filter(row => row.lu * 1000 > start && row.lu * 1000 <= end);

  if (initial && boundary) result.unshift({ s: boundary.s, lu: start / 1000 });

  return result;
}

test('incremental history matches a full window through gaps, outages and the expiry boundary', () => {
  let seed = 20261231;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return seed / 2 ** 32;
  };
  const summary = points => summarize(points, now - 3600000, now, [550, 750]);

  for (let i = 0; i < 50; i++) {
    const rows = [];

    for (let t = now - 2 * windowMs; t <= now; t += 1 + Math.floor(random() * (i % 2 ? 15000 : 240000))) {
      rows.push({ lu: t / 1000, s: random() < .1 ? 'unavailable' : String(Math.floor(random() * 1100)) });
    }

    const expected = recorder(rows, now - windowMs, now, true).map(historyReading);

    for (const age of [0, 1, 5000, 30000, 45000, 90000, 300000, 899999, 900000, 900001]) {
      const time = now - age;
      const snapshot = { time, points: recorder(rows, time - windowMs, time, true).map(historyReading) };
      const plan = historyPlan(now, windowMs, snapshot);
      const delta = recorder(rows, plan.start, now, !plan.incremental);
      const actual = combineHistory(now, windowMs, snapshot, delta, [], 0);

      assert.equal(plan.incremental, age < 900000);
      assert.deepEqual(actual, expected);
      assert.deepEqual(summary(actual), summary(expected));
    }
  }
});
