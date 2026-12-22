// All timestamps are epoch milliseconds. A null value is an explicit break in the trace.
export const MINUTE = 60_000;

export const BUCKET = 5 * MINUTE;

export const MAX_GAP = 90_000;

export function reading(state) {
  const value = Number(state.state);

  return {
    time: Date.parse(state.last_changed),
    value: String(state.state ?? '').trim() && Number.isFinite(value) ? value : null,
  };
}

// A push can arrive while Recorder is still returning the initial history.
export function mergeReadings(history, live, start) {
  const byTime = new Map();

  for (const source of [history, live]) {
    for (const point of source) {
      if (point.time >= start) byTime.set(point.time, point);
    }
  }

  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

export function summarize(points, start, end, [low, high]) {
  let inRange = 0;
  let observed = 0;
  let peak = null;
  let anchor = null;
  let lowPoint = Infinity;
  let highPoint = -Infinity;
  const last = points.at(-1);
  const since = end - 2 * MINUTE;

  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const next = points[i + 1]?.time ?? end;

    if (point.value !== null && point.time >= start && (!peak || point.value > peak.value)) peak = point;

    if (point.value === null || next - point.time > MAX_GAP) {
      anchor = null;
      continue;
    }

    // Each state holds until the next change. Include the value in effect
    // exactly two minutes ago, even when updates are irregular.
    if (point.time <= since && point.time >= start) anchor = point;

    if (next > since) {
      lowPoint = Math.min(lowPoint, point.value);
      highPoint = Math.max(highPoint, point.value);
    }

    const dt = Math.max(0, Math.min(end, next) - Math.max(start, point.time));
    observed += dt;

    if (point.value >= low && point.value < high) inRange += dt;
  }

  const change = anchor && last?.value != null ? last.value - anchor.value : null;
  const rate = change === null ? null : change / 2;
  const swing = change === null ? null : highPoint - lowPoint;

  return { peak, inRange, observed, rate, change, swing };
}

// Keep the actual unit for scale, trend thresholds and assistive labels.
export const temperatureSuffix = unit => unit === '°F' ? '°' : unit;

// What the header shows for the 2-minute change, as text plus a direction
// (1 up, -1 down, 0 for steady or no net change) so other labels can agree.
// A return to the starting temperature after a spike is different from two
// quiet minutes. The display ignores excursions smaller than 1°C.
export function trendShown({ change, swing }, unit) {
  if (change === null) return { text: 'Waiting for 2 min of data', direction: 0 };

  if (Math.round(swing * 100) < (unit === '°C' ? 100 : 180)) return { text: 'Steady over 2 min', direction: 0 };

  const amount = Math.round(Math.abs(change));

  if (!amount) return { text: 'No net change in 2 min', direction: 0 };

  return { text: (change > 0 ? 'Up ' : 'Down ') + amount + temperatureSuffix(unit) + ' in 2 min', direction: Math.sign(change) };
}

export const trendText = (summary, unit) => trendShown(summary, unit).text;

// Moving up a band is immediate. Moving down needs the reading this far below
// the edge, so a value hovering on a boundary stops flickering. Set in °F.
export const BAND_MARGIN = 2;

export function holdBand(bands, value, previous, unit, margin = BAND_MARGIN) {
  const raw = bands.findIndex(b => b.below == null || value < b.below);
  let at = bands.indexOf(previous);

  if (raw < 0 || at <= raw) return bands[raw];

  const room = margin * (unit === '°C' ? 5 / 9 : 1);

  while (at > raw && value < bands[at - 1].below - room) at--;

  return bands[at];
}

// The unit the sensor reports when it differs from the dashboard, else null.
export function unitProblem(state, unit) {
  const reported = state?.attributes?.unit_of_measurement;

  return typeof reported === 'string' && reported.trim() && reported.trim() !== unit ? reported.trim() : null;
}

