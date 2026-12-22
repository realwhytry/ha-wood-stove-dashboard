// Builds the phone alerts for the HA package: over-fire and a probe that stopped reporting during a fire.
// Every threshold comes from config.json, so the package, dashboard and alerts agree.
const stripDomain = (entityId) => entityId.split('.').slice(1).join('.');

// The fire sensor drops out this far below probeLost.above. It is 50°F, scaled for a °C config.
const FIRE_RELEASE_F = 50;
const fireRelease = (unit) => (unit === '°C' ? Math.round((FIRE_RELEASE_F * 5) / 9) : FIRE_RELEASE_F);

const minutes = (n) => `${n} minute${n === 1 ? '' : 's'}`;

const ACTION_NAME = /^[a-z0-9_]+\.[a-z0-9_]+$/;

const OVER_FIRE_PHONE = {
  ttl: 0,
  priority: 'high',
  channel: 'alarm_stream',
  push: { 'interruption-level': 'critical', sound: { name: 'default', critical: 1, volume: 1.0 } },
};

// The persistent notification comes first so a missing or failing phone action cannot suppress it.
const deliver = (notify, { id, title, message, phone }) => [
  { action: 'persistent_notification.create', data: { notification_id: id, title, message } },
  ...(notify
    ? [{ action: notify, continue_on_error: true, data: { title, message, data: { tag: id, ...phone } } }]
    : []),
];

const overFireSensor = ({ entities, flue, alerts }) => ({
  binary_sensor: [
    {
      name: 'Wood stove over fire',
      unique_id: stripDomain(entities.overFire),
      device_class: 'problem',
      // Keeps its own state while the flue is unavailable. No attributes, so nothing is recorded per reading.
      state:
        `{% set t = states('${entities.flue}') %}` +
        `{% if is_number(t) %}{{ t | float >= ${flue.bands[4].below} or (this.state == 'on' and t | float >= ${alerts.overFire.clearBelow}) }}` +
        `{% else %}{{ this.state == 'on' }}{% endif %}`,
    },
  ],
});

const notReportingSensor = ({ entities }) => ({
  binary_sensor: [
    {
      name: 'Wood stove flue not reporting',
      unique_id: stripDomain(entities.flueNotReporting),
      device_class: 'problem',
      state: `{{ not is_number(states('${entities.flue}')) }}`,
    },
  ],
});

// Trigger-based, so Home Assistant restores its state after a restart.
const fireSensor = ({ entities, unit, alerts }) => ({
  triggers: [{ trigger: 'state', entity_id: entities.flue, to: null }],
  binary_sensor: [
    {
      name: 'Wood stove fire at last reading',
      unique_id: stripDomain(entities.fireAtLastReading),
      device_class: 'heat',
      state:
        `{% set t = states('${entities.flue}') %}` +
        `{% if is_number(t) %}{{ t | float >= ${alerts.probeLost.above} or (this.state == 'on' and t | float >= ${alerts.probeLost.above - fireRelease(unit)}) }}` +
        `{% else %}{{ this.state == 'on' }}{% endif %}`,
    },
  ],
});

