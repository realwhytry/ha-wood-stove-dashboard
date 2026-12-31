// Independent live and burn history cards share one interactive plot.
import './stove-panels.js?v=13';
import { combineHistory, historyPlan } from './stove-history.js?v=13';
import { clearPreview, readPeriod, readPreview, readStatisticsPreview, writePeriod, writePreview, writeStatisticsPreview } from './stove-cache.js?v=13';
import { BUCKET, MAX_GAP, MINUTE, NO_LAG, PHASE_HISTORY, SKEW_IGNORED, aggregateTrace, burnReading, burnSessions, clockOffset, compareBurn, currentReading, fluePhases, mergeReadings, observeLag, priorHeat, reading, roomResponse, summarize, temperatureSuffix, traceCooling, trendText, unitProblem, withTimeout } from './stove-data.js?v=13';

// Only full-resolution readings from this session can seed incremental requests.
let recentTrace;

const HOUR = 60 * MINUTE;
const RAW_WINDOW = HOUR + PHASE_HISTORY + MAX_GAP;

// Both intraday tabs slice the same five-minute statistics.
const historyPeriod = minutes => minutes === 360 ? 1440 : minutes;

// Visibility, reconnect and card recreation can coincide. Share the transport,
// but let each consumer check its own generation before accepting the answer.
const pendingReads = new WeakMap();

function readOnce(connection, key, now, fetchRows) {
  let pending = pendingReads.get(connection);

  if (!pending) {
    pending = new Map();
    pendingReads.set(connection, pending);
  }

  const prior = pending.get(key);

  if (prior && now >= prior.time && now - prior.time < 1000) return prior.promise;

  const promise = withTimeout(fetchRows(), REQUEST_TIMEOUT).finally(() => {
    if (pending.get(key)?.promise === promise) pending.delete(key);
  });
  pending.set(key, { time: now, promise });

  return promise;
}

// A Home Assistant call that has not answered by now is retried.
const REQUEST_TIMEOUT = 30_000;

const PERIOD_LABELS = { 60: 'Last hour', 360: 'Last 6 hours', 1440: 'Last 24 hours', 10080: 'Last 7 days' };

const SVG = 'http://www.w3.org/2000/svg';

const signed = n => (n > 0 ? '+' : '') + n.toFixed(1);

const clock = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });

const preciseTime = new Intl.DateTimeFormat([], { timeStyle: 'medium' });

const dateTime = new Intl.DateTimeFormat([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });

const weekday = new Intl.DateTimeFormat([], { weekday: 'short' });

const timeLabel = t => clock.format(t);

const duration = ms => {
  const minutes = Math.floor(ms / MINUTE);

  if (minutes < 60) return minutes === 0 && ms > 0 ? '<1 min' : minutes + ' min';

  return Math.floor(minutes / 60) + 'h' + (minutes % 60 ? ' ' + minutes % 60 + 'm' : '');
};

const BURNS = 'burns';

