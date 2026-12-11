// Hero flue-temperature gauge card (with last-hour stats) and Hot Burn tracker card.
import { DISPLAY_TEXT, pane } from './glass.mjs';
import { byBand, degrees } from './jinja.mjs';
import { CHART, INK } from './tokens.mjs';

const SURFACELESS = 'ha-card { background: none; border: none; box-shadow: none; }';

export const buildStoveCards = (config) => {
  const { entities, flue, hotBurn, unit } = config;
  const bands = flue.bands;
  const tooHotAt = bands[4].below;

  const flueColor = byBand(entities.flue, bands, 'color', INK.tertiary);
  const flueStatus = byBand(entities.flue, bands, 'label', flue.offlineLabel);

  const share = (v) => `${((v / flue.scaleMax) * 100).toFixed(1)}%`;

  const marker = `{{ [[states('${entities.flue}') | float(0), 0] | max, ${flue.scaleMax}] | min / ${flue.scaleMax} }}`;
  const markerOpacity = `{{ 0 if (states('${entities.flue}') | float(-999)) == -999 else 1 }}`;

  // Whole-degree last-hour statistic, dashed when the probe is offline so keep_last_sample never
  // displays stale pre-outage readings beside "Sensor offline".
  const hourStat = (entity) =>
    `{% set live = states('${entities.flue}') | float(-999) %}` +
    `{% set valid = state_attr('${entity}', 'source_value_valid') %}` +
    `{% set t = states('${entity}') | float(-999) %}` +
    `{{ (t | round(0) | int) ~ '°' if live != -999 and valid is not sameas false and t != -999 else '—' }}`;

  const hourRows = [
    ['High', entities.flueHighLastHour],
    ['Average', entities.flueAverageLastHour],
    ['Low', entities.flueLowLastHour],
  ];

  const hourTable = `<table><tr><th colspan="2">Last hour</th></tr>${hourRows
    .map(([name, entity]) => `<tr><td>${name}</td><td>${hourStat(entity)}</td></tr>`)
    .join('')}</table>`;

  const scaleTicks = `<div><span>0°</span><span>${flue.target[0]}°</span><span>${flue.target[1]}°</span><span>${tooHotAt}°</span><span>${flue.scaleMax}°</span></div>`;

  const hourTableStyle =
    ' ha-markdown-element { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 16px; align-items: start; container-type: inline-size; }' +
    ' h6, h1, p { grid-column: 1; }' +
    ` table { grid-column: 2; grid-row: 1 / span 3; align-self: center; margin: 0 !important; border-collapse: separate !important; border-spacing: 0; border: none !important;` +
    ` border-left: 1px solid ${INK.hairline} !important; padding-left: 16px; font-variant-numeric: tabular-nums; --markdown-table-border-color: transparent; }` +
    ' tr, th, td { border: none !important; background: none !important; }' +
    ` th { padding: 0 0 6px; text-align: left; font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: ${INK.secondary}; }` +
    ` td { padding: 2px 0; font-size: 13px; line-height: 22px; color: ${INK.secondary}; }` +
    ` td + td { padding-left: 16px; text-align: right; font-size: 19px; font-weight: 300; letter-spacing: -0.01em; color: ${INK.primary}; }` +
    ' p { text-wrap: balance; }' +
    ' h1 { font-size: min(62px, 13cqi); }' +
    ' @container (max-width: 280px) { ha-markdown-element { grid-template-columns: 1fr; }' +
    ` table { grid-column: 1; grid-row: 4; margin-top: 12px !important; border-left: none !important; border-top: 1px solid ${INK.hairline} !important; padding: 10px 0 0; width: 100%; } }`;

  const scaleStyle =
    ` ha-markdown-element > div { display: block; grid-column: 1 / -1; position: relative; height: 14px; margin-top: 26px; font-size: 10px; font-weight: 500; line-height: 14px; font-variant-numeric: tabular-nums; color: ${INK.tertiary}; pointer-events: none; }` +
    ' ha-markdown-element > div span { position: absolute; top: 0; transform: translateX(-50%); white-space: nowrap; }' +
    ' ha-markdown-element > div span:nth-child(1) { left: 0; transform: none; }' +
    ` ha-markdown-element > div span:nth-child(2) { left: ${share(flue.target[0])}; color: ${INK.secondary}; }` +
    ` ha-markdown-element > div span:nth-child(3) { left: ${share(flue.target[1])}; color: ${INK.secondary}; }` +
    ` ha-markdown-element > div span:nth-child(4) { left: ${share(tooHotAt)}; }` +
    ' ha-markdown-element > div span:nth-child(5) { left: 100%; transform: translateX(-100%); }';

  const flueReading = {
    type: 'markdown',
    content: `###### Flue temperature\n\n# ${degrees(entities.flue, unit)}\n\n${flueStatus}\n\n${hourTable}\n\n${scaleTicks}`,
    card_mod: {
      style: {
        '.':
          'ha-card { background: none; border: none; box-shadow: none; padding: 4px 6px 4px; position: relative; }' +
          ` ha-card::before { content: ''; position: absolute; left: 22px; right: 22px; bottom: 42px; height: 4px; border-radius: 2px;` +
          ` background: linear-gradient(90deg, ${INK.hairline} ${share(flue.target[0])}, ${CHART.sweetTrack} ${share(flue.target[0])}, ${CHART.sweetTrack} ${share(flue.target[1])},` +
          ` ${CHART.hotTrack} ${share(flue.target[1])}, ${CHART.hotTrack} ${share(tooHotAt)}, ${CHART.tooHotTrack} ${share(tooHotAt)}); }` +
          ` ha-card::after { content: ''; position: absolute; bottom: 38px; left: calc(22px + (100% - 44px) * ${marker}); width: 12px; height: 12px; margin-left: -6px;` +
          ` border-radius: 50%; background: ${flueColor}; opacity: ${markerOpacity}; box-shadow: 0 0 0 3px ${CHART.markerHalo}; transition: left 1s ease, opacity 200ms ease; }` +
          ' @media (prefers-reduced-motion: reduce) { ha-card::after { transition: none; } }',
        'ha-markdown$':
          DISPLAY_TEXT +
          `h6 { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: ${INK.secondary}; }` +
          ` h1 { margin: 6px 0 2px; font-size: 62px; line-height: 1; font-weight: 200; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; color: ${flueColor}; }` +
          ` p { margin: 0; font-size: 15px; color: ${INK.primary}; }` +
          scaleStyle +
          hourTableStyle,
      },
    },
  };

  const stovePane = (extra = {}) =>
    pane(
      {
        type: 'custom:stack-in-card',
        mode: 'vertical',
        keep: { background: true, border_radius: false, margin: false, outer_padding: false },
        cards: [flueReading],
        ...extra,
      },
      'padding: 14px 14px 8px;',
    );

  // ── Hot burn progress & recent burn days
  const hotBurnHours = Number((hotBurn.minutes / 60).toFixed(4));
  const hotRawHours = `states('${entities.hotBurnToday}') | float(0)`;

  const hotToday =
    `{% set h = ${hotRawHours} %}{% set m = (h * 60) | int %}` +
    `{{ 'Done today' if h >= ${hotBurnHours} else m ~ ' of ${hotBurn.minutes} min today' }}`;

  const hotShare = `{{ [(${hotRawHours} / ${hotBurnHours}) * 100, 100] | min }}%`;

  const hotBurnToday = {
    type: 'markdown',
    content: `###### Hot burn · ${hotBurn.from}${unit} and above\n\n# ${hotToday}`,
    card_mod: {
      style: {
        '.':
          `${SURFACELESS} ha-card { padding: 4px 6px 20px; position: relative; }` +
          ` ha-card::before { content: ''; position: absolute; left: 22px; right: 22px; bottom: 16px; height: 4px; border-radius: 2px;` +
          ` background: linear-gradient(90deg, ${CHART.hotProgress} ${hotShare}, ${INK.hairline} ${hotShare}); }`,
        'ha-markdown$':
          DISPLAY_TEXT +
          `h6 { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: ${INK.secondary}; }` +
          ` h1 { margin: 6px 0 0; font-size: 30px; line-height: 1.1; font-weight: 300; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: ${INK.primary}; }`,
      },
    },
  };

  const parseBurnDays =
    `{%- set raw = states('${entities.burnDays}') -%}` +
    `{%- set today = now().strftime('%Y-%m-%d') -%}` +
    `{%- set cur = (${hotRawHours} * 60) | int -%}` +
    `{%- set ns = namespace(rows=[]) -%}` +
    `{%- for part in (raw.split(',') if raw and raw not in ['unknown', 'unavailable'] else []) -%}` +
    `{%- set kv = part.split(':') -%}` +
    `{%- if kv | length == 2 -%}` +
    `{%- set m = ([kv[1] | int(0), cur] | max) if kv[0] == today else (kv[1] | int(0)) -%}` +
    `{%- set ns.rows = ns.rows + [[kv[0], m]] -%}` +
    `{%- endif -%}` +
    `{%- endfor -%}` +
    `{%- set recent = (ns.rows | sort(attribute=0) | reverse | list)[:${hotBurn.showDays}] -%}`;

  const targetPct = `${((hotBurn.minutes / hotBurn.barScaleMax) * 100).toFixed(1)}%`;

  const burnDaysContent =
    `${parseBurnDays}###### Recent burn days · over ${hotBurn.burnAbove}${unit}\n\n` +
    `{% if recent | length == 0 %}No burn days recorded yet.` +
    `{% else %}<div><span></span><span><i>${hotBurn.minutes} min</i></span><span></span></div>\n\n` +
    `{% for d, m in recent %}{% set dt = strptime(d, '%Y-%m-%d') %}- **{{ 'Today' if d == today else dt.strftime('%a, %b %-d') }}** *{{ m }} min*\n{% endfor %}{% endif %}`;

  const burnDaysRowVars =
    `${parseBurnDays}` +
    `{%- for d, m in recent %}` +
    ` li:nth-child({{ loop.index }}) {` +
    ` --pct: {{ [(m / ${hotBurn.barScaleMax} * 100), 100] | min | round(1) }}%;` +
    ` --bar: {{ '${CHART.hotBurn}' if m >= ${hotBurn.minutes} else '${CHART.sweetTrack}' }};` +
    ` --val-color: {{ '${INK.primary}' if m >= ${hotBurn.minutes} else ('${INK.secondary}' if m > 0 else '${INK.tertiary}') }};` +
    ` --val-weight: {{ 500 if m >= ${hotBurn.minutes} else 400 }};` +
    ` --date-color: {{ '${INK.primary}' if d == today else '${INK.secondary}' }};` +
    ` --date-weight: {{ 500 if d == today else 400 }}; }` +
    `{%- endfor %}`;

  const hotBurnDays = {
    type: 'markdown',
    content: burnDaysContent,
    card_mod: {
      style: {
        '.': `${SURFACELESS} ha-card { padding: 0 6px 6px; }`,
        'ha-markdown$':
          DISPLAY_TEXT +
          `h6 { margin: 0 0 6px; font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: ${INK.secondary}; }` +
          ` p { margin: 4px 0 0; font-size: 13px; color: ${INK.tertiary}; }` +
          ' ha-markdown-element > div { display: grid; grid-template-columns: 6.4em 1fr 3.6em; column-gap: 12px; height: 14px; margin-bottom: 2px; }' +
          ' ha-markdown-element > div span:nth-child(2) { position: relative; }' +
          ` ha-markdown-element > div i { position: absolute; left: ${targetPct}; top: 0; transform: translateX(-50%); font-style: normal; font-size: 10px; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; color: ${INK.tertiary}; }` +
          ' ul { list-style: none; margin: 0 !important; padding: 0 !important; }' +
          ' li { display: grid; grid-template-columns: 6.4em 1fr 3.6em; column-gap: 12px; align-items: center; padding: 6px 0; font-size: 13px; font-variant-numeric: tabular-nums; }' +
          ' li strong { grid-column: 1; grid-row: 1; font-weight: var(--date-weight, 400); color: var(--date-color); white-space: nowrap; }' +
          ` li::before { content: ''; grid-column: 2; grid-row: 1; height: 8px; border-radius: 4px;` +
          ` background: linear-gradient(90deg, transparent calc(${targetPct} - 0.5px), ${CHART.annotation} calc(${targetPct} - 0.5px), ${CHART.annotation} calc(${targetPct} + 0.5px), transparent calc(${targetPct} + 0.5px)),` +
          ` linear-gradient(90deg, var(--bar) var(--pct), ${CHART.barTrack} var(--pct)); }` +
          ' li em { grid-column: 3; grid-row: 1; font-style: normal; text-align: right; color: var(--val-color); font-weight: var(--val-weight, 400); white-space: nowrap; }' +
          burnDaysRowVars,
      },
    },
  };

  const hotBurnPane = (extra = {}) =>
    pane(
      {
        type: 'custom:stack-in-card',
        mode: 'vertical',
        keep: { background: true, border_radius: false, margin: false, outer_padding: false },
        cards: [hotBurnToday, hotBurnDays],
        ...extra,
      },
      'padding: 10px 10px 6px;',
    );

  return { stovePane, hotBurnPane };
};
