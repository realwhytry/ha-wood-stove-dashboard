import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { hasBothUnits, readConfig, resolveConfig } from '../src/config.mjs';
import { generatedFiles } from '../src/outputs.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const raw = () => readConfig(path.join(ROOT, 'config.json'));
const edit = (fn) => { const c = raw(); fn(c); return c; };
const plain = (c) => ({ ...resolveConfig(c), unit: c.unit });

test('resolving to °F gives the plain numbers the generator has always used', () => {
  const c = resolveConfig(raw());
  assert.equal(c.unit, '°F');
  assert.deepEqual(c.flue.target, [550, 750]);
  assert.deepEqual(c.flue.bands.map((b) => b.below), [100, 400, 550, 750, 900, 1050, 1112, null]);
  assert.deepEqual([c.hotBurn.from, c.hotBurn.burnAbove, c.hotBurn.reloadAbove, c.hotBurn.middayAbove], [750, 120, 400, 350]);
  assert.deepEqual([c.alerts.overFire.clearBelow, c.alerts.probeLost.above], [875, 400]);
  assert.deepEqual(c.roomBands.map((b) => b.below), [66, 70, 72, 74, 77, 80, null]);
  assert.match(c.footnote, /at 750° or above/);
  assert.equal(c.hotBurn.barScaleMax, 45);
});

test('resolving to °C gives the rounded °C values', () => {
  const c = resolveConfig(raw(), '°C');
  assert.equal(c.unit, '°C');
  assert.deepEqual(c.flue.target, [290, 400]);
  assert.deepEqual(c.flue.bands.map((b) => b.below), [40, 200, 290, 400, 480, 565, 600, null]);
  assert.deepEqual([c.hotBurn.from, c.hotBurn.burnAbove, c.hotBurn.reloadAbove, c.hotBurn.middayAbove], [400, 50, 200, 175]);
  assert.deepEqual([c.alerts.overFire.clearBelow, c.alerts.probeLost.above], [470, 200]);
  assert.deepEqual(c.roomBands.map((b) => b.below), [19, 21, 22, 23, 25, 27, null]);
  assert.match(c.footnote, /at 400°C or above/);
  assert.doesNotMatch(c.footnote, /°(?!C)/);
});

test('changing only "unit" switches everything, and the original is left alone', () => {
  const before = JSON.stringify(raw());
  const c = raw();
  const f = resolveConfig(c);
  c.unit = '°C';
  const cc = resolveConfig(c);
  assert.notDeepEqual(f.flue.bands, cc.flue.bands);
  assert.equal(JSON.stringify(raw()), before);
  assert.equal(resolveConfig(raw(), '°C').unit, cc.unit);
});

test('a plain-number config means "in the chosen unit" and builds the same as before', () => {
  const asPlain = plain(raw());
  assert.equal(hasBothUnits(asPlain), false);
  assert.deepEqual(resolveConfig(asPlain), resolveConfig(raw()));
  // plain °C numbers work with unit °C
  const c = plain({ ...raw(), unit: '°C' });
  assert.deepEqual(resolveConfig(c), resolveConfig(raw(), '°C'));
});

test('a mixed config resolves each value on its own', () => {
  const c = edit((x) => { x.unit = '°C'; x.hotBurn.from = 400; x.flue.target = [290, 400]; });
  const r = resolveConfig(c);
  assert.deepEqual([r.hotBurn.from, r.flue.target, r.flue.bands[0].below], [400, [290, 400], 40]);
});

test('bad units are rejected with the key and the fix', () => {
  for (const unit of ['F', 'C', '°K', '', null, undefined, 5]) {
    assert.throws(() => resolveConfig(edit((c) => { c.unit = unit; })), (e) => e instanceof TypeError && /"unit" in config\.json must be "°F" or "°C"/.test(e.message), String(unit));
  }
  assert.throws(() => resolveConfig(raw(), 'celsius'), /"unit"/);
});

test('a pair missing the chosen unit names the key', () => {
  const noC = edit((c) => { c.unit = '°C'; delete c.flue.bands[2].below.C; });
  assert.throws(() => resolveConfig(noC), (e) => /flue\.bands\[2\]\.below in config\.json has no "C" value for unit "°C"/.test(e.message) && /Add "C"/.test(e.message));
  const noTargetF = edit((c) => { delete c.flue.target.F; });
  assert.throws(() => resolveConfig(noTargetF), /flue\.target in config\.json has no "F" value/);
  assert.throws(() => resolveConfig(edit((c) => { c.footnote = { C: 'x' }; })), /footnote in config\.json has no "F" value/);
  assert.throws(() => resolveConfig(edit((c) => { c.alerts.overFire.clearBelow = {}; })), /alerts\.overFire\.clearBelow in config\.json has no "F" value/);
  assert.throws(() => resolveConfig(edit((c) => { c.hotBurn.from = { F: 750, K: 700, C: 400 }; })), /hotBurn\.from in config\.json has "K"/);
});