function chartTemplate({ controls, legend, details = '' }) {
  const template = document.createElement('template');

  template.innerHTML = `
<style>
  :host {
    display:block; min-width:0; overflow-anchor:none;
    --trace-ink:var(--warning-color,currentColor); --trace-high:var(--error-color,currentColor);
    --trace-tint:var(--secondary-background-color); --trace-rule:var(--divider-color,currentColor);
    --trace-ground:var(--card-background-color);
  }
  ha-card { display:block; padding:24px 24px 8px; font-variant-numeric:tabular-nums; color:var(--primary-text-color); }
  header, nav, .key, summary, .toggle, dl div { display:flex; align-items:center; gap:8px; }
  header, summary, dl div { justify-content:space-between; }
  header { display:grid; grid-template-columns:auto minmax(0,1fr); gap:16px; }
  .title { font-size:11px; font-weight:600; color:var(--secondary-text-color); letter-spacing:.1em; text-transform:uppercase; }
  .reading { display:flex; align-items:baseline; letter-spacing:-.04em; font-size:clamp(44px,calc(13.5 * var(--trace-cqi,1vw)),68px); font-weight:300; line-height:1.08; }
  .direction { text-align:right; text-wrap:balance; line-height:1.3; }
  .trend { font-size:clamp(16px,calc(4.8 * var(--trace-cqi,1vw)),24px); font-weight:500; letter-spacing:-.02em; }
  .band { font-size:15px; margin-top:4px; color:var(--secondary-text-color); }
  .problem, .elevated { color:var(--trace-high); }
  .elevated { font-weight:500; }
  ha-card.wide header { gap:24px; }
  ha-card.wide .direction { text-align:left; border-left:1px solid var(--trace-rule); padding-left:24px; }
  nav {
    gap:2px; justify-content:space-between; margin-top:12px; padding:3px;
    border-radius:11px; border:1px solid var(--trace-rule);
  }
  button, select {
    font:inherit; font-size:14px; color:var(--secondary-text-color); border:none;
    background:none; min-height:44px; padding:0 12px; border-radius:8px; cursor:pointer;
  }
  button { flex:1; min-height:40px; font-weight:500; white-space:nowrap; }
  .choose { display:flex; align-items:center; gap:12px; margin-top:8px; font-size:14px; white-space:nowrap; }
  select { flex:1; min-width:0; max-width:280px; background:var(--trace-tint); color:inherit; }
  option { color:CanvasText; background:Canvas; }
  button[aria-pressed=true] {
    color:var(--primary-text-color); background:var(--trace-tint);
    box-shadow:inset 0 0 0 1px var(--trace-edge, var(--trace-rule));
  }
  button:hover, select:hover { color:var(--primary-text-color); }
  button:active, summary:active { opacity:.75; }
  :focus-visible { outline:2px solid var(--primary-text-color); outline-offset:2px; }
  summary:focus-visible { outline-offset:-2px; border-radius:4px; }
  .history { font-size:18px; line-height:1.4; margin-top:12px; }
  .basis { margin:4px 0 0; }
  .empty { padding-bottom:16px; }
  .comparison { font-size:clamp(19px,calc(5 * var(--trace-cqi,1vw)),24px); font-weight:500; letter-spacing:-.02em; }
  .plot { position:relative; margin-top:16px; }

  input { position:absolute; inset:0; width:100%; height:100%; margin:0; opacity:0; pointer-events:none; }
  .plot:focus-within { outline:2px solid var(--primary-text-color); outline-offset:2px; }
  svg { display:block; width:100%; height:176px; overflow:visible; touch-action:pan-y; cursor:crosshair; }
  path, line { stroke:var(--trace-rule); fill:none; }
  .series { stroke:var(--trace-ink); stroke-width:2.5; stroke-linejoin:round; stroke-linecap:round; }
  .maxima { stroke:var(--secondary-text-color); stroke-width:1.5; stroke-linejoin:round; }
  .typical { stroke:var(--secondary-text-color); stroke-width:1.5; stroke-dasharray:5 4; }
  .limit { stroke:var(--trace-high); stroke-dasharray:4 5; }
  .marker { fill:var(--trace-ink); stroke:var(--trace-ground); stroke-width:2; }
  .series.cooling { stroke:var(--trace-cooling); }
  .marker.cooling { fill:var(--trace-cooling); }
  .peer { fill:var(--secondary-text-color); }
  .cursor { stroke:var(--secondary-text-color); }
  svg text { font:inherit; font-size:11px; fill:var(--secondary-text-color); }
  svg text.zone-label { font-size:10px; letter-spacing:.03em; fill:var(--trace-ink); opacity:.78; pointer-events:none; }
  svg text.limit-label { font-size:10px; letter-spacing:.03em; fill:var(--trace-high); opacity:.82; pointer-events:none; }
  .key, dt, caption, p, .context { font-size:13px; color:var(--secondary-text-color); line-height:1.45; }
  .context.inspecting { color:var(--primary-text-color); font-weight:500; }
  .key { gap:16px; flex-wrap:wrap; margin-top:12px; }
  .key span { display:inline-flex; align-items:center; gap:8px; }
  .key span::before { content:""; width:16px; border-top:2px solid var(--trace-ink); }
  .key .baseline::before { border-top:2px dashed currentColor; }
  .key .max::before { border-top:2px solid currentColor; }
  .burn-key { gap:8px 16px; font-variant-numeric:tabular-nums; }
  .burn-key b { color:var(--primary-text-color); font-size:16px; font-weight:500; }
  details { margin-top:8px; }
  summary { min-height:44px; list-style:none; cursor:pointer; }
  summary::-webkit-details-marker { display:none; }
  .toggle { font-size:14px; gap:12px; padding-right:4px; }
  .toggle::after { content:""; width:7px; height:7px; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg); }
  details[open] .toggle::after { transform:rotate(225deg); }
  summary:hover .toggle { text-decoration:underline; text-underline-offset:4px; }
  dl { margin:4px 0 8px; font-size:14px; }
  dl div { padding:8px 0; border-top:1px solid var(--trace-rule); }
  dd { margin:0; text-align:right; }
  table { width:100%; font-size:13px; border-collapse:collapse; margin:16px 0 8px; }
  caption { text-align:left; padding-bottom:8px; }
  th, td { font-weight:400; text-align:right; padding:8px 0 8px 8px; border-top:1px solid var(--trace-rule); }
  thead th { color:var(--secondary-text-color); white-space:nowrap; }
  th:first-child { text-align:left; padding-left:0; overflow-wrap:anywhere; }
  td { white-space:nowrap; }
  p { margin:8px 0; }
  [hidden], .key [hidden] { display:none; }
  ha-card.compact { padding:20px 16px 4px; }
  ha-card.compact header { gap:12px; }
  ha-card.compact button { padding:0 4px; font-size:13px; }
  ha-card.compact .band { font-size:14px; }
  ha-card.compact .key { font-size:12px; margin-top:8px; }
  ha-card.compact svg { height:152px; }
  ha-card.compact .plot { margin-top:12px; }
  ha-card.compact .trend { font-size:16px; }
  ha-card.compact nav { gap:2px; }
  ha-card.compact details { margin-top:4px; }
  ha-card.narrow { padding:16px 12px 4px; }
  ha-card.narrow nav { gap:0; }
  ha-card.narrow button { font-size:12px; }
  ha-card.narrow header { gap:8px; }
  ha-card.narrow .reading { font-size:40px; }
  ha-card.narrow .trend { font-size:15px; }
  ha-card.narrow .burn-key { gap:12px; }
  ha-card.narrow .burn-key span { gap:4px; font-size:12px; }
  ha-card.narrow .burn-key b { font-size:14px; }
  ha-card.narrow .burn-key span::before { width:12px; }
  ha-card.narrow .context, ha-card.narrow table, ha-card.narrow thead th { font-size:12px; }
  ha-card.narrow svg { height:144px; }
</style>
<style class="surface"></style>
<ha-card>
  ${controls}
  <div class="history" hidden></div>
  <p class="basis" hidden></p>
  <div class="plot">
    <svg role="img" aria-label="Flue temperature"></svg>
    <input type="range" aria-label="Inspect flue reading" min="0" step="1" hidden>
  </div>
  ${legend}
  <details hidden>
    <summary><output aria-live="off" class="context"></output><span class="toggle">Details</span></summary>
    <dl></dl>
    <p class="note" hidden></p>
    ${details}
  </details>
  <p class="status" role="status" hidden></p>
</ha-card>`;

  return template;
}

const traceTemplate = chartTemplate({
  controls: `
  <div class="title">Flue temperature</div>
  <header>
    <div class="reading"><span class="current">—</span><span class="unit"></span></div>
    <div class="direction"><div class="trend"></div><div class="band"></div></div>
  </header>
  <nav aria-label="Flue chart period">
    <button data-minutes="60">1 hr</button>
    <button data-minutes="360">6 hr</button>
    <button data-minutes="1440">24 hr</button>
    <button data-minutes="10080">7 days</button>
  </nav>`,
  legend: '<div class="key stats-key" hidden><span class="mean"></span><span class="max" hidden>Hourly peak</span></div>',
});

const burnTemplate = chartTemplate({
  controls: `
  <div class="title">Burns · Past 7 days</div>
  <label class="choose" hidden>Burn start<select aria-label="Burn start in the past seven days"></select></label>`,
  legend: '<div class="key burn-key" hidden><span>This burn <b></b></span><span class="baseline">Usual <b></b></span></div>',
  details: `
    <table hidden>
      <caption>Room changes · first two hours</caption>
      <thead><tr><th>Room</th><th>Time to +1°</th><th>1 hr</th><th>2 hr</th></tr></thead>
      <tbody></tbody>
    </table>`,
});

// Build paths in CSS-pixel space. Preserve the extrema of each column when
// a burst sends more readings than there are pixels on the display.
function pathFor(points, x, y, gap) {
  let path = '';
  let previous;
  let column;
  let first;
  let low;
  let high;
  let last;

  function flush() {
    if (!first) return;

    for (const p of new Set([first, ...(low.time < high.time ? [low, high] : [high, low]), last])) {
      path += (previous ? 'L' : 'M') + column + ' ' + y(p.value);
      previous = p;
    }

    first = null;
  }

  for (const p of points) {
    const next = Math.round(x(p.time));
    const broken = p.value === null || (last && p.time - last.time > gap);

    if (next !== column || broken) flush();

    if (broken) previous = null;

    if (p.value === null) continue;

    if (!first) {
      column = next;
      first = low = high = p;
    }

    if (p.value < low.value) low = p;

    if (p.value > high.value) high = p;
    last = p;
  }

  flush();

  return path;
}