// Never show a number from cached history as the current measurement.
// `previous` is the band shown last time; it keeps the label steady near an
// edge. The number is always the real reading, so a value that rounds onto the
// edge reads "<550" only while the label is still the band below it.
export function currentReading(state, connected, now, config, previous = null) {
  const { bands = [], unit } = config;
  const point = state && reading(state);

  if (!connected) return { problem: 'Connection lost' };

  if (point?.value == null || !Number.isFinite(point.time)) return { problem: config.offline || 'Probe offline' };

  const trueBand = bands.find(b => b.below == null || point.value < b.below);
  const band = holdBand(bands, point.value, previous, unit);
  const rounded = Math.round(point.value);
  const crosses = band === trueBand && band && band.below != null && rounded >= band.below;
  const number = crosses ? '<' + band.below : String(rounded);

  return {
    number, unit, band, trueBand, age: Math.max(0, now - point.time),
    recent: now - point.time <= MAX_GAP,
  };
}

export const duration = ms => {
  const minutes = Math.floor(ms / MINUTE);

  if (minutes < 60) return minutes === 0 && ms > 0 ? '<1 min' : minutes + ' min';

  return Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + minutes % 60 + 'm' : '');
};

export const lastGood = points => points.findLast(p => p.value !== null) ?? null;

// Above the coldest band a probe that never changes is a fault, not a steady fire.
const FROZEN_AFTER = 10 * MINUTE;

const clockTime = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });

const lowerFirst = text => text.charAt(0).toLowerCase() + text.slice(1);

// A phase the shown 2-minute trend contradicts is worse than none.
// Steady and no net change do not oppose either direction.
const opposed = (phase, direction) => direction !== 0 && (phase === 'Cooling down' ? direction > 0 : direction < 0);

// Everything the flue header shows, decided in one place. `tone` is
// 'normal' | 'frozen' | 'over' | 'problem'. `alert` names a state worth
// announcing to a screen reader, so the card can speak once on entry.
// `band` and `over` are the memory from the last call (the band shown, and
// whether a red episode is running); the result returns the memory for the next.
export function flueStatus({ state, connected, now, config, summary, phase, lastGood: last = null, band: previous = null, over: wasOver = false }) {
  const { unit, bands = [], high } = config;
  const current = currentReading(state, connected, now, config, previous);
  const suffix = temperatureSuffix(unit);

  // An outage ends the red header but not the episode, so a hot return is red again.
  const problem = (alert, text) => ({
    tone: 'problem', alert, announcement: text, problem: text, number: null, unit: '',
    primary: text, recent: false, band: null, phase: null, episode: alert !== 'unit' && wasOver,
    secondary: alert === 'unit' || !last ? '' : 'Last ' + Math.round(last.value) + suffix + ' at ' + clockTime.format(last.time),
  });

  if (!connected) return problem('lost', current.problem);

  if (current.problem) return problem('offline', current.problem);

  const reported = unitProblem(state, unit);

  if (reported) return problem('unit', 'Sensor reports ' + reported + ', dashboard expects ' + unit);

  const { band, trueBand, number, recent, age } = current;
  const value = Number(state.state);
  const quiet = age > FROZEN_AFTER && bands[0]?.below != null;
  const cold = value < bands[0]?.below;
  const frozen = quiet && !cold;
  const direction = recent ? trendShown(summary, unit).direction : 0;
  const shown = recent && phase && !opposed(phase, direction) ? phase : null;
  const trend = recent ? trendText(summary, unit) : 'Last change ' + duration(age) + ' ago';
  const notice = 'No change for ' + duration(age);
  const result = { number, unit: suffix, recent, age, band, phase: shown, problem: undefined, alert: null, announcement: null, episode: false };
  const clear = Number.isFinite(config.highClear) ? Math.min(config.highClear, high) : high;

  if (Number.isFinite(high) && (value >= high || (wasOver && value >= clear))) {
    const limit = bands.find(b => b.below == null || high < b.below);
    // Between the clear level and the limit the red header stays, but the label
    // names the band the number is actually in.
    const inBand = value >= high ? band : trueBand;
    const label = inBand?.label ?? limit?.label ?? 'Too hot';
    // The action stays up above the probe limit. Older views have no action and
    // carry the instruction in the label, so that label is the main line, once.
    const primary = inBand?.action ?? limit?.action ?? limit?.label ?? label;
    // Before a trend exists the label alone is enough.
    const detail = frozen ? notice + '. Check the probe' : recent && summary.change === null ? '' : trend;

    return {
      ...result, tone: 'over', alert: 'over', primary, episode: true,
      secondary: frozen || primary === label ? detail : detail ? label + ', ' + lowerFirst(detail) : label,
      announcement: 'Flue ' + number + suffix + '. ' + primary,
    };
  }

  if (frozen) return { ...result, tone: 'frozen', primary: notice, secondary: 'Check the probe' };

  return { ...result, tone: 'normal', primary: quiet ? 'Steady' : trend, secondary: shown || band?.label || '' };
}

