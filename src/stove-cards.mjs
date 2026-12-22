// Pass the existing glass surface to the web components directly. They
// can paint their readings as soon as Home Assistant supplies state.
import { full, pane } from './glass.mjs';
import { CHART, GLASS, INK } from './tokens.mjs';

const panel = (config, style = '') => ({
  ...config,
  grid_options: full,
  surface: pane({}, `--trace-rule: ${INK.hairline}; ${style}`).card_mod.style,
});

const limits = bands => bands.map(({ below, label, color, action }) => ({
  below: Number.isFinite(below) ? below : null, color, label: label ?? null, ...(action && { action }),
}));

export function stoveTrace({ entity, hour, flue, unit, sessionStart, highClear }) {
  const chart = { entity, unit, target: flue.target, high: flue.bands[4].below, highClear };

  const style = `--trace-cooling: ${flue.bands[1].color}; --trace-ink: ${CHART.sweetSpot}; --trace-high: ${flue.bands[5].color};` +
    ` --trace-tint: ${GLASS.activeFill}; --trace-edge: ${GLASS.edge}; --trace-ground: ${GLASS.solid};`;

  return panel({
    type: 'custom:stove-trace', ...chart, hour, sessionStart, offline: flue.offlineLabel, bands: limits(flue.bands),
  }, style);
}

export const roomTemperatures = (rooms, bands, unit, thermostatHumidity) => panel({
  type: 'custom:stove-rooms', rooms, bands: limits(bands), unit, thermostatHumidity,
});

export const dailyProgress = (entity, days, { from, minutes, barScaleMax, showDays }, unit) =>
  panel({ type: 'custom:stove-hot-burn', entity, days, from, minutes, barScaleMax, showDays, unit },
    `--progress: ${CHART.hotProgress};`);