// Keep strokes continuous at color changes without bridging outages.
// pathFor still breaks at gaps and preserves the extrema in each pixel column.
function drawSeries(add, chart) {
  const { points, x, y, cooling: coolingFlags } = chart;
  const gap = chart.gap ?? (chart.typical ? BUCKET : MAX_GAP);
  let start = 0;
  let cooling = Boolean(coolingFlags?.[0]);

  for (let i = 1; i <= points.length; i++) {
    const next = Boolean(coolingFlags?.[i]);

    if (i < points.length && next === cooling) continue;

    const segment = points.slice(start, i);
    add('path', { d: pathFor(segment, x, y, gap), class: cooling ? 'series cooling' : 'series' });

    const connected = i < points.length && points[i - 1].value !== null && points[i].value !== null &&
      points[i].time - points[i - 1].time <= gap;

    start = connected ? i - 1 : i;
    cooling = next;
  }
}

function svgNode(parent, name, props, label) {
  const el = document.createElementNS(SVG, name);

  for (const [key, value] of Object.entries(props)) el.setAttribute(key, value);

  if (label !== undefined) el.textContent = label;
  parent.append(el);

  return el;
}

// Update text in place so WebKit never sees an element emptied during a live refresh.
function setText(el, value) {
  const text = value == null ? '' : String(value);

  if (el.firstChild?.nodeType === 3 && el.childNodes.length === 1) {
    if (el.firstChild.data !== text) el.firstChild.data = text;

    return;
  }

  if (el.textContent !== text) el.textContent = text;
}

function setAttr(el, name, value) {
  const next = String(value);

  if (el.getAttribute(name) !== next) el.setAttribute(name, next);
}

function setHidden(el, hidden) {
  if (el.hidden !== hidden) el.hidden = hidden;
}

function setStyle(el, prop, value) {
  if (el.style[prop] !== value) el.style[prop] = value;
}

class StoveChart extends HTMLElement {
  generation = 0;

  constructor(template) {
    super();
    this.attachShadow({ mode: 'open' }).append(template.content.cloneNode(true));
    this.$ = selector => this.shadowRoot.querySelector(selector);
    this.svg = this.$('svg');
    this.cursor = this.$('input');
    this.details = this.$('details');
    this.details.ontoggle = () => {
      if (this.details.open && this.chart) this.showDetails();
    };

    this.observer = new ResizeObserver(() => {
      const resized = this.syncSize();
      const svgWidth = this.svg.clientWidth;

      if (resized || svgWidth !== this.lastSvgWidth || !this.plotKey) {
        this.lastSvgWidth = svgWidth;
        this.schedule();
      }
    });

    this.svg.onpointermove = this.svg.onpointerdown = e => {
      if (!this.chart) return;

      const { start, end, width } = this.chart;
      const ratio = (e.clientX - this.svg.getBoundingClientRect().left - 4) / width;
      clearTimeout(this.touchTimeout);

      if (e.pointerType === 'touch') this.touchTimeout = setTimeout(() => this.resetCursor(), 4000);
      this.inspectTime = start + ratio * (end - start);
      this.inspect();
    };

    this.svg.onpointerleave = event => {
      if (event.pointerType !== 'touch') this.resetCursor();
    };

    this.svg.onpointercancel = () => this.resetCursor();
    this.cursor.onblur = () => this.resetCursor();
    this.cursor.oninput = () => {
      this.inspectTime = this.chart?.points[this.cursor.value]?.time;
      this.inspect();
    };

    this.cursor.onkeydown = event => {
      if (event.key === 'Escape') this.resetCursor();
    };
  }

  resetCursor() {
    clearTimeout(this.touchTimeout);
    this.inspectTime = null;
    this.inspect();
  }

  setConfig(config) {
    if (!config.entity || !config.target || !config.unit) throw Error('Missing flue configuration');

    this.config = config;
    this.$('.surface').textContent = config.surface ?? '';
    this.inspectTime = null;
    this.plotKey = null;
    this.plotRefs = null;
    this.resetData();
    this.resume();
  }

  getCardSize() {
    return 7;
  }

  syncSize() {
    const width = this.getBoundingClientRect().width;

    if (!width || Math.abs(width - (this.lastWidth ?? 0)) < 0.5) return false;
    this.lastWidth = width;
    this.style.setProperty('--trace-cqi', (width / 100).toFixed(2) + 'px');
    const card = this.$('ha-card');
    card.classList.toggle('wide', width >= 640);
    card.classList.toggle('compact', width <= 540);
    card.classList.toggle('narrow', width <= 350);

    return true;
  }

  connectedCallback() {
    this.syncSize();
    this.observer.observe(this);
    document.addEventListener('visibilitychange', this.resume);
    this.resume();
  }

  disconnectedCallback() {
    document.removeEventListener('visibilitychange', this.resume);
    this.observer.disconnect();
    clearTimeout(this.touchTimeout);
    clearInterval(this.timer);
    cancelAnimationFrame(this.frame);
    this.frame = null;
    this.generation++;
    this.timer = null;
  }

  now() {
    return Date.now();
  }

  get active() {
    return this.ha && this.config && this.isConnected && !document.hidden;
  }

  request(period) {
    const cache = this.history.get(period);
    const age = cache && this.now() - cache.time;
    const fresh = cache && !cache.stale && (period === 60 || (age >= 0 && age < BUCKET));

    if (this.loading.has(period) || fresh) return;

    const generation = this.generation;
    this.loading.add(period);
    this.errors.delete(period);

    this.load(period, generation).catch(() => {
      if (generation === this.generation) this.errors.add(period);
    }).finally(() => {
      if (generation !== this.generation) return;
      this.loading.delete(period);
      this.schedule();
    });
  }

  async statistics(start, period) {
    const entity = this.config.entity;

    const data = await this.ha.callWS({
      type: 'recorder/statistics_during_period', statistic_ids: [entity],
      start_time: new Date(start).toISOString(), period, types: ['mean', 'max'],
    });

    return data[entity] ?? [];
  }

