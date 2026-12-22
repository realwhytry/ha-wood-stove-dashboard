// Verifies generated YAML files match config.json and pass YAML round-trip checks.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.mjs';
import { generatedFiles } from './outputs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = generatedFiles(readConfig(path.join(ROOT, 'config.json')));

const esphomePath = path.join(ROOT, 'esphome/wood-stove.yaml');
const esphomeC3Path = path.join(ROOT, 'esphome/wood-stove-esp32c3.yaml');
const esphomeExpPath = path.join(ROOT, 'esphome/wood-stove-esp32c3-expanded.yaml');

for (const { file, text } of files) {
  const onDisk = fs.existsSync(path.join(ROOT, file)) ? fs.readFileSync(path.join(ROOT, file), 'utf8') : null;
  if (onDisk !== text) throw new Error(`${file} is out of date. Run \`npm run build\`.`);
}

// Verify YAML parses identically to the JS objects using Python + PyYAML when installed.
const pyCheck = `
import json, sys, yaml
for name, expected in json.loads(sys.argv[1]).items():
    assert yaml.safe_load(open(name, encoding='utf-8')) == expected, name + ' YAML round-trip mismatch'

class EsphomeLoader(yaml.SafeLoader): pass
for tag in ('!secret', '!lambda'):
    EsphomeLoader.add_constructor(tag, lambda l, n: n.tag + ':' + l.construct_scalar(n))
parsed_esp = yaml.load(open(sys.argv[2], encoding='utf-8'), Loader=EsphomeLoader)
assert parsed_esp['esphome']['name'] == 'wood-stove', 'ESPHome config mismatch'
parsed_esp_c3 = yaml.load(open(sys.argv[3], encoding='utf-8'), Loader=EsphomeLoader)
assert parsed_esp_c3['esphome']['name'] == 'wood-stove', 'ESPHome ESP32-C3 config mismatch'
parsed_esp_exp = yaml.load(open(sys.argv[4], encoding='utf-8'), Loader=EsphomeLoader)
assert parsed_esp_exp['esphome']['name'] == 'wood-stove', 'ESPHome expanded config mismatch'
print('YAML round-trip checks passed')
`;

execFileSync('python3', [
  '-c',
  pyCheck,
  JSON.stringify(Object.fromEntries(files.map((f) => [path.join(ROOT, f.file), f.expected]))),
  esphomePath,
  esphomeC3Path,
  esphomeExpPath,
], { stdio: 'inherit' });