test('numbers in the wrong unit are rejected', () => {
  const fahrenheitAsCelsius = plain(raw());
  fahrenheitAsCelsius.unit = '°C';
  assert.throws(() => resolveConfig(fahrenheitAsCelsius), (e) => e instanceof RangeError && /flue\.target is 750 in config\.json, but "unit" is "°C" and the probe tops out at 600 °C/.test(e.message) && /set "unit" to "°F"/.test(e.message));

  const celsiusAsFahrenheit = plain(raw());
  Object.assign(celsiusAsFahrenheit, plain(edit((c) => { c.unit = '°C'; })), { unit: '°F' });
  assert.throws(() => resolveConfig(celsiusAsFahrenheit), (e) => /flue\.bands\[\]\.below in config\.json is 600/.test(e.message) && /look like °C/.test(e.message) && /Set "unit" to "°C"/.test(e.message));

  // one stray °F value in an otherwise °C config
  assert.throws(() => resolveConfig(edit((c) => { c.unit = '°C'; c.alerts.overFire.clearBelow = 875; })), /alerts\.overFire\.clearBelow is 875/);
  assert.throws(() => resolveConfig(edit((c) => { c.unit = '°C'; c.flue.bands[1].below = { F: 400, C: 400 }; c.hotBurn.reloadAbove = 700; })), /hotBurn\.reloadAbove is 700/);

  // room bands
  assert.throws(() => resolveConfig(edit((c) => { c.unit = '°C'; c.roomBands.forEach((b) => { if (b.below) b.below = b.below.F; }); })), /roomBands\[\d\]\.below is \d+ in config\.json, which is too warm for a room in °C/);
  assert.throws(() => resolveConfig(edit((c) => { c.roomBands.forEach((b) => { if (b.below) b.below = b.below.C; }); })), /roomBands\[\]\.below in config\.json tops out at 27, which is too cold for °F/);
});

test('values at the probe limit and the usual ranges are accepted', () => {
  assert.doesNotThrow(() => resolveConfig(raw()));
  assert.doesNotThrow(() => resolveConfig(raw(), '°C'));
  assert.doesNotThrow(() => resolveConfig(edit((c) => { c.unit = '°C'; c.roomBands = []; c.flue.bands.at(-2).below.C = 600; })));
});

test('a Celsius copy is only offered when every temperature has an F and a C value', () => {
  assert.equal(hasBothUnits(raw()), true);
  assert.equal(hasBothUnits(edit((c) => { c.hotBurn.from = 750; })), false);
  assert.equal(hasBothUnits(edit((c) => { delete c.flue.bands[0].below.C; })), false);
  assert.equal(hasBothUnits(edit((c) => { c.footnote = 'plain text'; })), false);
  assert.equal(hasBothUnits(edit((c) => { delete c.footnote; })), true);
  assert.equal(hasBothUnits(edit((c) => { c.roomBands[0].below = { F: 66 }; })), false);
});

