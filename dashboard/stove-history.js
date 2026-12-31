import { historyReading, mergeReadings } from './stove-data.js?v=13';

// Recorder may still be committing the preceding 30 seconds. Ask for an
// overlapping interval, and let real sensor pushes win at equal timestamps.
const OVERLAP = 45_000;
const SNAPSHOT_LIFETIME = 15 * 60_000;

export function historyPlan(now, windowMs, snapshot) {
  const start = now - windowMs;

  if (!Number.isFinite(start) || windowMs <= 0) throw new RangeError('Invalid history window');

  if (!Number.isFinite(snapshot?.time) || !Number.isFinite(snapshot.points?.[0]?.time) ||
      snapshot.time > now || now - snapshot.time >= SNAPSHOT_LIFETIME ||
      snapshot.points[0].time > start || snapshot.time - OVERLAP <= start) {
    return { start, incremental: false };
  }

  return { start: snapshot.time - OVERLAP, incremental: true };
}

export function combineHistory(now, windowMs, snapshot, rows, live, floor = 0) {
  const { incremental } = historyPlan(now, windowMs, snapshot);
  const start = Math.max(now - windowMs, floor);
  const recorded = rows.map(historyReading);

  if (!incremental) return mergeReadings(recorded, live, start);

  // Reproduce the state Home Assistant includes at the new left boundary.
  // Asking for an initial state on the tail itself would invent an extra point.
  const earlier = snapshot.points.findLast(point => point.time <= start);
  const history = mergeReadings(snapshot.points, recorded, start);

  if (earlier && earlier.time >= floor && history[0]?.time !== start) history.unshift({ time: start, value: earlier.value });

  return mergeReadings(history, live, start);
}