// Browser clock minus Home Assistant clock, from states pushed while connected.
// Each lag is "received minus last_updated": the real offset plus any delay. Keep
// the smallest since connecting, so a slow link that delivers late readings is
// never mistaken for a wrong clock. A state delivered on connect can be old, so
// callers feed this only for pushes after the first one.
export const NO_LAG = { count: 0, least: Infinity };

// Below this the clocks are treated as equal.
export const SKEW_IGNORED = 5000;

export function observeLag(seen, state, received) {
  const lag = received - Date.parse(state?.last_updated);

  return Number.isFinite(lag) ? { count: seen.count + 1, least: Math.min(seen.least, lag) } : seen;
}

// Null until there are enough samples to say anything.
export function clockOffset({ count, least }) {
  if (count < 3) return null;

  return Math.abs(least) < SKEW_IGNORED ? 0 : least;
}

// Reject if the promise has not settled in `ms`. The caller can then retry;
// a late answer is ignored by whatever generation check the caller already has.
export function withTimeout(promise, ms) {
  let timer;

  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Request timed out')), ms);
  });

  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

// An input_text with no value yet is empty or `unknown`; only a missing or
// `unavailable` helper means the history cannot be read.
export const burnDaysEmpty = raw => raw === '' || raw === 'unknown';

// Intraday plots (6 hr, 24 hr) use 5-minute means and append live readings
// after the last completed bucket so the trace meets "Now". The week uses
// hourly means plus hourly maxima. Nulls stay intact so gaps remain visible.
export function aggregateTrace(rows, minutes, end, live = []) {
  const start = end - minutes * MINUTE;
  const weekly = minutes > 1440;
  const gap = weekly ? 60 * MINUTE : BUCKET;
  const points = [];
  const maxima = [];
  let peak = null;
  let lastRowEnd = null;

  for (const row of rows) {
    const time = row.start + gap / 2;

    if (!Number.isFinite(time) || time < start || time > end) continue;
    points.push({ time, value: Number.isFinite(row.mean) ? row.mean : null });
    const value = Number.isFinite(row.max) ? row.max : null;

    if (value !== null && (!peak || value > peak.value)) peak = { value, time: row.start };

    if (weekly) maxima.push({ time, value });
    lastRowEnd = Math.max(lastRowEnd ?? 0, row.start + gap);
  }

  // Hours the statistics have not reported yet (Recorder lags the clock) come from
  // live readings. They add a peak and an hourly-peak point, never a mean:
  // a mean over part of an hour would pass as an hourly figure.
  if (weekly && live.length) {
    const tailStart = Math.max(start, lastRowEnd ?? start);
    const hours = new Map();

    for (const point of live) {
      if (point.value === null || point.time < tailStart || point.time > end) continue;

      if (!peak || point.value > peak.value) peak = { value: point.value, time: point.time };

      const hour = Math.floor(point.time / gap) * gap;
      hours.set(hour, Math.max(hours.get(hour) ?? -Infinity, point.value));
    }

    for (const [hour, value] of Array.from(hours).sort((a, b) => a[0] - b[0])) {
      maxima.push({ time: Math.min(hour + gap / 2, end), value });
    }
  }

  if (!weekly && live.length) {
    const tailStart = Math.max(start, lastRowEnd ?? start);
    const buckets = new Map();

    for (const point of live) {
      if (point.value === null || point.time < tailStart || point.time > end) continue;

      if (!peak || point.value > peak.value) peak = { value: point.value, time: point.time };

      const bucketStart = Math.floor(point.time / BUCKET) * BUCKET;
      const entry = buckets.get(bucketStart) ?? { sum: 0, count: 0, last: point };
      entry.sum += point.value;
      entry.count++;
      entry.last = point;
      buckets.set(bucketStart, entry);
    }

    const sortedStarts = Array.from(buckets.keys()).sort((a, b) => a - b);

    for (let i = 0; i < sortedStarts.length; i++) {
      const bucketStart = sortedStarts[i];
      const { sum, count, last } = buckets.get(bucketStart);
      const mean = sum / count;
      const mid = bucketStart + BUCKET / 2;
      const isFinal = i === sortedStarts.length - 1;

      if (!isFinal && bucketStart + BUCKET <= end) {
        points.push({ time: mid, value: mean });
        continue;
      }

      const prev = points.at(-1);

      if (prev && last.time - prev.time > BUCKET && mid < last.time && mid - prev.time <= BUCKET) {
        points.push({ time: mid, value: mean });
      }

      points.push({ time: last.time, value: last.value });
    }
  }

  return { points, maxima, start, end, gap, peak };
}

