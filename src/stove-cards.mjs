// Pass the existing glass surface to the web components directly. They
// can paint their readings as soon as Home Assistant supplies state.
import { full, pane } from './glass.mjs';
import { CHART, GLASS, INK } from './tokens.mjs';

const panel = (config, style = '') => ({
  ...config,
  grid_options: full,
  surface: pane({}, `--trace-rule: ${INK.hairline}; ${style}`).card_mod.style,
});

const limits = bands => bands.map(({ below, label, color }) => ({
  below: Number.isFinite(below) ? below : null, color, label: label ?? null,
}));

export function stoveCharts({ entity, hour, flue, burnAbove, unit, rooms }) {
  const chart = { entity, unit, target: flue.target, high: flue.bands[4].below };

  const style = `--trace-ink: ${CHART.sweetSpot}; --trace-high: ${flue.bands[5].color};` +
    ` --trace-tint: ${GLASS.activeFill}; --trace-edge: ${GLASS.edge}; --trace-ground: ${GLASS.solid};`;

  return {
    trace: panel({
      type: 'custom:stove-trace', ...chart, hour, offline: flue.offlineLabel, bands: limits(flue.bands),
    }, style),
    burns: panel({
      type: 'custom:stove-burns', ...chart, burn_above: burnAbove,
      rooms: rooms.map(({ name, entity }) => ({ name, entity })),
    }, style),
  };
}

export const roomTemperatures = (rooms, bands, unit, thermostatHumidity) => panel({
  type: 'custom:stove-rooms', rooms, bands: limits(bands), unit, thermostatHumidity,
});

export const dailyProgress = (entity, days, { from, minutes, burnAbove, barScaleMax, showDays }, unit) =>
  panel({ type: 'custom:stove-hot-burn', entity, days, from, minutes, burnAbove, barScaleMax, showDays, unit },
    `--progress: ${CHART.hotProgress};`);
