// Writes the dashboard view and HA package for the unit set in config.json (plus the ready-made °C copy).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.mjs';
import { generatedFiles } from './outputs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = generatedFiles(readConfig(path.join(ROOT, 'config.json')));

for (const { file, text } of files) {
  fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, file), text, 'utf8');
}

console.log(`Built ${files.map((f) => f.file).join(', ')}`);
