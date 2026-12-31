import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import { clearPreview, readPeriod, readPreview, readStatisticsPreview, writePeriod, writePreview, writeStatisticsPreview } from '../dashboard/stove-cache.js';

const time = 1_700_000_000_000;
const key = 'one/flue/°F';
const snapshot = { time, points: [{ time, value: 0 }] };
const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
const storage = new Map();

beforeEach(() => {
  storage.clear();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    setItem: (name, raw) => storage.set(name, raw),
    getItem: name => storage.get(name),
    removeItem: name => storage.delete(name),
  } });
});

afterEach(() => {
  if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
  else delete globalThis.localStorage;
});

test('preview and selected range require a matching user, sensor and unit', () => {
  writePreview(key, snapshot);
  writePeriod(key, 360);
  for (const other of [null, '', 'two/flue/°F', 'one/other/°F', 'one/flue/°C']) {
    clearPreview(other);
    assert.equal(readPreview(other, time), null);
    assert.equal(readPeriod(other), 60);
  }
  assert.deepEqual(readPreview(key, time + 899999), snapshot);
  assert.equal(readPreview(key, time - 1), null);
  assert.equal(readPreview(key, time + 900000), null);
  clearPreview(key);
  assert.equal(readPreview(key, time), null);
  assert.equal(readPeriod(key), 360);
  for (const period of [60, 360, 1440, 10080]) {
    writePeriod(key, period);
    writePeriod(key, 123);
    assert.equal(readPeriod(key), period);
  }
});

test('a full trace stays compact with its endpoints, extrema and offline breaks intact', () => {
  const points = Array.from({ length: 5000 }, (_, i) => ({
    time: time - (4999 - i) * 882, value: i % 211 === 0 ? null : 698 + Math.sin(i) * 130,
  }));
  writePreview(key, { time, points });
  const result = readPreview(key, time).points;
  assert.ok(Buffer.byteLength([...storage.values()][0]) < 60000);
  assert.ok(result.length < points.length / 2);
  assert.deepEqual(result.filter(p => p.value === null), points.filter(p => p.value === null));
  assert.equal(result.at(-1).time, time);
  for (let i = 1; i < points.length - 1; i++) {
    if (points[i].value == null) {
      for (const neighbor of [points[i - 1], points[i + 1]]) assert.ok(result.some(p => p.time === neighbor.time));
    }
  }
  const numeric = list => list.filter(p => p.value != null).map(p => p.value);
  assert.equal(Math.min(...numeric(result)), Math.min(...numeric(points)));
  assert.equal(Math.max(...numeric(result)), Math.max(...numeric(points)));
});

test('malformed, oversized and out-of-order storage cannot supply a preview', () => {
  writePreview(key, snapshot);
  const slot = [...storage.keys()][0];
  for (const rows of [[], [null], [[1, 22]], [[0, '630']], [[0, 600], [-1, 599]], [[0, 1], [0, 2]], [[-1e8, 12]]]) {
    storage.set(slot, JSON.stringify({ key, time, rows }));
    assert.equal(readPreview(key, time), null);
  }
  for (const raw of ['{', 'null', ' '.repeat(60000) + JSON.stringify({ key, time, rows: [[0, 20]] })]) {
    storage.set(slot, raw);
    assert.equal(readPreview(key, time), null);
  }
});

test('private browsing and failed writes do not block the live card', () => {
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw Error('blocked'); } });
  writePeriod(key, 360);
  writeStatisticsPreview(key, 1440, { time, rows: [{ start: time, mean: 0, max: null }] });
  assert.equal(readStatisticsPreview(key, 1440, time), null);
  writePreview(key, snapshot);
  clearPreview(key);
  assert.equal(readPeriod(key), 60);
  assert.equal(readPreview(key, time), null);
});

test('only the last statistics range is kept, without unrelated Recorder fields', () => {
  const rows = [{ start: time - 3600000, mean: null, max: null }, { start: time - 300000, mean: 0, max: 700 }];
  writePreview(key, snapshot);
  writeStatisticsPreview(key, 1440, { time, rows: rows.map(row => ({ ...row, extra: 'discard' })) });
  assert.deepEqual(readStatisticsPreview(key, 1440, time + 899999), { time, rows });
  assert.equal(readStatisticsPreview(key, 1440, time + 900000), null);
  assert.equal(readStatisticsPreview(key, 1440, time - 1), null);
  assert.equal(readStatisticsPreview('other', 1440, time), null);
  assert.equal(readStatisticsPreview(key, 10080, time), null);
  assert.ok(![...storage.values()].some(raw => raw.includes('discard')));
  writeStatisticsPreview(key, 10080, { time, rows });
  assert.deepEqual(readStatisticsPreview(key, 10080, time), { time, rows });
  assert.equal(readStatisticsPreview(key, 1440, time), null);
  assert.deepEqual(readPreview(key, time), snapshot);
  clearPreview(key);
  assert.equal(readStatisticsPreview(key, 10080, time), null);
  assert.equal(readPreview(key, time), null);
});

test('rejects unsorted, malformed, oversized and out-of-window statistics', () => {
  const row = { start: time - 300000, mean: 600, max: 650 };
  writeStatisticsPreview(key, 1440, { time, rows: [row] });
  const slot = [...storage.keys()][0];
  for (const rows of [
    [], [null], [row, row], [row, { ...row, start: row.start - 1 }], [{ ...row, mean: '600' }],
    [{ ...row, max: 20000 }], [{ ...row, start: time + 1 }], [{ ...row, start: time - 2 * 86400000 }],
    Array.from({ length: 290 }, (_, i) => ({ ...row, start: row.start + i })),
  ]) {
    storage.set(slot, JSON.stringify({ key, time, period: 1440, rows }));
    assert.equal(readStatisticsPreview(key, 1440, time), null);
  }
  storage.clear();
  writeStatisticsPreview(key, 360, { time, rows: [row] });
  writeStatisticsPreview(key, 10080, { time, rows: [{ ...row, mean: Infinity }] });
  assert.equal(storage.size, 0);
});
