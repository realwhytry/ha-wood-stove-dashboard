// Builds the complete Home Assistant Sections view for the wood stove from config.json.
import { temperatureSuffix } from '../dashboard/stove-data.js';
import { background } from './backdrop.mjs';
import { full, label, note } from './glass.mjs';
import { dailyProgress, roomTemperatures, stoveTrace } from './stove-cards.mjs';
import { ladder } from './ladder.mjs';
import { readout } from './readout.mjs';

// "Too hot" plus its advice reads as one phrase in the reference ladder.
const rowText = ({ label, action }) => (action ? `${label}, ${action[0].toLowerCase()}${action.slice(1)}` : label);

export const buildView = (config) => {
  const { entities, flue, footnote, roomBands = [], rooms = [], thermostatHumidity = null, unit, view } = config;
  const bands = flue.bands;
  const burn = bands.slice(1, 5).map((band, i) => ({ ...band, from: bands[i].below }));
  const tooHot = bands[5];
  const hot = dailyProgress(entities.hotBurnToday, entities.burnDays, config.hotBurn, unit);
  const trace = stoveTrace({
    entity: entities.flue, unit, flue, sessionStart: config.hotBurn.burnAbove, highClear: config.alerts.overFire.clearBelow,
    hour: { High: entities.flueHighLastHour, Average: entities.flueAverageLastHour, Low: entities.flueLowLastHour },
  });

  const deg = temperatureSuffix(unit);
  const ladderRows = [
    { range: `Under ${burn[0].from}${deg}`, ...bands[0] },
    ...burn.map((band) => ({ range: `${band.from} to ${band.below}${deg}`, ...band })),
    { range: `${burn.at(-1).below}${deg} and up`, ...tooHot },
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
      heading: `Aim for ${flue.target[0]} to ${flue.target[1]}${deg}`,
      rows: ladderRows.map((row) => ({ lead: row.range, text: rowText(row), color: row.color })),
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

  const heat = rooms.length ? roomTemperatures(rooms, roomBands, unit, thermostatHumidity) : null;
  const sections = [{ column_span: 2, cards: [trace] }];
  const reference = [label('What the numbers mean'), bandLadder];

  if (heat) sections.push({ cards: [heat] });
  sections.push({ column_span: heat ? 2 : 1, cards: [hot, ...reference] });
  sections.push({ cards: [label('The probe'), probe] });
  if (footnote) sections.push({ column_span: 3, cards: [note(footnote)] });

  return {
    title: view.title,
    path: view.path,
    icon: view.icon,
    type: 'sections',
    max_columns: 3,
    background,
    sections,
  };
};
