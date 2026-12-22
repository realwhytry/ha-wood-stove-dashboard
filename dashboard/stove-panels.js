// Push-only room readings and daily progress. No Recorder queries or device commands.
import { burnDaysEmpty, dailyMinutes, temperatureSuffix } from './stove-data.js?v=14';

const base = document.createElement('template');

base.innerHTML = `
<style>
  :host { display:block; min-width:0; overflow-anchor:none; }
  ha-card { display:block; padding:24px; font-variant-numeric:tabular-nums; color:var(--primary-text-color); }
  h2 { margin:0; font-size:11px; font-weight:600; letter-spacing:.1em; line-height:1.4; text-transform:uppercase; color:var(--secondary-text-color); }
  table { border-collapse:collapse; width:100%; margin-top:8px; }
  th, td { line-height:1.2; padding:8px 0; font-weight:400; }
  tr + tr, details { border-top:1px solid var(--trace-rule); }
  th { text-align:left; font-size:15px; overflow-wrap:anywhere; }
  td { text-align:right; font-size:21px; letter-spacing:-.02em; white-space:nowrap; }
  details { margin:8px 0 -12px; }
  details[open] { margin-bottom:0; }
  details th, details td { font-size:14px; }
  summary { display:flex; align-items:center; justify-content:space-between; min-height:44px; font-size:14px; color:var(--secondary-text-color); list-style:none; cursor:pointer; }
  summary::-webkit-details-marker { display:none; }
  summary::after { content:""; width:7px; height:7px; margin-right:4px; border:solid currentColor; border-width:0 1.5px 1.5px 0; transform:rotate(45deg); }
  details[open] summary::after { transform:rotate(225deg); }
  summary:hover { color:var(--primary-text-color); }
  summary:active { opacity:.75; }
  summary:focus-visible { outline:2px solid currentColor; outline-offset:-2px; border-radius:4px; }
  [hidden] { display:none; }
  .total { font-size:26px; font-weight:300; letter-spacing:-.02em; line-height:1.25; margin-top:8px; }
  .track { display:block; position:relative; width:100%; height:4px; overflow:hidden; border-radius:2px; background:var(--trace-rule); }
  .track > span { display:block; height:100%; background:var(--progress); }
  .today { margin:12px 0 16px; }
  .days td:nth-child(2) { width:100%; padding:8px 16px; }
  .days th { white-space:nowrap; }
  .days .track { height:8px; }
  .days .track::after { content:""; width:1px; height:100%; position:absolute; left:var(--target); top:0; background:var(--secondary-text-color); }
  .days .short { opacity:.45; }
  .empty { font-size:14px; color:var(--secondary-text-color); }
  @media (min-width:1200px) {
    .full-house { display:flex; flex-direction:column; min-height:420px; box-sizing:border-box; }
    .full-house .body { display:flex; flex:1; }
    .full-house td { font-size:23px; }
    .full-house details td { font-size:14px; }
  }
  @media (forced-colors: active) {
    .track, .days .track { height:10px; box-sizing:border-box; border:1px solid CanvasText; background:Canvas; }
    .track > span { background:Highlight; }
    .days .short { opacity:1; background:GrayText; }
    .days .track::after { background:CanvasText; }
  }
  ha-card.compact { padding:20px 16px; }
  ha-card.compact details:not([open]) { margin-bottom:-12px; }
  @media (max-height:700px) and (max-width:480px) {
    th, td { padding:4px 0; }
    td { font-size:19px; }
    ha-card, ha-card.compact { padding:16px 12px; }
  }
</style>
<style class="surface"></style>
<ha-card><h2></h2><div class="body"></div><details><summary></summary><div class="extra"></div></details></ha-card>`;

const numeric = state => {
  const value = Number(state?.state);

  return String(state?.state ?? '').trim() && Number.isFinite(value) ? value : null;
};

function append(parent, tag, text) {
  const el = document.createElement(tag);

  if (text != null) el.textContent = text;
  parent.append(el);

  return el;
}

function setText(el, value) {
  const text = value == null ? '' : String(value);

  if (el.firstChild?.nodeType === 3 && el.childNodes.length === 1) {
    if (el.firstChild.data !== text) el.firstChild.data = text;

    return;
  }

  if (el.textContent !== text) el.textContent = text;
}

class Panel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' }).append(base.content.cloneNode(true));
    this.$ = name => this.shadowRoot.querySelector(name);
    this.$('details').ontoggle = () => this.paint();
    this.observer = new ResizeObserver(() => this.syncSize());
  }

  syncSize() {
    const width = this.getBoundingClientRect().width;

    if (!width) return;
    this.$('ha-card').classList.toggle('compact', width <= 540);
  }

  connectedCallback() {
    this.syncSize();
    this.observer.observe(this);
  }

  disconnectedCallback() {
    this.observer.disconnect();
  }

  setConfig(config) {
    this.config = config;
    this.$('.surface').textContent = config.surface;
    this.$('.body').replaceChildren();
    this.$('.extra').replaceChildren();
    this.build();
    this.paint();
  }

  set hass(next) {
    const previous = this.ha;
    this.ha = next;

    if (!this.entities || (previous?.connected === next.connected && previous &&
      this.entities.every(id => previous.states[id] === next.states[id]))) return;

    this.paint();
  }

  state(id) {
    return this.ha?.connected === false ? undefined : this.ha?.states[id];
  }
}