  schedule(plot = true) {
    if (!this.active) return;

    if (plot) this.needsPlot = true;

    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      const draw = this.needsPlot;
      this.needsPlot = false;
      this.paint(draw);
    });
  }

  showDetails() {
    const { metrics, note } = this.chart;
    const list = this.$('dl');
    const explanation = this.$('.note');

    // Leave the disclosure and its focus intact as the probe pushes readings.
    while (list.childElementCount < metrics.length) {
      const row = document.createElement('div');
      row.append(document.createElement('dt'), document.createElement('dd'));
      list.append(row);
    }

    while (list.childElementCount > metrics.length) list.lastElementChild.remove();
    metrics.forEach(([label, value], i) => {
      const row = list.children[i];

      setText(row.firstElementChild, label);
      setText(row.lastElementChild, value);
    });
    setHidden(explanation, !note);
    setText(explanation, note ?? '');
  }

  showChart(chart, key) {
    this.chart = chart;
    const { points, typical, metrics } = chart;
    const compare = typical?.some(p => p.value !== null);
    const busy = this.loading.has(key) && !this.history.has(key);

    const loading = chart.preview ? 'Refreshing history…' : 'Loading history…';
    const message = key === BURNS && this.ha.connected === false ? 'Burn history unavailable while offline.'
      : this.errors.has(key) ? 'History unavailable. Retrying shortly.' : busy ? loading : '';

    this.$('ha-card').classList.toggle('empty', !metrics.length && !busy);
    const title = this.$('.history');
    title.classList.toggle('comparison', Boolean(typical));
    const titleText = !points.length && message ? message : chart.headline ?? '';
    setText(title, titleText);
    setHidden(title, !typical && !titleText);
    const basis = this.$('.basis');
    const basisText = chart.basis ?? '';
    setText(basis, basisText);
    setHidden(basis, !typical && (!basisText || Boolean(message)));
    setHidden(this.details, !metrics.length || (!points.length && !this.isLive));

    if (this.details.open && !this.details.hidden) this.showDetails();

    const status = this.$('.status');
    const statusText = points.length ? message : '';
    setText(status, statusText);
    setHidden(status, !statusText);
    setHidden(this.cursor, !points.length);
    setHidden(this.$('.plot'), !points.length && !busy);

    if (!points.length) {
      if (this.plotLayer) {
        this.plotLayer.remove();
        this.plotLayer = null;
      }

      this.plotKey = null;
      this.plotRefs = null;
      setText(this.$('.context'), chart.context ?? '');

      return;
    }

    this.drawPlot(chart, compare);
  }

  drawPlot(chart, compare) {
    const { points, typical, start, end, live, maxima } = chart;
    const { target, high, unit } = this.config;

    const width = this.svg.clientWidth - 48;

    if (width < 50) return;
    this.lastSvgWidth = this.svg.clientWidth;
    const height = this.svg.clientHeight - 32;
    const step = unit === '°C' ? 100 : 200;
    let ceiling = high;

    for (const p of points) {
      if (p.value === null) continue;
      ceiling = Math.max(ceiling, p.value);
    }

    for (const p of typical ?? maxima ?? []) ceiling = Math.max(ceiling, p.value ?? 0);
    const bottom = 0;
    ceiling = Math.ceil((ceiling + step / 3) / step) * step;

    const x = time => 4 + width * (time - start) / (end - start);
    const y = value => Math.round(8 + height * (ceiling - value) / (ceiling - bottom));
    Object.assign(chart, { width, x, y });

    const nodes = [];
    const parts = [width, height, ceiling, typical ? 1 : 0, maxima?.length ? 1 : 0];

    const add = (tag, attrs, label) => {
      nodes.push([tag, attrs, label]);
      parts.push(tag, label ?? '');

      for (const value of Object.values(attrs)) parts.push(value);
    };

    const bandTop = Math.max(8, y(target[1]));
    const bandBottom = Math.min(8 + height, y(target[0]));

    if (bandTop < bandBottom) {
      add('rect', { x: 4, y: bandTop, width, height: bandBottom - bandTop, fill: 'var(--trace-ink)', opacity: .1 });

      if (bandBottom - bandTop >= 14) {
        const labelY = bandBottom - bandTop >= 24 ? bandTop + 13 : Math.round((bandTop + bandBottom) / 2 + 3.5);
        add('text', { x: 8, y: labelY, class: 'zone-label' }, 'Sweet spot');
      }
    }

    const labels = [];
    const guides = typical || !this.config.sessionStart ? [] : [this.config.bands[1].below, this.config.sessionStart];
    const ticks = [high, target[0], target[1], ...guides, bottom];

    for (const tick of new Set(ticks)) {
      if (tick < bottom || tick > ceiling) continue;
      const top = y(tick);

      if (!target.includes(tick)) {
        add('line', { x1: 4, x2: width + 4, y1: top, y2: top, class: tick === high ? 'limit' : '' });

        if (tick === high && top >= 16) {
          add('text', { x: 8, y: top - 4, class: 'limit-label' }, 'Too hot');
        }
      }

      if (labels.every(other => Math.abs(top - other) >= 12)) {
        add('text', { x: width + 12, y: top + 4 }, Math.round(tick * 10) / 10 + '°');
        labels.push(top);
      }
    }

    const steps = width < 420 ? 2 : 4;

    for (let i = 0; i <= steps; i++) {
      const time = start + (end - start) * i / steps;

      const label = typical ? (i === 0 ? 'Start' : duration(time - start))
        : i === steps ? 'Now' : this.minutes === 10080 ? weekday.format(time) : timeLabel(time);

      add('text', { x: Math.round(x(time) * 2) / 2, y: height + 28, 'text-anchor': i === 0 ? 'start' : i === steps ? 'end' : 'middle' }, label);
    }

    if (compare) add('path', { d: pathFor(typical, x, y, BUCKET), class: 'typical' });

    if (maxima?.length) add('path', { d: pathFor(maxima, x, y, chart.gap), class: 'maxima' });
    drawSeries(add, chart);
    const last = points.at(-1);

    if (live && last?.value != null) {
      const marker = chart.cooling?.at(-1) ? 'marker cooling' : 'marker';
      add('circle', { cx: Math.round(x(last.time) * 2) / 2, cy: y(last.value), r: 5, class: marker });
    }

    const sig = parts.join('\0');

    if (sig !== this.plotKey || !this.plotRefs) {
      const layer = document.createElementNS(SVG, 'g');

      for (const [tag, attrs, label] of nodes) svgNode(layer, tag, attrs, label);

      const refs = { line: svgNode(layer, 'line', { y1: 8, y2: height + 8, class: 'cursor' }) };

      if (typical) {
        refs.usualDot = svgNode(layer, 'circle', { r: 5, class: 'marker peer' });
        refs.selectedDot = svgNode(layer, 'circle', { r: 5, class: 'marker' });
      } else {
        if (maxima?.length) refs.peakDot = svgNode(layer, 'circle', { r: 4, class: 'marker peer', visibility: 'hidden' });
        refs.scrubDot = svgNode(layer, 'circle', { r: 5, class: 'marker', visibility: 'hidden' });
      }

      // Append before removing the old layer so the SVG is never emptied in WebKit.
      this.svg.append(layer);
      this.plotLayer?.remove();
      this.plotLayer = layer;
      this.plotKey = sig;
      this.plotRefs = refs;
    }

    Object.assign(chart, this.plotRefs);
    setAttr(this.svg, 'aria-label', typical
      ? 'Five-minute flue averages since burn start' + (compare ? ', compared with earlier burns' : '')
      : 'Flue temperature in ' + unit + ', shaded range ' + target.join(' to ') + ', dashed limit ' + high);
    const max = String(points.length - 1);

    if (this.cursor.max !== max) this.cursor.max = max;
    this.inspect();
  }

  inspect() {
    const chart = this.chart;

    if (!chart?.line) return;

    const { points, x, line, typical } = chart;
    const inspecting = this.inspectTime != null;
    let index = points.length - 1;

    while (inspecting && index > 0 && this.inspectTime < (points[index - 1].time + points[index].time) / 2) index--;
    const p = points[index];
    const value = String(index);

    if (this.cursor.value !== value) this.cursor.value = value;
    const visible = inspecting || typical;
    setAttr(line, 'visibility', visible ? 'visible' : 'hidden');

    if (visible) {
      const cx = x(p.time);
      setAttr(line, 'x1', cx);
      setAttr(line, 'x2', cx);
    }

    this.describe(index, inspecting);
  }
}

