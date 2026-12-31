import assert from 'node:assert/strict';
import test from 'node:test';
import { summarize } from '../dashboard/stove-data.js';
import { combineHistory, historyPlan } from '../dashboard/stove-history.js';

const second = 1_000;
const minute = 60_000;
const windowMs = 73.5 * minute;
const overlap = 45 * second;
const lifetime = 15 * minute;
const base = 1_700_000_000_000;

const at = (offsetMs, value) => ({ time: base + offsetMs, value });
const row = (offsetMs, s, changedOffsetMs) => (
  changedOffsetMs === undefined
    ? { s: String(s), lu: (base + offsetMs) / 1000 }
    : { s: String(s), lu: (base + offsetMs) / 1000, lc: (base + changedOffsetMs) / 1000 }
);

test('historyPlan uses a 45-second overlap for covered snapshots under 15 minutes old', () => {
  const snapshotTime = base;
  const snapshot = {
    time: snapshotTime,
    points: [at(-windowMs, 480), at(-10 * minute, 560), at(-5 * second, 575)],
  };

  // Exact zero age and up to 15 minutes minus 1 ms stay incremental.
  assert.deepEqual(historyPlan(snapshotTime, windowMs, snapshot), {
    start: snapshotTime - overlap,
    incremental: true,
  });
  assert.deepEqual(historyPlan(snapshotTime + 5 * minute, windowMs, snapshot), {
    start: snapshotTime - overlap,
    incremental: true,
  });
  assert.deepEqual(historyPlan(snapshotTime + lifetime - 1, windowMs, {
    time: snapshotTime,
    points: [at(-windowMs, 480)],
  }), {
    start: snapshotTime - overlap,
    incremental: true,
  });

  // At 15 minutes and beyond, fall back to a full window.
  for (const age of [lifetime, lifetime + 1, 60 * minute]) {
    const now = snapshotTime + age;
    assert.deepEqual(historyPlan(now, windowMs, snapshot), {
      start: now - windowMs,
      incremental: false,
    });
  }
});

test('historyPlan falls back to full on invalid snapshots, clock skew or inadequate window coverage', () => {
  const now = base + 2 * minute;
  const full = { start: now - windowMs, incremental: false };

  for (const bad of [
    null,
    undefined,
    {},
    { time: NaN, points: [at(2 * minute - windowMs, 500)] },
    { time: Infinity, points: [at(2 * minute - windowMs, 500)] },
    { time: base, points: null },
    { time: base, points: [] },
    { time: base, points: [{}] },
    { time: base, points: [{ time: NaN, value: 500 }] },
  ]) {
    assert.deepEqual(historyPlan(now, windowMs, bad), full);
  }

  // Clock skew: snapshot timestamp ahead of current HA clock.
  assert.deepEqual(historyPlan(now, windowMs, {
    time: now + 1,
    points: [at(-windowMs, 500)],
  }), full);
  assert.deepEqual(historyPlan(now, windowMs, {
    time: now + 5 * minute,
    points: [at(-windowMs, 500)],
  }), full);

  // Coverage must reach at or before now - windowMs.
  assert.deepEqual(historyPlan(now, windowMs, {
    time: base,
    points: [{ time: now - windowMs + 1, value: 500 }],
  }), full);
  assert.deepEqual(historyPlan(now, windowMs, {
    time: base,
    points: [{ time: now - windowMs, value: 500 }],
  }), { start: base - overlap, incremental: true });

  // Overlap reaching at or before the full start offers no savings over a full query.
  const shortSnap = { time: base, points: [at(-2 * minute, 500)] };
  assert.deepEqual(historyPlan(base + 15 * second, 60 * second, shortSnap), {
    start: base - 45 * second,
    incremental: false,
  });
  assert.deepEqual(historyPlan(base + 15 * second, 60 * second + 1, shortSnap), {
    start: base - 45 * second,
    incremental: true,
  });
});