class Rooms extends Panel {
  build() {
    const { rooms, unit, thermostatHumidity } = this.config;
    const humidities = rooms.filter(r => r.humidity).map(r => ({ name: r.name, entity: r.humidity }));

    if (thermostatHumidity && !humidities.some(row => row.entity === thermostatHumidity)) {
      humidities.push({ name: 'Thermostat', entity: thermostatHumidity });
    }

    this.$('h2').textContent = 'Room temperatures';
    this.$('ha-card').classList.toggle('full-house', rooms.length >= 5);
    this.$('summary').textContent = 'Humidity';
    this.$('details').hidden = !humidities.length;
    this.cells = [];

    for (const [rows, parent, suffix] of [[rooms, '.body', '°'], [humidities, '.extra', '%']]) {
      const table = append(this.$(parent), 'table');
      table.setAttribute('aria-label', suffix === '%' ? 'Humidity' : 'Room temperatures in ' + unit);

      for (const { name, entity } of rows) {
        const row = table.insertRow();
        append(row, 'th', name).scope = 'row';
        this.cells.push({ entity, suffix, cell: row.insertCell() });
      }
    }

    this.entities = this.cells.map(c => c.entity);
  }

  paint() {
    if (!this.cells) return;

    for (const { entity, suffix, cell } of this.cells) {
      const value = numeric(this.state(entity));
      const degrees = suffix === '°';
      const band = degrees && value !== null && this.config.bands.find(b => b.below == null || value < b.below);
      const text = value == null ? '—' : value.toFixed(degrees ? 1 : 0) + suffix;

      setText(cell, text);
      const color = band?.color ?? '';

      if (cell.style.color !== color) cell.style.color = color;
    }
  }
}

function bar(parent, percent, short) {
  const track = append(parent, 'span');
  track.className = 'track';
  const fill = append(track, 'span');
  fill.style.width = Math.max(0, Math.min(100, percent)) + '%';

  if (short) fill.className = 'short';

  return fill;
}

class HotBurn extends Panel {
  build() {
    const { entity, days, from, unit } = this.config;
    this.entities = [entity, days];
    this.$('h2').textContent = 'Hot burn today · ' + from + temperatureSuffix(unit) + ' and above';
    this.$('summary').textContent = 'Recent burn days';
    this.total = append(this.$('.body'), 'div');
    this.total.className = 'total';
    const track = append(this.$('.body'), 'div');
    track.className = 'today';
    this.extraKey = null;
    this.extraNode = null;
    this.fill = bar(track, 0);
  }

  paint() {
    if (!this.total) return;

    const { entity, days, minutes, showDays, barScaleMax, from, unit } = this.config;
    const hours = numeric(this.state(entity));
    const elapsed = hours === null ? null : Math.floor(hours * 60);
    const complete = elapsed !== null && elapsed >= minutes;
    setText(this.total, dailyMinutes(hours, minutes));
    const width = (complete ? 100 : Math.max(0, hours * 60 / minutes * 100)) + '%';

    if (this.fill.style.width !== width) this.fill.style.width = width;

    if (!this.$('details').open) return;

    const extra = this.$('.extra');
    const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: this.ha?.config?.time_zone });
    const today = formatter.format(Date.now());
    const rawDays = this.state(days)?.state;

    const records = (rawDays ?? '').split(',')
      .filter(v => /^\d{4}-\d{2}-\d{2}:\d+$/.test(v)).sort().reverse().slice(0, showDays);

    const key = [today, elapsed ?? '', rawDays ?? ''].join('\0');

    if (key === this.extraKey) return;
    this.extraKey = key;

    let next;

    if (!records.length) {
      next = document.createElement('div');
      next.className = 'empty';
      next.textContent = burnDaysEmpty(rawDays) ? 'No burn days recorded yet.' : 'Burn history unavailable';
    } else {
      const entries = records.map(record => {
        const [date, saved] = record.split(':');

        return { date, amount: date === today ? Math.max(Number(saved), elapsed ?? 0) : Number(saved) };
      });

      const scale = Math.max(barScaleMax, minutes, ...entries.map(day => day.amount));
      next = document.createElement('table');
      next.className = 'days';
      next.style.setProperty('--target', minutes / scale * 100 + '%');
      append(next, 'caption', 'Time at or above ' + from + temperatureSuffix(unit) + ' · ' + minutes + ' min target').className = 'empty';

      for (const { date, amount } of entries) {
        const row = next.insertRow();
        const stamp = new Date(date + 'T12:00:00');

        append(row, 'th', date === today ? 'Today' : stamp.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })).scope = 'row';
        bar(row.insertCell(), amount / scale * 100, amount < minutes);
        row.insertCell().textContent = amount + ' min';
      }
    }

    extra.append(next);
    this.extraNode?.remove();
    this.extraNode = next;
  }
}

if (!customElements.get('stove-rooms')) customElements.define('stove-rooms', Rooms);

if (!customElements.get('stove-hot-burn')) customElements.define('stove-hot-burn', HotBurn);
