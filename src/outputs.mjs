// Every generated file for a config, as { file, text }. build.mjs writes them and verify.mjs compares them.
import { hasBothUnits, resolveConfig } from './config.mjs';
import { buildPackage } from './package-builder.mjs';
import { buildView } from './view.mjs';
import { toYaml } from './yaml.mjs';

const unitNote = (unit) => (unit === '°C' ? '# Temperatures are in °C.\n#\n' : '');

const viewHeader = ({ entities, unit }) => `# Wood Stove Dashboard View (Home Assistant Sections View)
# Generated from config.json by \`npm run build\`. Edit config.json and re-run to customize.
#
${unitNote(unit)}# Install card-mod from HACS and use HA dark mode.
#
# Copy stove-data.js, stove-panels.js and stove-trace.js from dashboard/ to /config/www/.
# Register only /local/stove-trace.js?v=14 as a JavaScript module before opening the view.
#
# Entities expected (provided by packages/wood_stove.yaml and esphome/wood-stove.yaml):
#   - ${entities.flue}
#   - ${entities.wifi}
#   - ${entities.uptime}
#   - ${entities.flueHighLastHour}
#   - ${entities.flueAverageLastHour}
#   - ${entities.flueLowLastHour}
#   - ${entities.hotBurnToday}
#   - ${entities.burnDays}
#
`;

const packageHeader = ({ unit }) => `# Wood Stove Companion Package (Home Assistant)
# Generated from config.json by \`npm run build\`. Edit config.json and re-run to customize.
#
${unitNote(unit)}# Install:
#   1. Enable packages in configuration.yaml under homeassistant:
#        packages: !include_dir_named packages
#   2. Copy this file to config/packages/wood_stove.yaml and restart Home Assistant.
#
# Note: Uses HA 2024.10+ automation syntax (triggers/conditions/actions).
#
`;

const files = (config, viewDir, packageDir) => {
  const view = buildView(config);
  const pkg = buildPackage(config);
  return [
    { file: `${viewDir}/wood-stove-view.yaml`, text: viewHeader(config) + toYaml(view), expected: view },
    { file: `${packageDir}/wood_stove.yaml`, text: packageHeader(config) + toYaml(pkg), expected: pkg },
  ];
};

export const generatedFiles = (raw) => [
  ...files(resolveConfig(raw), 'dashboard', 'packages'),
  // The ready-made °C copy is only built from a °F config that already has every °C value.
  ...(raw.unit === '°F' && hasBothUnits(raw) ? files(resolveConfig(raw, '°C'), 'celsius', 'celsius') : []),
];