// Only compare observed starts. Never treat the first hot bucket after missing
// history as ignition. Count short dips as part of the burn until 30 min cold.
export function burnSessions(rows, threshold) {
  const sessions = [];
  let active = [];
  let cold = [];
  let previous;

  function finish() {
    if (active.length >= 2) sessions.push(active);
    active = [];
    cold = [];
  }

  for (const row of rows) {
    if (row.start !== previous?.end || !Number.isFinite(row.mean)) {
      finish();
      previous = Number.isFinite(row.mean) ? row : undefined;
      continue;
    }

    if (row.mean > threshold) {
      if (active.length || previous.mean <= threshold) active.push(...cold, row);
      cold = [];
    } else if (active.length) {
      cold.push(row);

      if (cold.length * BUCKET >= 30 * MINUTE) finish();
    }

    previous = row;
  }

  finish();

  return sessions;
}

export function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = sorted.length >> 1;

  if (!sorted.length) return null;

  return (sorted[middle] + sorted[(sorted.length - 1) >> 1]) / 2;
}

// Compare the same elapsed five-minute interval in earlier burns only. The
// population can shrink toward the tail, so carry its size at each point.
export function compareBurn(sessions, index) {
  const prior = sessions.slice(0, index);
  const points = sessions[index].map(row => ({ time: row.start + BUCKET / 2, value: row.mean }));

  const typical = points.map(({ time }, i) => {
    const peers = prior.flatMap(session => session[i] ? [session[i].mean] : []);

    return { time, value: peers.length >= 3 ? median(peers) : null, count: peers.length };
  });

  return { points, typical, count: typical.at(-1).count };
}

// Each dot is a five-minute mean. Describe the interval ending at this
// elapsed time, using only peers that reached this point in their own burn.
export function burnReading({ points, typical }, index, unit) {
  const { value, count } = typical[index];
  const selected = Math.round(points[index].value);
  const result = { elapsed: (index + 1) * BUCKET, selected: selected + unit, count };

  if (value === null) return { ...result, usual: null, headline: null };

  const usual = Math.round(value);
  const difference = selected - usual;

  const headline = difference === 0 ? 'About the same as usual'
    : Math.abs(difference) + unit + (difference > 0 ? ' hotter' : ' cooler') + ' than usual';

  return { ...result, usual: usual + unit, headline };
}

// Recorder stores state changes. Carry each state up to the next change but
// never infer a starting temperature from a later reading or cross an outage.
export function roomResponse(history, start, end) {
  const initial = history.findLast(p => p.time <= start);

  if (initial?.value == null) return null;

  const hour = 60 * MINUTE;
  let value = initial.value;
  let firstDegree = null;
  let afterHour = null;
  let through = Math.min(end, start + 2 * hour);

  for (const p of history) {
    if (p.time <= start) continue;

    if (p.time > through) break;

    if (p.time > start + hour && afterHour === null) afterHour = value;

    if (p.value === null) {
      through = p.time - 1;
      break;
    }

    value = p.value;

    if (value >= initial.value + 1 && firstDegree === null) firstDegree = p.time - start;
  }

  const delta = t => Math.round((t - initial.value) * 10) / 10;

  return {
    firstDegree,
    hour: through >= start + hour ? delta(afterHour ?? value) : null,
    twoHours: through >= start + 2 * hour ? delta(value) : null,
  };
}