class StoveTrace extends StoveChart {
  minutes = 60;
  live = [];
  visible = true;
  dirty = false;
  dirtyPlot = false;

  constructor() {
    super(traceTemplate);

    for (const button of this.shadowRoot.querySelectorAll('button')) {
      button.onclick = () => {
        const minutes = Number(button.dataset.minutes);

        if (minutes === this.minutes) return;

        this.details.open = false;
        this.minutes = minutes;
        if (this.scope) {
          writePeriod(this.scope, minutes);
          const period = historyPeriod(minutes);
          const cached = this.history.get(period);

          if (!this.isLive && cached && !this.floor) writeStatisticsPreview(this.scope, period, cached);
        }
        this.inspectTime = null;
        this.refresh();
      };
    }

    this.viewport = new IntersectionObserver(entries => {
      const visible = entries.at(-1).isIntersecting;

      if (visible === this.visible) return;
      this.visible = visible;

      if (visible && this.dirty) {
        const plot = this.dirtyPlot;
        this.dirty = false;
        this.dirtyPlot = false;
        this.schedule(plot);
      }
    });
  }

  connectedCallback() {
    this.visible = true;
    super.connectedCallback();
    this.viewport.observe(this);
  }

  disconnectedCallback() {
    this.saveHistory();
    this.viewport.disconnect();
    this.dirty = false;
    this.dirtyPlot = false;
    super.disconnectedCallback();
  }

  schedule(plot = true) {
    if (!this.visible) {
      if (!this.active) return;
      this.dirty = true;

      if (plot) this.dirtyPlot = true;

      return;
    }

    super.schedule(plot);
  }

  resetData() {
    this.scope = this.traceKey();
    this.minutes = this.scope ? readPeriod(this.scope) : 60;
    this.preview = null;
    this.statsPreview = null;
    this.offset = 0;
    this.lag = NO_LAG;
    // Anything still in flight belongs to the old config.
    this.generation++;
    this.history = new Map();
    this.loading = new Set();
    this.errors = new Set();
    this.inspectTime = null;
    this.plotKey = null;
    this.plotRefs = null;
    this.live = [];
    this.pushes = [];
    this.floor = 0;
    this.statsFloor = 0;
    this.lastState = null;
  }

  // Home Assistant time. The browser clock can be minutes off.
  now() {
    return Date.now() - this.offset;
  }

  // Cached rows stay on screen across a drop or a tab switch and are refetched.
  resume = () => {
    if (document.hidden) {
      this.saveHistory();

      return;
    }
    if (!this.active) return;

    if (this.scope !== this.traceKey()) this.resetData();

    this.lag = NO_LAG;
    this.reload();
  };

  reload() {
    this.generation++;
    this.loading = new Set();
    this.errors = new Set();

    const raw = this.history.get(60);

    if (raw) raw.stale = true;
    this.refresh();
  }

  // Learn the clock offset from pushes, never from the first state on connect.
  watchClock(previous, hass) {
    const before = previous?.states[this.config.entity];
    const after = hass.states[this.config.entity];

    if (!before || !after || before === after || previous.connected === false || hass.connected === false) return false;

    this.lag = observeLag(this.lag, after, Date.now());
    const offset = clockOffset(this.lag);

    if (offset === null || Math.abs(offset - this.offset) < SKEW_IGNORED) return false;
    this.offset = offset;

    return true;
  }

  set hass(hass) {
    const previous = this.ha;
    this.ha = hass;

    if (!this.config || !this.isConnected) return;

    const changedUser = previous && previous.user?.id !== hass.user?.id;
    const disconnected = previous && previous.connected !== false && hass.connected === false;

    if (changedUser || disconnected) {
      // A transport can outlive the account or socket session it represented.
      pendingReads.delete(previous.connection ?? previous);
      this.generation++;
      if (changedUser && recentTrace?.key === this.scope) recentTrace = undefined;
    }

    const entity = this.config.entity;
    const accessChanged = Boolean(previous?.states[entity]) !== Boolean(hass.states[entity]);

    if ((!previous || changedUser || accessChanged) && this.scope !== this.traceKey()) {
      this.resetData();
      this.resume();

      return;
    }

    if (!previous || previous.connected !== hass.connected) {
      this.resume();

      return;
    }
    if (this.watchClock(previous, hass)) {
      this.invalidateHistory();
      this.reload();

      return;
    }
    this.stateChanged(previous);
  }

  get isLive() {
    return this.minutes === 60;
  }

  stateChanged(previous) {
    const state = this.ha.states[this.config.entity];

    const hourChanged = this.details.open && this.isLive && Object.values(this.config.hour ?? {})
      .some(id => previous?.states[id] !== this.ha.states[id]);

    if (state === this.lastState && !hourChanged) return;

    const wasWrong = unitProblem(this.lastState, this.config.unit);
    const wrong = unitProblem(state, this.config.unit);

    if (state && state !== this.lastState) this.push(state);
    this.lastState = state;
    if (wasWrong && !wrong) this.ensureHistory();
    // Clear every chart immediately on a unit change, even on the day and week tabs.
    this.schedule(this.isLive || Boolean(wrong || wasWrong));
  }