test('combineHistory shifts the initial boundary state forward without inventing tail points across gaps', () => {
  const snapshot = {
    time: base,
    points: [
      at(-windowMs, 420),
      at(-windowMs + 2 * minute, 510),
      at(-20 * minute, 610),
      // Silent 10-minute gap (> 90s MAX_GAP) with no explicit unavailable row:
      at(-10 * minute, 615),
    ],
  };

  // Advance 5 minutes with no new Recorder changes: the active 510° state at
  // the new left boundary shifts to now - windowMs, while the 10-minute gap stays intact.
  const now = base + 5 * minute;
  const combined = combineHistory(now, windowMs, snapshot, [], [], 0);

  assert.deepEqual(combined, [
    at(5 * minute - windowMs, 510),
    at(-20 * minute, 610),
    at(-10 * minute, 615),
  ]);

  // No point was synthesized at plan.start (base - 45s), so the quiet tail after -10 min
  // still registers as unobserved over the last two minutes.
  const summary = summarize(combined, now - 60 * minute, now, [550, 750]);
  assert.equal(summary.rate, null);

  // If a recorded or snapshot point already sits on the exact new start, do not duplicate it.
  const exactNow = base + 2 * minute;
  assert.deepEqual(combineHistory(exactNow, windowMs, snapshot, [], [], 0), [
    at(2 * minute - windowMs, 510),
    at(-20 * minute, 610),
    at(-10 * minute, 615),
  ]);
});

test('combineHistory preserves explicit null outages at the shifted boundary and inside the trace', () => {
  const snapshot = {
    time: base,
    points: [
      at(-windowMs, 590),
      at(-windowMs + minute, null),
      at(-windowMs + 8 * minute, 540),
      at(-2 * minute, 580),
    ],
  };

  // Shifting into the middle of an outage keeps an explicit null at the new window start.
  const now = base + 4 * minute;
  const rows = [
    row(minute, 'unavailable'),
    row(3 * minute, '565'),
  ];

  assert.deepEqual(combineHistory(now, windowMs, snapshot, rows, [], 0), [
    at(4 * minute - windowMs, null),
    at(-windowMs + 8 * minute, 540),
    at(-2 * minute, 580),
    at(minute, null),
    at(3 * minute, 565),
  ]);
});

test('combineHistory reconciles 30s Recorder commit lag, compact lc timestamps and live push precedence', () => {
  // At base, 595° was pushed 10s earlier (not yet committed to Recorder when snapshot saved).
  const snapshot = {
    time: base,
    points: [
      at(-windowMs, 500),
      at(-30 * second, 585),
      at(-10 * second, 595),
    ],
  };

  const now = base + 2 * minute;
  // Incremental rows from base - 45s:
  // - attribute-only row whose lc (-30s) predates lu (-20s) aligns on lc without creating -20s
  // - now-committed -10s row and a disconnect gap + recovery
  // - sub-millisecond lc fractional seconds truncate identically to live pushes
  const rows = [
    row(-20 * second, '585', -30 * second),
    row(-10 * second, '595'),
    row(20 * second, 'unknown'),
    { s: '610', lc: (base + 90_125) / 1000 + 0.000987, lu: (base + 91_000) / 1000 },
  ];

  // Live pushes cover the uncommitted tail before `now` and an in-flight push after `now`.
  // At equal timestamps, live wins (including an explicit null outage or updated reading).
  const live = [
    { time: base + 90_125, value: 612 },
    at(115 * second, 620),
    at(122 * second, null),
  ];

  assert.deepEqual(combineHistory(now, windowMs, snapshot, rows, live, 0), [
    at(2 * minute - windowMs, 500),
    at(-30 * second, 585),
    at(-10 * second, 595),
    at(20 * second, null),
    { time: base + 90_125, value: 612 },
    at(115 * second, 620),
    at(122 * second, null),
  ]);
});

test('combineHistory trims by floor and window and discards untrusted snapshots on full fallback', () => {
  const snapshot = {
    time: base,
    points: [
      at(-windowMs, 260),
      at(-30 * minute, 275),
      at(-5 * minute, 290),
    ],
  };

  // A unit-mismatch floor trims snapshot, recorded rows and live pushes alike,
  // without carrying the pre-floor state across the floor boundary.
  const now = base + 2 * minute;
  const floor = base + minute;
  const rows = [row(-10 * second, '295'), row(minute, '560'), row(90 * second, '570')];
  const live = [at(30 * second, 299), at(100 * second, 575)];

  assert.deepEqual(combineHistory(now, windowMs, snapshot, rows, live, floor), [
    at(minute, 560),
    at(90 * second, 570),
    at(100 * second, 575),
  ]);

  // Expired or clock-skewed snapshots are ignored completely during a full reload.
  const staleNow = base + lifetime;
  const fullRows = [
    row(lifetime - windowMs, '450'),
    row(lifetime - 5 * minute, '530'),
  ];
  assert.deepEqual(combineHistory(staleNow, windowMs, snapshot, fullRows, [at(lifetime + second, 535)], 0), [
    at(lifetime - windowMs, 450),
    at(lifetime - 5 * minute, 530),
    at(lifetime + second, 535),
  ]);

  const skewedNow = base - minute;
  const skewedRows = [row(-minute - windowMs, '410'), row(-2 * minute, '430')];
  assert.deepEqual(combineHistory(skewedNow, windowMs, snapshot, skewedRows, [], 0), [
    at(-minute - windowMs, 410),
    at(-2 * minute, 430),
  ]);
});

