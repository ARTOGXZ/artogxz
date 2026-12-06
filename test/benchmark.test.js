'use strict';
const test = require('node:test');
const assert = require('node:assert');
const B = require('../app/lib/benchmark');

test('benchmark: 30 fixed tasks with unique ids, across four kinds', () => {
  assert.strictEqual(B.CASES.length, 30);
  assert.strictEqual(new Set(B.CASES.map((c) => c.id)).size, 30);
  assert.deepStrictEqual([...new Set(B.CASES.map((c) => c.kind))].sort(), ['browser', 'decide', 'judge', 'tags']);
});

test('benchmark: the checks accept right answers and refuse wrong ones', () => {
  const c = (id) => B.CASES.find((x) => x.id === id);
  assert.ok(c('d-timer').ok({ next: 'action', action: { action: 'timer', minutes: 10 } }));
  assert.ok(!c('d-timer').ok({ next: 'action', action: { action: 'timer', minutes: 5 } }));
  assert.ok(c('d-timer-2').ok({ next: 'action', action: { action: 'timer', minutes: 1, seconds: 30 } }));
  assert.ok(c('d-howto').ok({ next: 'answer', action: null }));
  assert.ok(!c('d-howto').ok({ next: 'action', action: { action: 'open_app', name: 'Calculator' } }));
  assert.ok(c('s-ceo').ok({ next: 'search', query: 'OpenAI CEO', action: null }));
  assert.ok(!c('a-joke').ok({ next: 'search', query: 'joke', action: null }));
  assert.ok(c('b-play').ok([{ action: 'browser_click', n: '3' }]));
  assert.ok(!c('b-play').ok([{ action: 'browser_click', n: '4' }]));
  assert.match(B.pageNote(c('b-cart')), /\[2\] button "Add to cart"/);
});

test('benchmark: score by kind and the comparison with the last run', () => {
  const s = B.score([{ id: 'a', kind: 'decide', ok: true }, { id: 'b', kind: 'decide', ok: false }, { id: 'c', kind: 'judge', ok: true }]);
  assert.deepStrictEqual(s, { passed: 2, total: 3, by: { decide: { passed: 1, total: 2 }, judge: { passed: 1, total: 1 } }, failed: ['b'] });
  assert.strictEqual(B.describe(s, { passed: 1, total: 3 }, 41000), '2 of 3 tasks (last run with this model: 1/3, +1); commands and web checks 1/2, talk not for Aeva 1/1; 41 s; failed: b');
  assert.match(B.describe(s, null, 1000), /^2 of 3 tasks; /);
});
