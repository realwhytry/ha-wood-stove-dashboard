// Builds the complete Home Assistant Sections view for the wood stove from config.json.
import { background } from './backdrop.mjs';
import { full, label, note, onPhone, onWide, pane } from './glass.mjs';
import { byBand, degrees } from './jinja.mjs';
import { ladder } from './ladder.mjs';
import { readout } from './readout.mjs';
import { buildStoveCards } from './stove-cards.mjs';
import { CHART, INK } from './tokens.mjs';

const GRID = { borderColor: CHART.grid, strokeDashArray: 0, xaxis: { lines: { show: false } } };
const QUIET = { borderColor: 'transparent', style: { background: 'transparent', color: INK.secondary } };

const humidity = (entity) => `{% set h = states('${entity}') | float(-1) %}{{ (h | round(0) | int) ~ '%' if h >= 0 else '—' }}`;

export const buildView = (config) => {
  const { entities, flue, footnote, roomBands = [], rooms = [], thermostatHumidity = null, unit, view } = config;
  const bands = flue.bands;
  const burn = bands.slice(1, 5).map((band, i) => ({ ...band, from: bands[i].below }));
  const tooHot = bands[5];
  const { stovePane, hotBurnPane } = buildStoveCards(config);

  const flueYAxis = [{ min: 0, max: flue.chartMax, decimals: 0, apex_config: { forceNiceScale: true, tickAmount: 5 } }];

  const targetBand = {
    y: flue.target[0],
    y2: flue.target[1],
    fillColor: CHART.sweetSpot,
    opacity: 0.1,
    borderColor: 'transparent',
    label: { text: 'Sweet spot', position: 'left', textAnchor: 'start', offsetX: 8, offsetY: 18, ...QUIET },
  };

  const tooHotLine = {
    y: burn.at(-1).below,
    borderColor: tooHot.color,
    strokeDashArray: 4,
    label: { text: `Too hot · ${burn.at(-1).below}${unit}`, position: 'left', textAnchor: 'start', offsetX: 8, offsetY: -6, ...QUIET },
  };

  const zone = (band, opacity) => ({
    y: band.from,
    y2: band.below,
    fillColor: band.color,
    opacity,
    borderColor: 'transparent',
    label: { text: band.label.split(',')[0], position: 'left', textAnchor: 'start', offsetX: 8, offsetY: 18, ...QUIET },
  });

  const lastHour = pane({
    type: 'custom:apexcharts-card',
    graph_span: '1h',
    update_interval: '30s',
    experimental: { color_threshold: true },
    header: { show: false },
    apex_config: {
      chart: { height: 240 },
      legend: { show: false },
      grid: GRID,
      xaxis: { labels: { format: 'h:mm' }, axisBorder: { show: false }, axisTicks: { show: false } },
      tooltip: { x: { format: 'h:mm a' } },
      annotations: { yaxis: [zone(burn[1], 0.05), targetBand, zone(burn[3], 0.06), tooHotLine] },
    },
    yaxis: flueYAxis,
    series: [
      {
        entity: entities.flue,
        name: 'Flue',
        type: 'line',
        curve: 'smooth',
        stroke_width: 3,
        extend_to: 'now',
        float_precision: 0,
        show: { extremas: true },
        color_threshold: [...burn, { ...tooHot, from: burn.at(-1).below }].map((b) => ({ value: b.from, color: b.color })),
      },
    ],
    grid_options: full,
  }, 'padding-top: 8px;');

  const lastDay = pane({
    type: 'custom:apexcharts-card',
    graph_span: '24h',
    cache: false,
    header: { show: false },
    apex_config: {
      chart: { height: 260 },
      legend: { show: false },
      grid: GRID,
      xaxis: { tickAmount: 6, axisBorder: { show: false }, axisTicks: { show: false }, labels: { format: 'h tt', hideOverlappingLabels: true } },
      annotations: { yaxis: [targetBand, tooHotLine] },
    },
    yaxis: flueYAxis,
    series: [
      {
        entity: entities.flue,
        name: 'Flue',
        type: 'area',
        curve: 'smooth',
        stroke_width: 2,
        color: CHART.sweetSpot,
        opacity: 0.18,
        group_by: { func: 'avg', duration: '5min' },
      },
    ],
    grid_options: full,
  }, 'padding-top: 8px;');

  const lastWeek = pane({
    type: 'custom:apexcharts-card',
    graph_span: '7d',
    cache: false,
    header: { show: false },
    apex_config: {
      chart: { height: 240 },
      legend: { show: true, position: 'bottom', labels: { colors: INK.secondary } },
      grid: GRID,
      xaxis: { axisBorder: { show: false }, axisTicks: { show: false }, labels: { format: 'MMM d', hideOverlappingLabels: true } },
      tooltip: { x: { format: 'ddd, MMM d · h:mm a' } },
      annotations: { yaxis: [targetBand, tooHotLine] },
    },
    yaxis: flueYAxis,
    series: [
      {
        entity: entities.flue,
        name: 'Hourly max',
        type: 'line',
        curve: 'smooth',
        stroke_width: 2.5,
        color: CHART.sweetSpot,
        float_precision: 0,
        show: { legend_value: false },
        statistics: { type: 'max', period: 'hour', align: 'middle' },
      },
      {
        entity: entities.flue,
        name: 'Hourly mean',
        type: 'line',
        curve: 'smooth',
        stroke_width: 1.5,
        color: CHART.secondarySeries,
        float_precision: 0,
        show: { legend_value: false },
        statistics: { type: 'mean', period: 'hour', align: 'middle' },
      },
    ],
    grid_options: full,
  }, 'padding-top: 8px;');

  const ladderRows = [
    { range: `Under ${burn[0].from}°`, ...bands[0] },
    ...burn.map((band) => ({ range: `${band.from} to ${band.below}°`, ...band })),
    { range: `Over ${burn.at(-1).below}°`, ...tooHot },
  ];

  const currentRow = (() => {
    let out = `{% set t = states('${entities.flue}') | float(-999) %}{% if t == -999 %}0`;
    ladderRows.forEach((row, i) => {
      out += i === ladderRows.length - 1 ? `{% else %}${i + 1}` : `{% elif t < ${row.below} %}${i + 1}`;
    });
    return `${out}{% endif %}`;
  })();

  const bandLadder = ladder(
    {
      heading: `Aim for ${flue.target[0]} to ${flue.target[1]}${unit}`,
      rows: ladderRows.map((row) => ({ lead: row.range, text: row.label, color: row.color })),
      current: currentRow,
    },
    { grid_options: full },
  );

  const wifiValue = `{% set w = states('${entities.wifi}') | float(-999) %}{{ (w | round(0) | int) ~ ' dBm' if w != -999 else '—' }}`;

  // Handles numeric duration units (s/min/h/d), ESPHome timestamp mode, and offline state.
  const uptimeValue =
    `{% set raw = states('${entities.uptime}') %}` +
    `{% if raw | is_number %}` +
    `{% set v = raw | float %}` +
    `{% set u = state_attr('${entities.uptime}', 'unit_of_measurement') %}` +
    `{% set m = (v / 60 if u == 's' else (v * 60 if u == 'h' else (v * 1440 if u == 'd' else v))) | int %}` +
    `{{ m // 1440 }}d {{ m % 1440 // 60 }}h {{ m % 60 }}m` +
    `{% else %}` +
    `{% set dt = raw | as_datetime %}` +
    `{% if dt is not none %}` +
    `{% set m = [((as_timestamp(now()) - as_timestamp(dt)) / 60) | int, 0] | max %}` +
    `{{ m // 1440 }}d {{ m % 1440 // 60 }}h {{ m % 60 }}m` +
    `{% else %}—{% endif %}{% endif %}`;

  const probe = readout(
    [
      { value: wifiValue, name: 'Wi-Fi signal' },
      { value: uptimeValue, name: 'Running without a restart' },
    ],
    { grid_options: full },
  );

  const hourLabel = label('Last hour');
  const dayLabel = label('Last 24 hours');
  const weekLabel = label('Last 7 days');

  const leftCards = [
    stovePane({ grid_options: full }),
    onPhone(hourLabel),
    onPhone(lastHour),
    onPhone(dayLabel),
    onPhone(lastDay),
    hotBurnPane({ grid_options: full }),
    onPhone(weekLabel),
    onPhone(lastWeek),
    label('What the numbers mean'),
    bandLadder,
  ];

  // Optional "Where the heat went" room-temperature ladder when rooms are configured in config.json.
  if (rooms.length > 0) {
    const heatRows = rooms.map((r) => ({
      lead: degrees(r.entity),
      text: r.humidity ? `${r.name} · ${humidity(r.humidity)} humidity` : r.name,
      color: byBand(r.entity, roomBands, 'color', INK.tertiary),
    }));
    if (thermostatHumidity) {
      heatRows.push({
        lead: humidity(thermostatHumidity),
        text: 'Humidity, at the thermostat',
        color: INK.secondary,
      });
    }
    leftCards.push(label('Where the heat went'), ladder({ rows: heatRows, leadAt: 'right' }, { grid_options: full }));
  }

  leftCards.push(label('The probe'), probe);

  if (footnote) leftCards.push(note(footnote));

  return {
    title: view.title,
    path: view.path,
    icon: view.icon,
    type: 'sections',
    max_columns: 3,
    background,
    sections: [
      { cards: leftCards },
      {
        column_span: 2,
        cards: [onWide(hourLabel), onWide(lastHour), onWide(dayLabel), onWide(lastDay), onWide(weekLabel), onWide(lastWeek)],
      },
    ],
  };
};