export function dailyMinutes(hours, target) {
  if (hours === null) return 'Unavailable';

  const elapsed = Math.floor(hours * 60);

  return elapsed >= target
    ? elapsed + ' min · Target met' : elapsed + ' of ' + target + ' min';
}

const PHASE_WINDOW = 10 * MINUTE;

const SLOW_PHASE_WINDOW = 30 * MINUTE;

const PHASE_HOLD = 2 * MINUTE;

export const PHASE_HISTORY = PHASE_WINDOW + PHASE_HOLD;

const coolingThreshold = (value, unit) => {
  const base = unit === '°C' ? 5 / 1.8 : 5;

  return Math.max(base, Math.max(0, value) * 0.04);
};

// Segment each contiguous trace into warming vs cooling legs using peak/trough
// hysteresis so plotted lines change colour at the actual turns with zero lag
// and stay blue through slow coal-bed cooldowns.
export function traceCooling(points, config, gap = MAX_GAP) {
  const cooling = points.map(() => false);

  if (gap > BUCKET) return cooling;

  const unit = config?.unit;
  let runStart = 0;

  while (runStart < points.length) {
    if (points[runStart].value == null) {
      runStart++;
      continue;
    }

    let runEnd = runStart + 1;

    while (
      runEnd < points.length &&
      points[runEnd].value != null &&
      points[runEnd].time - points[runEnd - 1].time <= gap
    ) {
      runEnd++;
    }

    let dir = 0;
    let lowVal = points[runStart].value;
    let highVal = lowVal;
    // Before a direction is known the first leg starts at the running extreme,
    // not the run start, so a steady or rising stretch is not painted as cooling.
    let lowIdx = runStart;
    let highIdx = runStart;
    let extIdx = runStart;
    let extVal = lowVal;
    let segStart = runStart;
    const legs = [];

    for (let i = runStart + 1; i < runEnd; i++) {
      const value = points[i].value;

      if (dir === 0) {
        if (value <= lowVal) {
          lowVal = value;
          lowIdx = i;
        }

        if (value >= highVal) {
          highVal = value;
          highIdx = i;
        }

        if (value - lowVal >= coolingThreshold(lowVal, unit)) {
          dir = 1;
          segStart = lowIdx;
          extIdx = i;
          extVal = value;
        } else if (highVal - value >= coolingThreshold(highVal, unit)) {
          dir = -1;
          segStart = highIdx;
          extIdx = i;
          extVal = value;
        }
      } else if (dir === 1) {
        if (value >= extVal) {
          extIdx = i;
          extVal = value;
        } else if (extVal - value >= coolingThreshold(extVal, unit)) {
          legs.push({ from: segStart, to: extIdx, dir: 1 });
          segStart = extIdx;
          dir = -1;
          extIdx = i;
          extVal = value;
        }
      } else if (value <= extVal) {
        extIdx = i;
        extVal = value;
      } else if (value - extVal >= coolingThreshold(extVal, unit)) {
        legs.push({ from: segStart, to: extIdx, dir: -1 });
        segStart = extIdx;
        dir = 1;
        extIdx = i;
        extVal = value;
      }
    }

    if (dir !== 0) legs.push({ from: segStart, to: runEnd - 1, dir });

    for (const leg of legs) {
      if (leg.dir !== -1) continue;

      for (let k = leg.from + 1; k <= leg.to; k++) cooling[k] = true;

      if (leg.from === runStart) cooling[runStart] = true;
    }

    runStart = runEnd;
  }

  return cooling;
}

// Use older five-minute statistics only to distinguish a cold start from a
// rebound. If the earlier state is unknown, say "Warming up" without guessing.
export function priorHeat(rows, before, bands) {
  let next = before;

  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];

    if (row.start + BUCKET > before) continue;

    if (next - row.start > 2 * BUCKET || !Number.isFinite(row.max)) break;

    if (row.max < bands[0].below) return false;

    if (row.max >= bands[1].below) return true;
    next = row.start;
  }

  return null;
}

