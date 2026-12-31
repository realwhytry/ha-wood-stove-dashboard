import assert from 'node:assert/strict';
import test from 'node:test';

// Register the actual card modules without requiring a browser to test request ordering.
const defined = new Map();
globalThis.customElements = { get: name => defined.get(name), define: (name, card) => defined.set(name, card) };
globalThis.document = { hidden: false, createElement: () => ({}) };
globalThis.HTMLElement = class {};
await import('../dashboard/stove-trace.js');

function traceHarness() {
  let time = 1700000000000;
  const requests = [];
  const connection = {};
  const config = { entity: 'flue', unit: '°F', target: [500, 800] };
  const states = { flue: { state: '600', last_changed: new Date(time).toISOString() } };
  const callWS = command => new Promise(resolve => requests.push({ command, answer: rows => resolve({ flue: rows }) }));
  const card = (id = 'one', entity = 'flue') => {
    const instance = Object.assign(Object.create(defined.get('stove-trace').prototype), {
      config: { ...config, entity }, ha: { states: { [entity]: states.flue }, user: { id }, callWS, connection },
      generation: 0, now: () => time, schedule() {}, isConnected: true, timer: 1,
    });
    instance.resetData();

    return instance;
  };

  return { requests, card, advance: ms => { time += ms; }, time };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('a quick reopen restores recent matching history and fetches only the tail', async () => {
  const { requests, card, advance, time } = traceHarness();
  const first = card();
  first.reload();
  const rows = Array.from({ length: 4411 }, (_, i) => ({ s: '580', lu: time / 1000 - 4410 + i }));
  requests[0].answer(rows);
  await settle();
  assert.equal(first.live.at(-1).value, 600);
  advance(5000);
  const next = card();
  next.reload();
  assert.equal(next.live.length, rows.length - 5);
  assert.equal(requests[1].command.include_start_time_state, false);
  assert.equal(Date.parse(requests[1].command.start_time), time - 45000);
  next.push({ state: '640', last_changed: new Date(time + 4000).toISOString() });
  requests[1].answer([{ s: '602', lu: time / 1000 + 1 }, { s: '630', lu: time / 1000 + 4 }]);
  await settle();
  assert.deepEqual(Array.from(next.live.slice(-2), p => p.value), [602, 640]);
  for (const other of [card('two'), card('one', 'other')]) {
    other.reload();
    assert.equal(other.live.length, 1);
    assert.equal(requests.at(-1).command.include_start_time_state, true);
    requests.at(-1).answer([]);
  }
  await settle();
});

test('overlapping resumes coalesce, late results cannot replace newer data and both day tabs share stats', async () => {
  const { requests, card, advance, time } = traceHarness();
  const c = card();
  c.minutes = 360;
  c.reload();
  c.reload();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].command.period, '5minute');
  assert.equal(Date.parse(requests[1].command.start_time), time - 86400000);
  requests[1].answer([{ start: time - 300000, mean: 550, max: 590 }]);
  await settle();
  c.minutes = 1440;
  c.ensureHistory();
  assert.equal(requests.length, 2);
  advance(2000);
  c.reload();
  assert.equal(requests.length, 3);
  requests[2].answer([{ s: '610', lu: time / 1000 + 1 }]);
  await settle();
  requests[0].answer([{ s: '100', lu: time / 1000 + 1 }]);
  await settle();
  assert.equal(c.live.at(-1).value, 610);
  assert.equal(c.loading.size, 0);
  assert.equal(c.errors.size, 0);
});

test('a unit mismatch invalidates in-flight history and prevents further reads', async () => {
  const { requests, card, time } = traceHarness();
  const c = card();
  c.reload();
  c.ha.states.flue = { state: '300', attributes: { unit_of_measurement: '°C' } };
  c.refresh();
  requests[0].answer([{ s: '999', lu: time / 1000 }]);
  await settle();
  assert.equal(c.live.length, 0);
  assert.equal(c.history.size, 0);
  assert.equal(requests.length, 1);
});

test('only readings and complete statistics after unit recovery can reappear', async () => {
  const { requests, card, advance, time } = traceHarness();
  const c = card();
  c.minutes = 1440;
  c.details = { open: false };
  c.refresh();
  const push = (value, unit, seconds) => {
    const flue = { state: value, last_changed: new Date(time + seconds * 1000).toISOString(), attributes: { unit_of_measurement: unit } };
    c.hass = { ...c.ha, states: { flue } };
  };
  push('300', '°C', 0);
  assert.equal(requests.length, 2);
  advance(60000);
  push('610', '°F', 60);
  assert.equal(requests.length, 4);
  requests[0].answer([]);
  requests[1].answer([]);
  requests[2].answer([{ s: '305', lu: time / 1000 + 30 }]);
  requests[3].answer([{ start: time + 30000, mean: 302, max: 305 }]);
  await settle();
  assert.deepEqual(Array.from(c.live, p => p.value), [610]);
  assert.equal(c.history.get(1440).rows.length, 0);
});
