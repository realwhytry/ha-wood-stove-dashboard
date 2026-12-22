// Reads config.json and turns it into plain numbers for one unit, so the other
// modules never see the { "F": 550, "C": 290 } pair form.
import fs from 'node:fs';

const LETTER = { '°F': 'F', '°C': 'C' };

// Every key that holds a temperature (or text that quotes one). [] means "each item".
const PROBE_KEYS = [
  'flue.target', 'flue.bands[].below', 'hotBurn.from', 'hotBurn.burnAbove', 'hotBurn.reloadAbove',
  'hotBurn.middayAbove', 'alerts.overFire.clearBelow', 'alerts.probeLost.above',
];
const ROOM_KEYS = ['roomBands[].below'];
const OTHER_KEYS = ['flue.scaleMax', 'flue.chartMax', 'footnote'];
const TEMPERATURE_KEYS = [...PROBE_KEYS, ...ROOM_KEYS, ...OTHER_KEYS];

// The probe reads up to 600 °C (1112 °F). A room is never above 45 °C (113 °F).
const PROBE_MAX = { F: 1112, C: 600 };
const ROOM_SPLIT = 45;

export const readConfig = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

const isPair = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Calls fn(value, path) for every present value under a key path and stores the result.
const rewrite = (node, key, fn, path = '') => {
  const [head, ...rest] = Array.isArray(key) ? key : key.split('.');
  const list = head.endsWith('[]');
  const name = list ? head.slice(0, -2) : head;
  if (node === null || typeof node !== 'object' || node[name] === undefined || (list && !Array.isArray(node[name]))) return;

  const here = path ? `${path}.${name}` : name;
  const slots = list ? node[name].map((_, i) => [node[name], i, `${here}[${i}]`]) : [[node, name, here]];
  for (const [holder, slot, where] of slots) {
    if (rest.length) rewrite(holder[slot], rest, fn, where);
    else holder[slot] = fn(holder[slot], where);
  }
};

const pick = (value, letter, unit, path) => {
  if (!isPair(value)) return value;

  const stray = Object.keys(value).filter((k) => k !== 'F' && k !== 'C');
  if (stray.length) throw new TypeError(`${path} in config.json has "${stray[0]}". A temperature is a number or a pair like { "F": 550, "C": 290 }.`);
  if (value[letter] === undefined) {
    throw new TypeError(`${path} in config.json has no "${letter}" value for unit "${unit}". Add "${letter}" to it, or change "unit" to the one you filled in.`);
  }
  return value[letter];
};

const numbers = (value) => (Array.isArray(value) ? value : [value]).filter(Number.isFinite);

const collect = (config, keys) => {
  const found = [];
  for (const key of keys) rewrite(config, key, (value, path) => { found.push(...numbers(value).map((n) => [path, n])); return value; });
  return found;
};

const alsoPairs = 'or write each temperature as a pair like { "F": 900, "C": 480 }';

// Catches numbers typed in the other unit. Rounded plain-number configs keep working.
const checkUnit = (config, letter, unit) => {
  const other = unit === '°C' ? '°F' : '°C';
  const rooms = collect(config, ROOM_KEYS);

  if (letter === 'C') {
    const tooHigh = collect(config, PROBE_KEYS).find(([, n]) => n > PROBE_MAX.C);
    if (tooHigh) {
      throw new RangeError(`${tooHigh[0]} is ${tooHigh[1]} in config.json, but "unit" is "°C" and the probe tops out at ${PROBE_MAX.C} °C. If these numbers are °F, set "unit" to "°F"; ${alsoPairs}.`);
    }
    const hot = rooms.find(([, n]) => n > ROOM_SPLIT);
    if (hot) throw new RangeError(`${hot[0]} is ${hot[1]} in config.json, which is too warm for a room in °C. If these numbers are °F, set "unit" to "°F"; ${alsoPairs}.`);
    return;
  }

  const edges = collect(config, ['flue.bands[].below']);
  const top = edges.reduce((a, b) => (b[1] > a[1] ? b : a), ['', -Infinity]);
  if (edges.length && top[1] <= PROBE_MAX.C) {
    throw new RangeError(`The highest flue.bands[].below in config.json is ${top[1]}, but "unit" is "°F" and the probe reads up to ${PROBE_MAX.F} °F. These look like ${other}. Set "unit" to "${other}"; ${alsoPairs}.`);
  }
  const cool = rooms.length && rooms.every(([, n]) => n < ROOM_SPLIT);
  if (cool) throw new RangeError(`roomBands[].below in config.json tops out at ${Math.max(...rooms.map(([, n]) => n))}, which is too cold for °F. These look like ${other}. Set "unit" to "${other}"; ${alsoPairs}.`);
};

export const resolveConfig = (raw, unit = raw.unit) => {
  const letter = LETTER[unit];
  if (!letter) throw new TypeError(`"unit" in config.json must be "°F" or "°C", got ${JSON.stringify(unit)}.`);

  const config = structuredClone(raw);
  for (const key of TEMPERATURE_KEYS) rewrite(config, key, (value, path) => pick(value, letter, unit, path));
  checkUnit(config, letter, unit);
  return { ...config, unit };
};

// True when every temperature has both an F and a C value, so a Celsius copy can be built.
export const hasBothUnits = (raw) => {
  const config = structuredClone(raw);
  let all = true;
  for (const key of TEMPERATURE_KEYS) {
    rewrite(config, key, (value) => { if (value !== null && !(isPair(value) && value.F !== undefined && value.C !== undefined)) all = false; return value; });
  }
  return all;
};