test('generated files: the °F config builds the normal pair plus the ready-made °C pair', () => {
  const files = generatedFiles(raw());
  assert.deepEqual(files.map((f) => f.file), ['dashboard/wood-stove-view.yaml', 'packages/wood_stove.yaml', 'celsius/wood-stove-view.yaml', 'celsius/wood_stove.yaml']);
  const [view, pkg, cView, cPkg] = files.map((f) => f.text);
  assert.doesNotMatch(view + pkg, /# Temperatures are in °C/);
  assert.match(cView, /^# Wood Stove Dashboard View[\s\S]*# Temperatures are in °C\./);
  assert.match(cPkg, /at or above 400°C/);
  assert.match(cView, /Aim for 290 to 400°C/);
  assert.match(view, /Aim for 550 to 750°/);
  assert.doesNotMatch(cView + cPkg, /°F/);
});

test('generated files: a °C config builds only the normal places, in °C', () => {
  const files = generatedFiles(edit((c) => { c.unit = '°C'; }));
  assert.deepEqual(files.map((f) => f.file), ['dashboard/wood-stove-view.yaml', 'packages/wood_stove.yaml']);
  assert.match(files[0].text, /Aim for 290 to 400°C/);
  assert.match(files[1].text, /at or above 480°C/);
});

test('generated files: no ready-made °C copy for a config without °C values', () => {
  assert.equal(generatedFiles(plain(raw())).length, 2);
  assert.equal(generatedFiles(edit((c) => { c.hotBurn.from = 750; })).length, 2);
});

// The real commands, in a throwaway copy of the repo.
const sandbox = (fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stove-config-'));
  try {
    for (const name of ['src', 'dashboard', 'packages', 'esphome', 'config.json', 'package.json']) fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true });
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const run = (dir, script) => spawnSync('node', [path.join(dir, 'src', script)], { encoding: 'utf8' });

test('npm run build writes the ready-made °C files and verify fails when they are stale', () => {
  sandbox((dir) => {
    const built = run(dir, 'build.mjs');
    assert.equal(built.status, 0, built.stderr);
    for (const f of ['dashboard/wood-stove-view.yaml', 'packages/wood_stove.yaml', 'celsius/wood-stove-view.yaml', 'celsius/wood_stove.yaml']) assert.ok(fs.existsSync(path.join(dir, f)), f);
    assert.equal(run(dir, 'verify.mjs').status, 0);
    // the committed files are exactly what the build produces
    for (const f of ['dashboard/wood-stove-view.yaml', 'packages/wood_stove.yaml', 'celsius/wood-stove-view.yaml', 'celsius/wood_stove.yaml']) {
      assert.equal(fs.readFileSync(path.join(dir, f), 'utf8'), fs.readFileSync(path.join(ROOT, f), 'utf8'), `${f} in the repo is stale`);
    }

    for (const f of ['celsius/wood_stove.yaml', 'celsius/wood-stove-view.yaml', 'packages/wood_stove.yaml', 'dashboard/wood-stove-view.yaml']) {
      const file = path.join(dir, f);
      const good = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, good.replace('0.5833', '0.6').replace('Sweet spot', 'Sweet-spot'));
      const stale = run(dir, 'verify.mjs');
      assert.notEqual(stale.status, 0, f);
      assert.match(stale.stderr, new RegExp(`${f.replace('.', '\\.')} is out of date\\. Run .npm run build.`));
      fs.writeFileSync(file, good);
    }
    // a missing °C file is stale too
    fs.rmSync(path.join(dir, 'celsius'), { recursive: true });
    assert.match(run(dir, 'verify.mjs').stderr, /celsius\/wood-stove-view\.yaml is out of date/);
    assert.equal(run(dir, 'build.mjs').status, 0);
    assert.equal(run(dir, 'verify.mjs').status, 0);
  });
});

test('build with "unit": "°C" writes °C into the normal places and verify accepts it', () => {
  sandbox((dir) => {
    fs.rmSync(path.join(dir, 'celsius'), { recursive: true, force: true });
    const file = path.join(dir, 'config.json');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"unit": "°F"', '"unit": "°C"'));
    assert.equal(run(dir, 'build.mjs').status, 0);
    assert.match(fs.readFileSync(path.join(dir, 'dashboard/wood-stove-view.yaml'), 'utf8'), /Aim for 290 to 400°C/);
    assert.match(fs.readFileSync(path.join(dir, 'packages/wood_stove.yaml'), 'utf8'), /at or above 400°C/);
    assert.equal(fs.existsSync(path.join(dir, 'celsius')), false);
    assert.equal(run(dir, 'verify.mjs').status, 0);
  });
});

test('build and verify stop with the config key when the unit setting is wrong', () => {
  sandbox((dir) => {
    const file = path.join(dir, 'config.json');
    const before = fs.readFileSync(path.join(dir, 'packages/wood_stove.yaml'), 'utf8');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"unit": "°F"', '"unit": "C"'));
    for (const script of ['build.mjs', 'verify.mjs']) {
      const r = run(dir, script);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /"unit" in config\.json must be "°F" or "°C"/);
    }
    assert.equal(fs.readFileSync(path.join(dir, 'packages/wood_stove.yaml'), 'utf8'), before);

    // a °C config that still has plain °F numbers
    const c = raw();
    Object.assign(c, plain(c), { unit: '°C' });
    fs.writeFileSync(file, JSON.stringify(c));
    const r = run(dir, 'build.mjs');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /flue\.target is 750 in config\.json, but "unit" is "°C"/);
    assert.equal(fs.readFileSync(path.join(dir, 'packages/wood_stove.yaml'), 'utf8'), before);
  });
});