test('chained incremental refreshes walk a quiet sensor for over an hour and match a full Recorder query', () => {
  // Steady cold stove with zero state changes after initial load: 8 refreshes x 10 min = 80 min.
  let snapshot = { time: base, points: [at(-windowMs, 68)] };

  for (let step = 1; step <= 8; step++) {
    const now = base + step * 10 * minute;
    const plan = historyPlan(now, windowMs, snapshot);
    assert.equal(plan.incremental, true);

    const points = combineHistory(now, windowMs, snapshot, [], [], 0);
    assert.deepEqual(points, [at(step * 10 * minute - windowMs, 68)]);
    snapshot = { time: now, points };
  }

  // Multi-hop active burn with 0..30s uncommitted Recorder lag and live pushes at each poll.
  const events = [
    { t: base - 2 * windowMs, s: '70' },
    { t: base - 50 * minute, s: '320' },
    { t: base - 20 * second, s: '580' },
    { t: base + 3 * minute - 12 * second, s: 'unavailable' },
    { t: base + 3 * minute + 1 * second, s: '605' },
    { t: base + 11 * minute - 25 * second, s: '640' },
    { t: base + 28 * minute, s: '510' },
  ];

  const query = (start, end, includeStart, committedThrough) => {
    const committed = events.filter(e => e.t <= committedThrough && e.t <= end);
    const boundary = committed.findLast(e => e.t <= start);
    const out = committed
      .filter(e => (includeStart ? e.t > start : e.t >= start))
      .map(e => ({ s: e.s, lu: e.t / 1000 }));
    if (includeStart && boundary) out.unshift({ s: boundary.s, lu: start / 1000 });
    return out;
  };

  let state = null;
  for (const [offsetMin, lagSec, inFlightSec] of [[0, 25, 0], [3, 18, 2], [11, 28, 1], [28, 10, 0]]) {
    const now = base + offsetMin * minute;
    const end = now + inFlightSec * second;
    const committedThrough = now - lagSec * second;
    const plan = historyPlan(now, windowMs, state);
    const rows = query(plan.start, now, !plan.incremental, committedThrough);
    const live = events
      .filter(e => e.t > committedThrough && e.t <= end)
      .map(e => ({ time: e.t, value: Number.isFinite(Number(e.s)) ? Number(e.s) : null }));

    const actual = combineHistory(now, windowMs, state, rows, live, 0);
    const oracleRows = query(now - windowMs, end, true, end);
    const expected = combineHistory(now, windowMs, null, oracleRows, [], 0);

    assert.deepEqual(actual, expected);
    state = { time: Math.max(now, actual.at(-1).time), points: actual };
  }
});

test('the window cannot inherit a reading from before a unit change', () => {
  const snapshot = { time: base, points: [at(-windowMs, 260), at(-minute, 570)] };
  const floor = base - windowMs + second;
  const now = base + 2 * second;

  assert.deepEqual(combineHistory(now, windowMs, snapshot, [], [], floor), [at(-minute, 570)]);
  snapshot.points.splice(1, 0, at(-windowMs + second, 560));
  assert.deepEqual(combineHistory(now, windowMs, snapshot, [], [], floor), [
    at(-windowMs + 2 * second, 560), at(-minute, 570),
  ]);
});

test('omitting the unit cutoff keeps the full requested window', () => {
  assert.deepEqual(combineHistory(base, windowMs, null, [row(0, 540)], []), [at(0, 540)]);
});

test('an invalid clock or duration cannot start a history request', () => {
  const snapshot = { time: base, points: [at(-windowMs, 520)] };

  for (const invalid of [NaN, Infinity, -Infinity]) {
    assert.throws(() => historyPlan(invalid, windowMs, snapshot), RangeError);
    assert.throws(() => historyPlan(base, invalid, snapshot), RangeError);
  }
});

test('exact millisecond boundaries survive conversion from Recorder seconds', () => {
  for (const start of [1001, 2_147_483_648_002]) {
    const rows = [{ lu: start / 1000, s: '520' }, { lu: (start + 1.999) / 1000, s: '521' }];

    assert.deepEqual(combineHistory(start + windowMs, windowMs, null, rows, [], 0), [
      { time: start, value: 520 }, { time: start + 1, value: 521 },
    ]);
  }
});