  push(state) {
    // Readings in the wrong unit would plot and total as if they were right.
    // The recorder cannot say which older ones were, so nothing before now stays.
    if (unitProblem(state, this.config.unit)) {
      this.invalidateHistory();
      this.floor = this.now();

      return;
    }

    if (unitProblem(this.lastState, this.config.unit)) {
      // A Recorder bucket spanning the change could mix two temperature scales.
      this.statsFloor = this.floor = this.now();
    }
    if (this.floor && this.now() - this.floor > RAW_WINDOW) this.floor = 0;

    const p = reading(state);
    const last = this.live.at(-1);

    if (!Number.isFinite(p.time) || (last && p.time < last.time)) return;

    if (last && p.time === last.time) this.live.pop();
    this.live.push(p);
    // Only actual pushes may override Recorder. Keep enough for the write lag
    // plus an in-flight request, independently of what the chart is showing.
    if (this.pushes.at(-1)?.time === p.time) this.pushes.pop();
    this.pushes.push(p);
    while (this.pushes.length > 1 && this.pushes[0].time < p.time - MAX_GAP) this.pushes.shift();

    const cutoff = this.now() - RAW_WINDOW;

    if (this.live[0].time < cutoff) this.live = this.live.filter(pt => pt.time >= cutoff);
  }

  refresh() {
    if (!this.active) return;

    if (!this.timer) {
      this.timer = setInterval(() => {
        if (document.hidden) return;

        this.ensureHistory();
        this.schedule();
      }, 15000);
    }

    const state = this.ha.states[this.config.entity];

    if (state) this.push(state);
    this.lastState = state;
    this.schedule();
    this.ensureHistory();
  }

  ensureHistory() {
    if (this.ha.connected === false || unitProblem(this.lastState, this.config.unit)) return;
    // The raw window drives every live header. Only consult older statistics
    // for a low flue when the beginning of this fire is outside that window.
    this.request(60);

    const bands = this.config.bands;
    const value = this.live.at(-1)?.value;

    if (bands && value >= bands[0].below && value < bands[1].below &&
        this.history.has(60) && !this.live.some(p => p.value !== null && (p.value < bands[0].below || p.value >= bands[1].below))) {
      this.request(1440);
    }

    if (!this.isLive) this.request(historyPeriod(this.minutes));
  }

  traceKey() {
    const id = this.ha?.user?.id;

    return id && this.ha.states[this.config.entity] ? JSON.stringify([id, this.config.entity, this.config.unit]) : null;
  }

  invalidateHistory() {
    this.generation++;
    this.history.clear();
    this.loading.clear();
    this.errors.clear();
    this.live = [];
    this.pushes = [];
    this.preview = null;
    this.statsPreview = null;
    if (this.scope) clearPreview(this.scope);
    pendingReads.delete(this.ha.connection ?? this.ha);
    if (recentTrace?.key === this.scope) recentTrace = undefined;
  }

  saveHistory() {
    const raw = this.history.get(60);

    if (!this.scope || !raw || raw.stale || this.floor || !this.live.length) return;
    // Advance coverage only through a received reading, never across a sleep.
    const time = Math.max(raw.time, Math.min(this.now(), this.live.at(-1).time));
    recentTrace = { key: this.scope, time, points: this.live.slice() };
    writePreview(this.scope, recentTrace);
  }

  async load(period, generation) {
    const entity = this.config.entity;
    const now = this.now();
    const connection = this.ha.connection ?? this.ha;
    const key = JSON.stringify([this.scope, entity, this.config.unit, period, this.offset, this.floor]);

    if (period === 60) {
      const snapshot = this.scope && !this.floor && recentTrace?.key === this.scope ? recentTrace : null;
      const plan = historyPlan(now, RAW_WINDOW, snapshot);

      if (!this.history.has(60) && this.scope && !this.floor) {
        // Only a fresh, full-resolution snapshot can supply historical metrics.
        if (plan.incremental && now - snapshot.time < MAX_GAP) {
          this.live = mergeReadings(snapshot.points, this.live, now - RAW_WINDOW);
          this.preview = null;
        } else {
          this.preview = readPreview(this.scope, now);
        }
      }

      const rows = await readOnce(connection, key + ':' + (plan.incremental ? snapshot.time : 'full'), now, () =>
        this.ha.callWS({
          type: 'history/history_during_period',
          start_time: new Date(plan.start).toISOString(),
          entity_ids: [entity],
          minimal_response: true,
          no_attributes: true,
          include_start_time_state: !plan.incremental,
        }));

      if (generation !== this.generation) return;

      this.live = combineHistory(now, RAW_WINDOW, snapshot, rows[entity] ?? [], this.pushes, this.floor);
      this.preview = null;
      this.history.set(period, { time: now });
      this.saveHistory();
      this.ensureHistory();

      return;
    }

    if (this.scope && !this.floor && !this.history.has(period) && period === historyPeriod(this.minutes)) {
      const saved = readStatisticsPreview(this.scope, period, now);
      this.statsPreview = saved && { ...saved, period };
    }

    const rows = await readOnce(connection, key, now, () =>
      this.statistics(now - period * MINUTE, period === 10080 ? 'hour' : '5minute'));

    if (generation !== this.generation) return;

    const validRows = this.statsFloor ? rows.filter(row => row.start >= this.statsFloor) : rows;
    this.history.set(period, { time: now, rows: validRows });
    if (this.scope && !this.floor && period === historyPeriod(this.minutes)) {
      writeStatisticsPreview(this.scope, period, { time: now, rows: validRows });
    }
  }

  updateHeader(now, summary, phase) {
    const value = currentReading(this.lastState, this.ha.connected !== false, now, this.config);
    const { band, number, problem, recent, age, unit } = value;
    const trend = this.$('.trend');
    const bandEl = this.$('.band');
    const name = (recent && phase) || band?.label || '';
    const heading = problem || (recent ? trendText(summary, unit) : 'Last change ' + duration(age) + ' ago');

    const color = name === 'Cooling down' ? 'var(--trace-cooling)'
      : recent && phase ? 'var(--trace-ink)' : band?.color || 'var(--secondary-text-color)';

    setStyle(this.$('.reading'), 'color', color);
    setText(this.$('.current'), number ?? '—');
    setText(this.$('.unit'), temperatureSuffix(unit) ?? '');
    setText(trend, heading);
    trend.classList.toggle('problem', Boolean(problem));
    setText(bandEl, name);
    setHidden(bandEl, !name);
    bandEl.classList.toggle('elevated', !problem && Number(this.lastState.state) >= this.config.high);

    return value;
  }

