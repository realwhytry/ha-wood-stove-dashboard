// Generates dashboard/wood-stove-view.yaml and packages/wood_stove.yaml from config.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPackage } from './package-builder.mjs';
import { buildView } from './view.mjs';
import { toYaml } from './yaml.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));

const viewHeader = `# Wood Stove Dashboard View (Home Assistant Sections View)
# Generated from config.json by \`npm run build\`. Edit config.json and re-run to customize.
#
# Install card-mod from HACS and use HA dark mode.
#
# Copy stove-data.js, stove-panels.js and stove-trace.js from dashboard/ to /config/www/.
# Register only /local/stove-trace.js?v=12 as a JavaScript module before opening the view.
#
# Entities expected (provided by packages/wood_stove.yaml and esphome/wood-stove.yaml):
#   - ${config.entities.flue}
#   - ${config.entities.wifi}
#   - ${config.entities.uptime}
#   - ${config.entities.flueHighLastHour}
#   - ${config.entities.flueAverageLastHour}
#   - ${config.entities.flueLowLastHour}
#   - ${config.entities.hotBurnToday}
#   - ${config.entities.burnDays}
#
`;

const packageHeader = `# Wood Stove Companion Package (Home Assistant)
# Generated from config.json by \`npm run build\`. Edit config.json and re-run to customize.
#
# Install:
#   1. Enable packages in configuration.yaml under homeassistant:
#        packages: !include_dir_named packages
#   2. Copy this file to config/packages/wood_stove.yaml and restart Home Assistant.
#
# Note: Uses HA 2024.10+ automation syntax (triggers/conditions/actions).
#
`;

const viewYaml = viewHeader + toYaml(buildView(config));
const pkgYaml = packageHeader + toYaml(buildPackage(config));

fs.mkdirSync(path.join(ROOT, 'dashboard'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'packages'), { recursive: true });

fs.writeFileSync(path.join(ROOT, 'dashboard/wood-stove-view.yaml'), viewYaml, 'utf8');
fs.writeFileSync(path.join(ROOT, 'packages/wood_stove.yaml'), pkgYaml, 'utf8');

console.log('Built dashboard/wood-stove-view.yaml and packages/wood_stove.yaml');
