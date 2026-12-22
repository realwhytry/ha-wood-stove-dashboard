import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readConfig, resolveConfig } from '../src/config.mjs';
import { buildView } from '../src/view.mjs';

const config = resolveConfig(readConfig(fileURLToPath(new URL('../config.json', import.meta.url))));

for (const rooms of [[], [{ name: 'Study', entity: 'sensor.example' }]]) {
  test('Daily progress leads straight into the temperature guide with ' + rooms.length + ' rooms', () => {
    const stove = buildView({ ...config, rooms });
    const all = stove.sections.flatMap(s => s.cards);
    const { cards } = stove.sections.find(s => s.cards.some(c => c.type === 'custom:stove-hot-burn'));
    const hot = cards.findIndex(c => c.type === 'custom:stove-hot-burn');

    const trace = all.find(card => card.type === 'custom:stove-trace');
    assert.equal(trace.sessionStart, config.hotBurn.burnAbove);
    if (config.footnote) assert.equal(all.at(-1).content, config.footnote);
    assert.equal(cards[hot + 1].heading, 'What the numbers mean');
    assert.equal(all.some(c => c.type === 'custom:stove-burns'), false);
    assert.equal(all.filter(c => c.type === 'custom:stove-trace').length, 1);
    assert.equal(all.filter(c => c.type === 'custom:stove-rooms').length, rooms.length ? 1 : 0);
  });
}

test('custom stove cards avoid WebKit inline-size scroll-anchor jumps during live updates', () => {
  const trace = readFileSync(new URL('../dashboard/stove-trace.js', import.meta.url), 'utf8');
  const panels = readFileSync(new URL('../dashboard/stove-panels.js', import.meta.url), 'utf8');

  for (const src of [trace, panels]) {
    assert.doesNotMatch(src, /container-type\s*:\s*inline-size/);
    assert.match(src, /overflow-anchor\s*:\s*none/);
    assert.match(src, /function setText\(/);
  }

  assert.doesNotMatch(trace, /this\.svg\.replaceChildren\(/);
  assert.doesNotMatch(panels, /extra\.replaceChildren\(/);
});