  liveChart(start, end, summary, value) {
    // Persisted points are downsampled and untrusted. Only draw them while waiting.
    const preview = Boolean(this.preview && this.loading.has(60) && !this.floor);
    const source = preview
      ? mergeReadings(this.preview.points.filter(p => p.time < (this.live[0]?.time ?? end)), this.live, end - RAW_WINDOW)
      : this.live;
    const cooling = traceCooling(source, this.config, MAX_GAP);
    const points = source.filter(p => p.time >= start && p.time <= end);
    const { rate, inRange, observed, peak } = summary;
    const { hour, target } = this.config;
    const unit = temperatureSuffix(this.config.unit);

    const metrics = [
      ['Rate over 2 min', value.recent && rate !== null ? signed(rate) + unit + '/min' : '—'],
      ['Target range', target.join('–') + unit],
      ['Peak', peak ? Math.round(peak.value) + unit + ' at ' + timeLabel(peak.time) : '—'],
      ['Time observed', duration(observed)],
      ['Last change', !value.problem ? preciseTime.format(Date.parse(this.lastState.last_changed)) : '—'],
    ];

    for (const [label, entity] of Object.entries(hour ?? {})) {
      const state = this.ha.states[entity];
      const n = state && reading(state).value;
      const valid = !value.problem && n != null && state.attributes?.source_value_valid !== false;

      if (label === 'High' && this.minutes === 60 && valid && peak && Math.round(peak.value) === Math.round(n)) continue;
      metrics.push([label + ' · last hour', valid ? Math.round(n) + unit : '—']);
    }

    return {
      points, start, end, live: value.recent, metrics,
      cooling: cooling.slice(cooling.length - points.length),
      note: 'Blue shows cooling on the trace. The two-minute reading above responds faster.',
      preview: Boolean(preview || (!this.history.has(60) && observed)),
      context: preview ? 'Saved chart' : observed ? duration(inRange) + ' in range' : 'Time in range unknown',
    };
  }

  longChart(end, value) {
    const period = historyPeriod(this.minutes);
    const data = this.history.get(period);
    const preview = !data && this.loading.has(period) && this.statsPreview?.period === period;
    const rows = preview ? this.statsPreview.rows : data?.rows ?? [];
    const weekly = this.minutes === 10080;
    const trace = aggregateTrace(rows, this.minutes, end, data && !weekly ? this.live : []);
    const { peak, points } = trace;
    const unit = temperatureSuffix(this.config.unit);
    const label = weekly ? 'Hourly' : '5 min';
    const last = points.at(-1);
    const live = !weekly && value.recent && last?.value != null && end - last.time <= MAX_GAP;

    return {
      ...trace, live, preview, context: preview ? 'Saved chart' : peak ? 'Peak ' + Math.round(peak.value) + unit : 'No peak recorded',
      // Only a load that finished and found nothing says so.
      headline: points.length || !data ? '' : 'No recorded statistics yet',
      metrics: [
        ['Period', PERIOD_LABELS[this.minutes]],
        ['Resolution', weekly ? '1 hour' : '5 min'],
        ['Peak interval', peak ? dateTime.format(peak.time) : '—'],
      ],
      note: label + ' statistics from Home Assistant' + (weekly ? '. The latest interval may still be recording.' : ', extended with the live probe reading.'),
    };
  }

  paint(draw) {
    if (!this.config || !this.ha) return;

    // Historical plots stay put while the independent current reading updates.
    const end = Math.max(this.now(), this.live.at(-1)?.time ?? 0);
    const start = end - (this.isLive ? this.minutes : 10) * MINUTE;
    const summary = summarize(this.live, start, end, this.config.target);
    const older = this.history.get(1440)?.rows ?? [];
    const heated = priorHeat(older, this.live[0]?.time ?? end, this.config.bands);
    const phases = fluePhases(this.live, this.config, MAX_GAP, heated);
    const current = this.updateHeader(end, summary, phases.at(-1));

    if (!draw) return;

    // A wrong unit makes every plotted number and total wrong, so show none.
    const chart = current.wrongUnit
      ? { points: [], metrics: [], headline: 'No chart while the sensor unit is wrong' }
      : this.isLive
        ? this.liveChart(start, end, summary, current)
        : this.longChart(end, current);

    const { points, maxima } = chart;

    if (!this.isLive && chart.gap === BUCKET) {
      chart.cooling = traceCooling(points, this.config, BUCKET);
    }

    for (const button of this.shadowRoot.querySelectorAll('button')) {
      setAttr(button, 'aria-pressed', Number(button.dataset.minutes) === this.minutes);
    }

    setHidden(this.$('.stats-key'), !points.length || !maxima?.length);
    setHidden(this.$('.max'), !maxima?.length);
    setText(this.$('.mean'), 'Hourly mean');
    this.showChart(chart, historyPeriod(this.minutes));
  }

  describe(index, inspecting) {
    const chart = this.chart;
    const p = chart.points[index];
    const value = p.value === null ? 'Offline' : Math.round(p.value) + temperatureSuffix(this.config.unit);

    const clockLabel = this.isLive ? preciseTime.format(p.time)
      : this.minutes <= 360 ? timeLabel(p.time) : dateTime.format(p.time);

    const peak = chart.maxima?.[index]?.value;
    let label = value + ' at ' + clockLabel;

    if (peak != null) label += ' · Peak ' + Math.round(peak) + '°';

    if (chart.scrubDot) {
      const show = inspecting && p.value !== null;
      setAttr(chart.scrubDot, 'visibility', show ? 'visible' : 'hidden');

      if (show) {
        chart.scrubDot.classList.toggle('cooling', Boolean(chart.cooling?.[index]));
        setAttr(chart.scrubDot, 'cx', chart.x(p.time));
        setAttr(chart.scrubDot, 'cy', chart.y(p.value));
      }
    }

    if (chart.peakDot) {
      const showPeak = inspecting && peak != null;
      setAttr(chart.peakDot, 'visibility', showPeak ? 'visible' : 'hidden');

      if (showPeak) {
        setAttr(chart.peakDot, 'cx', chart.x(p.time));
        setAttr(chart.peakDot, 'cy', chart.y(peak));
      }
    }

    const output = this.$('output');
    output.classList.toggle('inspecting', inspecting);
    setAttr(this.cursor, 'aria-valuetext', label);
    setText(output, inspecting ? label : chart.context);
  }
}

// Only this card reads five-minute statistics for the whole week. Keep that
// request off the live path, and fetch room history only while Details is open.
class StoveBurns extends StoveChart {
  sessions = [];
  visible = false;

  constructor() {
    super(burnTemplate);
    this.picker = this.$('select');
    this.cursor.setAttribute('aria-label', 'Compare flue temperatures since burn start');
    this.picker.onchange = () => {
      this.inspectTime = null;
      this.schedule();
    };

    this.viewport = new IntersectionObserver(entries => {
      this.visible = entries.at(-1).isIntersecting;
      this.refresh();
    });
  }

  connectedCallback() {
    super.connectedCallback();
    this.viewport.observe(this);
  }

  disconnectedCallback() {
    this.viewport.disconnect();
    this.visible = false;
    super.disconnectedCallback();
  }

  resume = () => {
    if (!this.active) return;

    this.generation++;
    this.history = new Map();
    this.loading = new Set();
    this.errors = new Set();
    this.refresh();
  };

