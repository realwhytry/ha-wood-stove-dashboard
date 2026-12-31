// One raw preview and one statistics preview per origin. Keep the user's selected
// range separate so a refresh can't overwrite a selection made mid-request.
const PREVIEW_SLOT = 'wood-stove.preview.v1';
const STATISTICS_SLOT = 'wood-stove.statistics.v1';
const PERIOD_SLOT = 'wood-stove.period.v1';
const PREVIEW_TTL = 15 * 60_000;
const PREVIEW_LIMIT = 60_000;
const PERIODS = [60, 360, 1440, 10080];

function storedCard(slot, key) {
  if (!key || typeof key !== 'string') return null;

  try {
    const raw = localStorage.getItem(slot);

    if (!raw || raw.length > PREVIEW_LIMIT) return null;
    const data = JSON.parse(raw);

    return data?.key === key ? data : null;
  } catch {
    return null;
  }
}

function storeCard(slot, key, data) {
  if (!key || typeof key !== 'string') return;

  try {
    const raw = JSON.stringify({ key, ...data });

    if (raw.length <= PREVIEW_LIMIT) localStorage.setItem(slot, raw);
  } catch {
    // Storage can be disabled or full. Live history remains independent.
  }
}

export function readPeriod(key) {
  const minutes = storedCard(PERIOD_SLOT, key)?.minutes;

  return PERIODS.includes(minutes) ? minutes : 60;
}

export function writePeriod(key, minutes) {
  if (PERIODS.includes(minutes)) storeCard(PERIOD_SLOT, key, { minutes });
}

export function clearPreview(key) {
  for (const slot of [PREVIEW_SLOT, STATISTICS_SLOT]) {
    try {
      if (storedCard(slot, key)) localStorage.removeItem(slot);
    } catch {
      // Some webviews permit reads but disallow changes.
    }
  }
}

// Preserve the shape of each ten-second bucket in time order. A null always
// splits the bucket so the line can never bridge a recorded outage.
export function writePreview(key, { time, points }) {
  if (!key || !points.length) return;
  const rows = [];

  for (let i = 0; i < points.length;) {
    const first = i;
    const boundary = (Math.floor(points[i].time / 10_000) + 1) * 10_000;
    let low = i;
    let high = i;

    if (points[i++].value !== null) {
      while (i < points.length && points[i].time < boundary && points[i].value !== null) {
        if (points[i].value < points[low].value) low = i;
        if (points[i].value > points[high].value) high = i;
        i++;
      }
    }

    for (const index of new Set([first, Math.min(low, high), Math.max(low, high), i - 1])) {
      const point = points[index];
      rows.push([point.time - time, point.value]);
    }
  }

  storeCard(PREVIEW_SLOT, key, { time, rows });
}

function recentPreview(slot, key, now) {
  const data = storedCard(slot, key);

  if (!data || !Number.isSafeInteger(data.time) || !Number.isFinite(now)) return null;
  const { time, rows } = data;

  if (time > now || now - time >= PREVIEW_TTL || !Array.isArray(rows) || !rows.length) return null;
  return data;
}

const previewValue = value => value === null || (Number.isFinite(value) && Math.abs(value) <= 10_000);

export function readPreview(key, now) {
  const data = recentPreview(PREVIEW_SLOT, key, now);

  if (!data) return null;
  const { time, rows } = data;
  const points = [];

  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 2) return null;
    const [offset, value] = row;

    if (!Number.isSafeInteger(offset) || offset < -90 * 60_000 || time + offset > now ||
        (points.length && time + offset <= points.at(-1).time)) return null;
    if (!previewValue(value)) return null;
    points.push({ time: time + offset, value });
  }

  return { time, points };
}

// Six and 24 hours share a day of five-minute rows. The week uses hourly
// rows. Recorder can include the bucket that straddles the start boundary.
function previewStatistics(period, time, rows) {
  const minutes = period === 1440 ? 5 : period === 10080 ? 60 : 0;

  if (!minutes || !Number.isSafeInteger(time) || !Array.isArray(rows) ||
      !rows.length || rows.length > period / minutes + 1) return null;
  const result = [];
  const first = time - (period + minutes) * 60_000;

  for (const row of rows) {
    if (!row) return null;
    const { start, mean, max } = row;

    if (!Number.isSafeInteger(start) || start < first || start > time ||
        (result.length && start <= result.at(-1).start) || !previewValue(mean) || !previewValue(max)) return null;
    result.push({ start, mean, max });
  }

  return result;
}

export function writeStatisticsPreview(key, period, { time, rows }) {
  const values = previewStatistics(period, time, rows);

  if (values) storeCard(STATISTICS_SLOT, key, { period, time, rows: values });
}

export function readStatisticsPreview(key, period, now) {
  const data = recentPreview(STATISTICS_SLOT, key, now);

  if (!data || period !== data.period) return null;
  const rows = previewStatistics(period, data.time, data.rows);

  return rows ? { time: data.time, rows } : null;
}
