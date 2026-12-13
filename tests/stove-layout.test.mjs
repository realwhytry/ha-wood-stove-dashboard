import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildView } from '../src/view.mjs';

const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));

for (const rooms of [[], [{ name: 'Study', entity: 'sensor.example' }]]) {
  test('Burns sits between daily progress and the temperature guide with ' + rooms.length + ' rooms', () => {
    const stove = buildView({ ...config, rooms });
    const all = stove.sections.flatMap(s => s.cards);
    const live = all.find(c => c.type === 'custom:stove-trace');
    const { cards } = stove.sections.find(s => s.cards.some(c => c.type === 'custom:stove-hot-burn'));
    const hot = cards.findIndex(c => c.type === 'custom:stove-hot-burn');
    const burns = cards[hot + 1];

    assert.equal(burns.type, 'custom:stove-burns');
    assert.equal(cards[hot + 2].heading, 'What the numbers mean');
    assert.equal(all.filter(c => c.type === burns.type).length, 1);
    assert.equal(burns.entity, live.entity);
    assert.deepEqual(burns.target, live.target);
    assert.equal(burns.burn_above, cards[hot].burnAbove);
    assert.equal(burns.rooms.length, rooms.length);
    assert.equal(live.burn_above, undefined);
    assert.equal(live.rooms, undefined);
  });
}