// Average only the samples in each trailing half-minute. This keeps a single
// converter step from repeatedly cancelling an otherwise sustained direction.
// Use raw values separately for every band and warning decision.
function phaseReadings(points) {
  const means = [];
  let first = 0;
  let sum = 0;

  for (const [i, point] of points.entries()) {
    if (point.value === null) {
      first = i + 1;
      sum = 0;
      means.push(null);
      continue;
    }

    while (points[first].time <= point.time - MINUTE / 2) sum -= points[first++].value;
    sum += point.value;
    means.push(sum / (i - first + 1));
  }

  return means;
}

// Evaluate both ends of the moving window. With irregular Recorder samples the
// delta can change as an old reading expires, even when no new value arrives.
// Fall back to a 30-minute window when a slow cooldown drifts below 5°/10 min.
export function fluePhases(points, config, gap = MAX_GAP, heated = null) {
  const phases = points.map(() => null);

  if (gap > BUCKET || !config.bands?.[1]) return phases;

  const means = phaseReadings(points);
  const { bands, unit } = config;
  const cold = bands[0].below;
  const warm = bands[1].below;
  // The band the card would show, so a reading hovering on an edge cannot
  // flip the phase between a name and the band label.
  let shown = null;
  const atOrAbove = edge => (at => at > 0 && bands[at - 1].below >= edge)(bands.indexOf(shown));
  const threshold = config.unit === '°C' ? 5 / 1.8 : 5;
  const drift = config.unit === '°C' ? 1 / 1.8 : 1;
  let anchor = 0;
  let slowAnchor = 0;
  let direction = 0;
  let pending = 0;
  let since = 0;

  function assess(time, delta, slowDelta) {
    let next = Math.abs(delta) >= threshold ? Math.sign(delta) : 0;

    if (!next && slowDelta !== null && Math.abs(slowDelta) >= threshold &&
        Math.abs(delta) >= drift && Math.sign(delta) === Math.sign(slowDelta)) {
      next = Math.sign(slowDelta);
    }

    if (next !== pending) {
      pending = next;
      since = time;
    }

    if (time - since >= PHASE_HOLD) direction = next;
  }

  function slowDeltaAt(evalTime, currentIndex, currentMean) {
    const slowBoundary = evalTime - SLOW_PHASE_WINDOW;

    while (slowAnchor < currentIndex && points[slowAnchor + 1].time <= slowBoundary) slowAnchor++;

    return points[slowAnchor].time <= slowBoundary ? currentMean - means[slowAnchor] : null;
  }

  for (let i = 0; i < points.length; i++) {
    const { time, value } = points[i];
    const previous = points[i - 1];

    if (value == null || (previous && time - previous.time > gap)) {
      anchor = slowAnchor = value == null ? i + 1 : i;
      heated = null;
      direction = pending = 0;
      shown = null;

      if (value == null) continue;
    }

    if (value < cold) heated = false;
    else if (value >= warm) heated = true;
    shown = holdBand(bands, value, shown, unit);

    const boundary = time - PHASE_WINDOW;

    if (points[anchor].time > boundary) continue;

    while (anchor < i && points[anchor + 1].time <= boundary) {
      anchor++;

      if (points[anchor].time < boundary) {
        const evalTime = points[anchor].time + PHASE_WINDOW;

        assess(evalTime, means[i - 1] - means[anchor], slowDeltaAt(evalTime, i - 1, means[i - 1]));
      }
    }

    assess(time, means[i] - means[anchor], slowDeltaAt(time, i, means[i]));

    // The numeric bands always take priority when cold, in range or high.
    if (shown === bands[0] || atOrAbove(config.target[0]) || value >= config.target[0]) continue;

    if (direction < 0) phases[i] = 'Cooling down';

    if (direction > 0) {
      if (atOrAbove(warm) || heated === null) phases[i] = 'Warming up';
      else phases[i] = heated ? 'Warming again' : 'Starting up';
    }
  }

  return phases;
}
