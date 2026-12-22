// Verifies generated YAML files match config.json and pass YAML round-trip checks.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPackage } from './package-builder.mjs';
import { buildView } from './view.mjs';
import { toYaml } from './yaml.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));

const viewPath = path.join(ROOT, 'dashboard/wood-stove-view.yaml');
const pkgPath = path.join(ROOT, 'packages/wood_stove.yaml');
const esphomePath = path.join(ROOT, 'esphome/wood-stove.yaml');
const esphomeC3Path = path.join(ROOT, 'esphome/wood-stove-esp32c3.yaml');
const esphomeExpPath = path.join(ROOT, 'esphome/wood-stove-esp32c3-expanded.yaml');

const stripHeader = (text) => text.replace(/^(?:#.*\n)+\n?/, '');

const actualView = stripHeader(fs.readFileSync(viewPath, 'utf8'));
const expectedView = toYaml(buildView(config));
if (actualView !== expectedView) {
  throw new Error('dashboard/wood-stove-view.yaml is out of date. Run `npm run build`.');
}

const actualPkg = stripHeader(fs.readFileSync(pkgPath, 'utf8'));
const expectedPkg = toYaml(buildPackage(config));
if (actualPkg !== expectedPkg) {
  throw new Error('packages/wood_stove.yaml is out of date. Run `npm run build`.');
}

// Verify YAML parses identically to the JS objects using Python + PyYAML when installed.
const pyCheck = `
import json, sys, yaml
expected_view = json.loads(sys.argv[1])
expected_pkg = json.loads(sys.argv[2])
parsed_view = yaml.safe_load(open(sys.argv[3], encoding='utf-8'))
parsed_pkg = yaml.safe_load(open(sys.argv[4], encoding='utf-8'))
assert parsed_view == expected_view, 'View YAML round-trip mismatch'
assert parsed_pkg == expected_pkg, 'Package YAML round-trip mismatch'

class EsphomeLoader(yaml.SafeLoader): pass
for tag in ('!secret', '!lambda'):
    EsphomeLoader.add_constructor(tag, lambda l, n: n.tag + ':' + l.construct_scalar(n))
parsed_esp = yaml.load(open(sys.argv[5], encoding='utf-8'), Loader=EsphomeLoader)
assert parsed_esp['esphome']['name'] == 'wood-stove', 'ESPHome config mismatch'
parsed_esp_c3 = yaml.load(open(sys.argv[6], encoding='utf-8'), Loader=EsphomeLoader)
assert parsed_esp_c3['esphome']['name'] == 'wood-stove', 'ESPHome ESP32-C3 config mismatch'
parsed_esp_exp = yaml.load(open(sys.argv[7], encoding='utf-8'), Loader=EsphomeLoader)
assert parsed_esp_exp['esphome']['name'] == 'wood-stove', 'ESPHome expanded config mismatch'
print('YAML round-trip checks passed')
`;

execFileSync('python3', [
  '-c',
  pyCheck,
  JSON.stringify(buildView(config)),
  JSON.stringify(buildPackage(config)),
  viewPath,
  pkgPath,
  esphomePath,
  esphomeC3Path,
  esphomeExpPath,
], { stdio: 'inherit' });