  set hass(hass) {
    const previous = this.ha;
    this.ha = hass;

    if (!this.config || !this.isConnected) return;

    if (!previous || previous.connected !== hass.connected) this.resume();
  }

  resetData() {
    this.sessions = [];
    this.picker.replaceChildren();
  }

  refresh() {
    clearInterval(this.timer);

    if (!this.visible || !this.active) return;

    this.schedule();

    if (this.ha.connected === false) return;

    this.request(BURNS);
    this.timer = setInterval(() => {
      if (this.active) this.request(BURNS);
    }, 15000);
  }

  async load(period, generation) {
    const now = Date.now();
    const rows = await this.statistics(now - 7 * 24 * HOUR, '5minute');

    if (generation !== this.generation) return;

    this.history.set(period, { time: now });
    const selected = this.picker.value;
    const follow = !selected || this.picker.selectedIndex === 0;

    this.sessions = burnSessions(rows, this.config.burn_above);
    this.picker.replaceChildren();

    for (const session of this.sessions.slice().reverse()) {
      const start = session[0].start;
      const day = new Date(start).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

      this.picker.add(new Option(day + ' · ' + timeLabel(start), String(start)));
    }

    if (!follow && this.sessions.some(s => String(s[0].start) === selected)) this.picker.value = selected;
  }

  paint() {
    if (!this.active || !this.visible) return;

    const chart = this.burnChart();
    this.$('.choose').hidden = !chart.typical;
    this.$('.burn-key').hidden = !chart.typical;
    this.$('.baseline').hidden = !chart.typical?.some(p => p.value !== null);
    this.showChart(chart, BURNS);
  }

  burnChart() {
    const index = this.sessions.findIndex(s => String(s[0].start) === this.picker.value);
    const rows = this.sessions[index];

    if (!this.history.has(BURNS) || !rows) return {
      points: [], metrics: [], headline: 'No recorded burn starts in the past week',
      basis: 'A burn appears after two five-minute averages above ' + this.config.burn_above +
        this.config.unit + ' following a cooler reading.',
    };

    const { points, typical } = compareBurn(this.sessions, index);
    const firstTarget = rows.find(r => r.max >= this.config.target[0]);
    const start = rows[0].start;
    const end = rows.at(-1).end;
    const peaks = rows.map(r => r.max).filter(Number.isFinite);
    const unit = this.config.unit;

    const metrics = [
      ['Time recorded', duration(end - start)],
      ['Reached ' + this.config.target[0] + unit, firstTarget ? 'Within ' + duration(firstTarget.end - start) : '—'],
      ['Peak', peaks.length ? Math.round(Math.max(...peaks)) + unit : '—'],
    ];

    const note = 'Each burn starts with the first five-minute average above ' + this.config.burn_above + unit +
      '. Tap the line to compare the same five minutes in earlier burns. “Usual” is the median of at least three earlier burns from the past week.';

    return { points, start, end, typical, metrics, note };
  }

  showDetails() {
    super.showDetails();
    const { typical, start, end } = this.chart;
    const withRooms = typical && this.config.rooms?.length;
    this.$('table').hidden = !withRooms;

    if (withRooms) this.showRooms(start, end);
  }

  async showRooms(start, end) {
    const through = Math.min(start + 2 * HOUR, end);
    const key = this.generation + '/' + start + '/' + through;

    if (key === this.roomsKey) return;
    this.roomsKey = key;
    const body = this.$('tbody');
    const caption = this.$('caption');
    const headings = this.$('thead');
    headings.hidden = true;
    body.replaceChildren();
    caption.textContent = 'Loading room history…';

    try {
      const ids = this.config.rooms.map(r => r.entity).join(',');

      const rows = await this.ha.callApi('GET', 'history/period/' + new Date(start).toISOString() +
        '?end_time=' + new Date(through).toISOString() + '&minimal_response&no_attributes&filter_entity_id=' + encodeURIComponent(ids));

      if (key !== this.roomsKey) return;

      const byId = new Map(rows.map(series => [series[0]?.entity_id, series]));
      const change = n => n == null ? '—' : signed(n) + '°';
      const elapsed = through - start;
      headings.rows[0].cells[2].hidden = elapsed < HOUR;
      headings.rows[0].cells[3].hidden = elapsed < 2 * HOUR;

      for (const { entity, name } of this.config.rooms) {
        const samples = (byId.get(entity) ?? []).map(reading);
        const response = roomResponse(samples, start, through);

        if (response?.firstDegree == null && response?.hour == null && response?.twoHours == null) continue;

        const row = body.insertRow();
        const heading = document.createElement('th');
        heading.scope = 'row';
        heading.textContent = name;
        row.append(heading);
        row.insertCell().textContent = response.firstDegree == null ? '—' : duration(response.firstDegree);

        if (elapsed >= HOUR) row.insertCell().textContent = change(response.hour);

        if (elapsed >= 2 * HOUR) row.insertCell().textContent = change(response.twoHours);
      }

      headings.hidden = !body.rows.length;
      caption.textContent = body.rows.length ? 'Room changes from burn start · first ' + duration(elapsed)
        : elapsed < HOUR ? 'No 1° rise recorded yet. Hourly changes appear after 1 hr.' : 'No room changes available for this burn.';
    } catch {
      if (key === this.roomsKey) {
        this.roomsKey = null;
        caption.textContent = 'Room history unavailable';
      }
    }
  }

  describe(index) {
    const { start, x, y, points, typical, selectedDot, usualDot } = this.chart;
    const { selected, usual, count, elapsed, headline } = burnReading(this.chart, index, this.config.unit);
    const when = duration(elapsed) + ' into the burn';
    const interval = '5 min average at ' + timeLabel(start + elapsed);

    const basis = usual ? duration(elapsed) + ' in · Compared with ' + count + ' earlier burns'
      : 'A comparison needs 3 earlier burns this long.';

    setText(this.$('.history'), headline ?? when);
    setText(this.$('.basis'), basis);
    setText(this.$('.burn-key b'), selected);
    setText(this.$('.baseline b'), usual ?? '—');
    setText(this.$('output'), interval);
    const cx = x(points[index].time);
    setAttr(selectedDot, 'cx', cx);
    setAttr(selectedDot, 'cy', y(points[index].value));
    setAttr(usualDot, 'visibility', usual ? 'visible' : 'hidden');

    if (usual) {
      setAttr(usualDot, 'cx', cx);
      setAttr(usualDot, 'cy', y(typical[index].value));
    }

    setAttr(this.cursor, 'aria-valuetext', [headline, basis, 'This burn ' + selected,
      usual && 'Usual ' + usual, interval].filter(Boolean).join('. '));
  }
}

if (!customElements.get('stove-trace')) customElements.define('stove-trace', StoveTrace);

if (!customElements.get('stove-burns')) customElements.define('stove-burns', StoveBurns);