const overFireAutomation = ({ entities, flue, unit, alerts }) => {
  const { minutes: wait } = alerts.overFire;
  const over = `is_state('${entities.overFire}', 'on')`;

  return {
    id: 'wood_stove_over_fire_alert',
    alias: 'Wood stove: over-fire alert',
    description: `Sends a phone alert once the flue has been at or above ${flue.bands[4].below}${unit} for ${minutes(wait)}, once until it falls below ${alerts.overFire.clearBelow}${unit}.`,
    mode: 'single',
    max_exceeded: 'silent',
    triggers: [
      { id: 'sustained', trigger: 'state', entity_id: entities.overFire, to: 'on', for: { minutes: wait } },
      // A sensor that is already on when Home Assistant starts has no change to trigger on.
      { id: 'restart', trigger: 'homeassistant', event: 'start' },
    ],
    // Kept as a condition, not an action, so Automation: Trigger (README test) can skip it.
    conditions: [{ condition: 'template', value_template: `{{ ${over} }}` }],
    actions: [
      {
        if: [{ condition: 'template', value_template: `{{ trigger.id | default('') == 'restart' }}` }],
        then: [
          { wait_template: `{{ not ${over} }}`, timeout: { minutes: wait }, continue_on_timeout: true },
          { if: [{ condition: 'template', value_template: `{{ not ${over} }}` }], then: [{ stop: 'The flue cooled before the alert was due' }] },
        ],
      },
      ...deliver(alerts.notify, {
        id: 'wood_stove_over_fire',
        title: 'Wood stove is too hot',
        message:
          `{% set t = states('${entities.flue}') %}` +
          `{% if is_number(t) %}The flue is at {{ t | float | round(0) | int }}${unit}.` +
          `{% else %}The flue was over ${flue.bands[4].below}${unit} and the reading has stopped.{% endif %}` +
          (flue.bands[5].action ? ` ${flue.bands[5].action}.` : ''),
        phone: OVER_FIRE_PHONE,
      }),
    ],
  };
};

const probeLostAutomation = ({ entities, unit, alerts }) => {
  const { minutes: lostMinutes, frozenMinutes } = alerts.probeLost;
  const fireOn = `is_state('${entities.fireAtLastReading}', 'on')`;
  const reading = `is_number(states('${entities.flue}'))`;

  return {
    id: 'wood_stove_probe_lost_alert',
    alias: 'Wood stove: probe lost alert',
    description: `Sends a phone alert when the flue sensor was at or above ${alerts.probeLost.above}${unit} and then stops reporting for ${minutes(lostMinutes)} or repeats one value for ${minutes(frozenMinutes)}.`,
    mode: 'single',
    max_exceeded: 'silent',
    triggers: [
      // The state trigger and the template trigger both restart their timer when unavailable changes to unknown.
      // This helper stays on across that change, so the timer runs once.
      { id: 'dropout', trigger: 'state', entity_id: entities.flueNotReporting, to: 'on', for: { minutes: lostMinutes } },
      { id: 'frozen', trigger: 'state', entity_id: entities.flue, to: null, for: { minutes: frozenMinutes } },
      { id: 'restart', trigger: 'homeassistant', event: 'start' },
    ],
    actions: [
      // After a restart no timer survives, so give a missing probe the same wait.
      {
        wait_template: `{{ trigger.id != 'restart' or ${reading} or not ${fireOn} }}`,
        timeout: { minutes: lostMinutes },
        continue_on_timeout: true,
      },
      {
        condition: 'template',
        value_template: `{{ ${fireOn} and (${reading} if trigger.id == 'frozen' else not ${reading}) }}`,
      },
      ...deliver(alerts.notify, {
        id: 'wood_stove_probe_lost',
        title: 'Wood stove probe has stopped reporting',
        message:
          `{% if trigger.id == 'frozen' %}The flue reading has stayed at {{ states('${entities.flue}') | float(0) | round(0) | int }}${unit} for ${minutes(frozenMinutes)} while a fire was burning. ` +
          `The probe may be stuck.` +
          `{% else %}The flue probe has been offline for ${minutes(lostMinutes)} and a fire was burning at the last reading.{% endif %} ` +
          `Check the stove and the probe.`,
        phone: {},
      }),
    ],
  };
};

export const buildAlerts = (config) => {
  const { alerts, flue, unit } = config;
  const { notify, overFire, probeLost } = alerts;

  if (notify !== null && !ACTION_NAME.test(notify)) throw new TypeError(`alerts.notify must be null or an action name such as notify.mobile_app_my_phone, got ${JSON.stringify(notify)}`);
  if (!(overFire.clearBelow < flue.bands[4].below)) throw new RangeError('alerts.overFire.clearBelow must be below the over-fire threshold');
  if (!(probeLost.above - fireRelease(unit) > 0)) throw new RangeError('alerts.probeLost.above is too low for the release offset');

  return {
    template: [overFireSensor(config), notReportingSensor(config), fireSensor(config)],
    automation: [overFireAutomation(config), probeLostAutomation(config)],
  };
};
