// Small builders for Jinja templates evaluated by Home Assistant.

// Picks band[key] for an entity's numeric reading, with a fallback when offline.
export const byBand = (entity, bands, key, offline) => {
  let out = `{% set t = states('${entity}') | float(-999) %}{% if t == -999 %}${offline}`;

  for (const b of bands) {
    out += b.below === null || b.below === Infinity
      ? `{% else %}${b[key]}`
      : `{% elif t < ${b.below} %}${b[key]}`;
  }

  return `${out}{% endif %}`;
};

// Whole-degree reading, or an em-dash when the sensor is offline.
export const degrees = (entity, unit = '°') =>
  `{% set t = states('${entity}') | float(-999) %}{{ (t | round(0) | int) ~ '${unit}' if t != -999 else '—' }}`;
