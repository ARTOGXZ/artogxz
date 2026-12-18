'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { HoldUp } = require('../app/lib/holdup');

function setup() {
  const c = { t: 1000000 };
  const got = [];
  const h = new HoldUp({ report: (ms) => got.push(ms), now: () => c.t });
  const run = (n) => { for (let i = 0; i < n; i++) { c.t += 500; h.tick(); } };
  return { c, got, h, run };
}

test('hold-ups: a real one is reported once, with its length', () => {
  const { c, got, h, run } = setup();
  run(4);
  c.t += 4500; h.tick();
  run(20);
  assert.deepStrictEqual(got, [4000]);
});

test('hold-ups: the computer asleep is not one, nor the short wakes in between', () => {
  const { c, got, h, run } = setup();
  run(4);
  h.suspend();
  c.t += 126000; h.tick(); run(16); // awake for 8 s with the screen off: no resume is sent
  c.t += 222000; h.tick(); run(4);
  c.t += 60000; h.tick(); h.resume(); // the jump is seen just before "resume"
  run(20);
  assert.deepStrictEqual(got, []);
  c.t += 2500; h.tick(); run(20);
  assert.deepStrictEqual(got, [2000], 'reported again once awake');
});

test('hold-ups: a resume that arrives a moment after the jump still counts as sleep', () => {
  const { c, got, h, run } = setup();
  run(2);
  c.t += 90000; h.tick(); run(2);
  h.suspend(); h.resume(); // both delivered late
  run(20);
  assert.deepStrictEqual(got, []);
});
