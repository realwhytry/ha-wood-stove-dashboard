// Builds the Home Assistant companion package YAML from config.json so thresholds stay in sync.
import { buildAlerts } from './alerts.mjs';
import { identity, ownEntity } from './entity-id.mjs';

// The log is one 255-character text helper. A day is "YYYY-MM-DD:NNNN" (15 characters, up to 1440 minutes), joined with commas.
const HELPER_MAX = 255;
const DAY_ENTRY = 15;
const MAX_KEEP_DAYS = Math.floor((HELPER_MAX + 1) / (DAY_ENTRY + 1));

const checkKeepDays = ({ keepDays }) => {
  if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > MAX_KEEP_DAYS) {
    throw new RangeError(`hotBurn.keepDays is ${JSON.stringify(keepDays)}, but the burn log is a ${HELPER_MAX}-character text helper and each day takes up to ${DAY_ENTRY + 1} characters. Set it to a whole number from 1 to ${MAX_KEEP_DAYS}.`);
  }
};

// True only when the trigger's previous reading was a real number at or below the limit.
// An unavailable or unknown sensor coming back above the limit is not a fire starting.
const startedBelow = (limit) => `(before | is_number and before | float <= ${limit})`;

export const buildPackage = (config) => {
  const { entities, hotBurn, unit } = config;
  const alerts = buildAlerts(config);
  const hotBurnHours = Number((hotBurn.minutes / 60).toFixed(4));
  checkKeepDays(hotBurn);
  // A helper's id comes from its key, so only the name is needed.
  const helperBurnDays = ownEntity(entities, 'burnDays', 'input_text');
  const helperLastHotBurn = ownEntity(entities, 'lastHotBurn', 'input_datetime');
  const helperHotBurnCount = ownEntity(entities, 'hotBurnCount', 'counter');

  const updateLogTemplate = [
    `{%- set raw = states('${entities.burnDays}') -%}`,
    `{%- set today = now().strftime('%Y-%m-%d') -%}`,
    // The sensor keeps yesterday's minutes for up to a minute after midnight. Use them only if it updated today.
    `{%- set hot = states['${entities.hotBurnToday}'] -%}`,
    `{%- set cur = ((hot.state | float(0) * 60) | int) if hot is not none and as_local(hot.last_updated).date() == now().date() else 0 -%}`,
    `{%- set ns = namespace(items=[], found=false) -%}`,
    `{%- for part in (raw.split(',') if raw and raw not in ['unknown', 'unavailable'] else []) -%}`,
    `  {%- set kv = part.split(':') -%}`,
    `  {%- if kv | length == 2 -%}`,
    `    {%- if kv[0] == today -%}`,
    `      {%- set ns.items = ns.items + [today ~ ':' ~ ([kv[1] | int(0), cur] | max)] -%}`,
    `      {%- set ns.found = true -%}`,
    `    {%- else -%}`,
    `      {%- set ns.items = ns.items + [part] -%}`,
    `    {%- endif -%}`,
    `  {%- endif -%}`,
    `{%- endfor -%}`,
    `{%- if not ns.found -%}`,
    `  {%- set ns.items = ns.items + [today ~ ':' ~ cur] -%}`,
    `{%- endif -%}`,
    `{{- (ns.items | sort)[-${hotBurn.keepDays}:] | join(',') -}}`,
  ].join('\n');

  return {
    input_text: {
      [helperBurnDays.id]: {
        name: helperBurnDays.name,
        icon: 'mdi:fire',
        min: 0,
        max: 255,
        mode: 'text',
      },
    },
    input_datetime: {
      [helperLastHotBurn.id]: {
        name: helperLastHotBurn.name,
        icon: 'mdi:fire',
        has_date: true,
        has_time: true,
      },
    },
    counter: {
      [helperHotBurnCount.id]: {
        name: helperHotBurnCount.name,
        icon: 'mdi:fire',
        initial: 0,
        step: 1,
        restore: true,
      },
    },
    template: [
      {
        binary_sensor: [
          {
            ...identity(entities, 'hotBurnRange', 'binary_sensor'),
            device_class: 'heat',
            state: `{{ states('${entities.flue}') | float(0) >= ${hotBurn.from} }}`,
          },
        ],
      },
      ...alerts.template,
    ],
    // Only max_age limits the buffer. A count cap can silently shorten a busy hour.
    sensor: [
      {
        platform: 'statistics',
        ...identity(entities, 'flueHighLastHour', 'sensor'),
        entity_id: entities.flue,
        state_characteristic: 'value_max',
        max_age: { hours: 1 },
        keep_last_sample: true,
        precision: 0,
      },
      {
        platform: 'statistics',
        ...identity(entities, 'flueAverageLastHour', 'sensor'),
        entity_id: entities.flue,
        state_characteristic: 'average_linear',
        max_age: { hours: 1 },
        keep_last_sample: true,
        precision: 0,
      },
      {
        platform: 'statistics',
        ...identity(entities, 'flueLowLastHour', 'sensor'),
        entity_id: entities.flue,
        state_characteristic: 'value_min',
        max_age: { hours: 1 },
        keep_last_sample: true,
        precision: 0,
      },
      {
        platform: 'history_stats',
        ...identity(entities, 'hotBurnToday', 'sensor'),
        entity_id: entities.hotBurnRange,
        state: 'on',
        type: 'time',
        start: '{{ today_at() }}',
        end: '{{ now() }}',
      },
    ],
    automation: [
      {
        id: 'wood_stove_count_hot_burn',
        alias: 'Wood stove: count a hot burn',
        description: `Counts a hot burn once the flue has spent ${hotBurn.minutes} minutes (${hotBurnHours} h) at or above ${hotBurn.from}${unit} in a calendar day.`,
        mode: 'queued',
        // Every change of the sensor, so a target reached while Home Assistant was down still counts at the next update.
        // The condition keeps it to once a day. The day is the day of the reading, so a reading at 23:59:59 counts for that day.
        triggers: [{ trigger: 'state', entity_id: entities.hotBurnToday }],
        conditions: [
          {
            condition: 'template',
            value_template:
              `{% set seen = trigger.to_state if trigger.to_state is defined else none %}` +
              `{% if seen is none or not (seen.state | is_number) %}false{% else %}` +
              `{% set last = states('${entities.lastHotBurn}') %}` +
              // A new input_datetime starts at today 00:00:00, which means "never counted".
              `{{ seen.state | float >= ${hotBurnHours} and (last[:10] != as_local(seen.last_updated).strftime('%Y-%m-%d') or last[11:] == '00:00:00') }}` +
              `{% endif %}`,
          },
        ],
        actions: [
          {
            action: 'counter.increment',
            target: { entity_id: entities.hotBurnCount },
          },
          {
            action: 'input_datetime.set_datetime',
            target: { entity_id: entities.lastHotBurn },
            data: { timestamp: '{{ trigger.to_state.last_updated.timestamp() }}' },
          },
        ],
      },
      {
        id: 'wood_stove_log_burn_days',
        alias: 'Wood stove: log burn days',
        description: `Logs each day the stove burns (cold start > ${hotBurn.burnAbove}${unit}, warm reload > ${hotBurn.reloadAbove}${unit}, active midday fire > ${hotBurn.middayAbove}${unit}, or hot-burn progress > 0) into ${entities.burnDays} as YYYY-MM-DD:<hot_minutes>, keeping the last ${hotBurn.keepDays} burn days.`,
        mode: 'queued',
        triggers: [
          { id: 'cold_start', trigger: 'numeric_state', entity_id: entities.flue, above: hotBurn.burnAbove, for: { minutes: 1 } },
          { id: 'warm_reload', trigger: 'numeric_state', entity_id: entities.flue, above: hotBurn.reloadAbove, for: { minutes: 1 } },
          { id: 'progress', trigger: 'state', entity_id: entities.hotBurnToday },
          { id: 'midday', trigger: 'time', at: '12:00:00' },
        ],
        conditions: [
          {
            condition: 'template',
            value_template:
              `{% set before = trigger.from_state.state if trigger.from_state is defined and trigger.from_state is not none else none %}` +
              `{{ (trigger.id == 'cold_start' and ${startedBelow(hotBurn.burnAbove)}) ` +
              `or (trigger.id == 'warm_reload' and ${startedBelow(hotBurn.reloadAbove)}) ` +
              `or (trigger.id == 'progress' and states('${entities.hotBurnToday}') | float(0) > 0) ` +
              `or (trigger.id == 'midday' and states('${entities.flue}') | float(0) > ${hotBurn.middayAbove}) }}`,
          },
        ],
        actions: [
          {
            action: 'input_text.set_value',
            target: { entity_id: entities.burnDays },
            data: { value: updateLogTemplate },
          },
        ],
      },
      ...alerts.automation,
    ],
  };
};
