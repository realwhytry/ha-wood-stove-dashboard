import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildView } from '../src/view.mjs';

const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));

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
