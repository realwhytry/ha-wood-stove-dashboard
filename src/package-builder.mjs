// Builds the Home Assistant companion package YAML from config.json so thresholds stay in sync.
import { buildAlerts } from './alerts.mjs';

const stripDomain = (entityId) => entityId.split('.').slice(1).join('.');

export const buildPackage = (config) => {
  const { entities, hotBurn, unit } = config;
  const alerts = buildAlerts(config);
  const hotBurnHours = Number((hotBurn.minutes / 60).toFixed(4));

  const updateLogTemplate = [
    `{%- set raw = states('${entities.burnDays}') -%}`,
    `{%- set today = now().strftime('%Y-%m-%d') -%}`,
    `{%- set cur = (states('${entities.hotBurnToday}') | float(0) * 60) | int -%}`,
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
      [stripDomain(entities.burnDays)]: {
        name: 'Wood stove burn days',
        icon: 'mdi:fire',
        min: 0,
        max: 255,
        mode: 'text',
      },
    },
    input_datetime: {
      [stripDomain(entities.lastHotBurn)]: {
        name: 'Wood stove last hot burn',
        icon: 'mdi:fire',
        has_date: true,
        has_time: true,
      },
    },
    counter: {
      [stripDomain(entities.hotBurnCount)]: {
        name: 'Wood stove hot burns',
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
            name: 'Wood stove hot burn range',
            unique_id: stripDomain(entities.hotBurnRange),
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
        name: 'Wood stove flue high last hour',
        unique_id: stripDomain(entities.flueHighLastHour),
        entity_id: entities.flue,
        state_characteristic: 'value_max',
        max_age: { hours: 1 },
        keep_last_sample: true,
        precision: 0,
      },
      {
        platform: 'statistics',
        name: 'Wood stove flue average last hour',
        unique_id: stripDomain(entities.flueAverageLastHour),
        entity_id: entities.flue,
        state_characteristic: 'average_linear',
        max_age: { hours: 1 },
        keep_last_sample: true,
        precision: 0,
      },
      {
        platform: 'statistics',
        name: 'Wood stove flue low last hour',
        unique_id: stripDomain(entities.flueLowLastHour),
        entity_id: entities.flue,
        state_characteristic: 'value_min',
        max_age: { hours: 1 },
        keep_last_sample: true,
        precision: 0,
      },
      {
        platform: 'history_stats',
        name: 'Wood stove hot burn today',
        unique_id: stripDomain(entities.hotBurnToday),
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
        mode: 'single',
        triggers: [
          {
            trigger: 'numeric_state',
            entity_id: entities.hotBurnToday,
            above: hotBurnHours,
          },
        ],
        conditions: [
          {
            condition: 'template',
            value_template: `{{ states('${entities.lastHotBurn}')[:10] != now().strftime('%Y-%m-%d') }}`,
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
            data: { timestamp: '{{ now().timestamp() }}' },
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
              `{{ trigger.id in ['cold_start', 'warm_reload'] ` +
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
