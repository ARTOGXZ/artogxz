'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Vad, BargeIn, Ring, Floor, rmsOf, concat } = require('../app/renderer/listen');

// Feeds a list of [rms, milliseconds] pieces and returns the events with their time.
function run(vad, pieces) {
  const events = [];
  let t = 0;
  for (const [rms, ms] of pieces) {
    for (let i = 0; i < ms / 20; i++) {
      t += 20;
      const ev = vad.push(rms);
      if (ev) events.push([ev, t]);
    }
  }
  return events;
}

test('a question is recorded from the first words until a pause', () => {
  const vad = new Vad({ floor: 0.002, endMs: 900 });
  const ev = run(vad, [[0.002, 400], [0.05, 1500], [0.002, 300], [0.06, 800], [0.002, 2000]]);
  assert.deepStrictEqual(ev.map((e) => e[0]), ['start', 'end']);
  assert.strictEqual(ev[0][1], 520); // 120 ms of speech after 400 ms of quiet
  assert.strictEqual(ev[1][1], 400 + 1500 + 300 + 800 + 900); // a short pause doesn't end it
});

test('nothing said: it gives up after the no-speech time', () => {
  const vad = new Vad({ floor: 0.002, noSpeechMs: 3000 });
  const ev = run(vad, [[0.003, 5000]]);
  assert.deepStrictEqual(ev, [['timeout', 3000]]);
});

test('a click or a cough is not a question', () => {
  const vad = new Vad({ floor: 0.002, noSpeechMs: 2000 });
  const ev = run(vad, [[0.002, 200], [0.2, 60], [0.002, 3000]]);
  assert.deepStrictEqual(ev.map((e) => e[0]), ['timeout']);
});

test('steady background noise is learned before listening, so it is not taken for speech', () => {
  const room = new Floor(0.002);
  for (let i = 0; i < 1500; i++) room.push(0.01); // a fan, for 30 s before the question
  assert.ok(room.value > 0.007, String(room.value));
  const vad = new Vad({ floor: room.value, noSpeechMs: 4000 });
  assert.deepStrictEqual(run(vad, [[0.01, 4000]]).map((e) => e[0]), ['timeout']);
  const talk = new Vad({ floor: room.value });
  assert.deepStrictEqual(run(talk, [[0.08, 400]]).map((e) => e[0]), ['start']);
});

test('after the wake word, speech is already under way and a longer pause ends it', () => {
  const vad = new Vad({ floor: 0.002, heard: true, endMs: 1300 });
  const ev = run(vad, [[0.05, 600], [0.002, 1000], [0.05, 600], [0.002, 1400]]);
  assert.deepStrictEqual(ev, [['end', 600 + 1000 + 600 + 1300]]);
});

test('a question stops at 30 seconds', () => {
  const vad = new Vad({ floor: 0.002 });
  const ev = run(vad, [[0.05, 31000]]);
  assert.deepStrictEqual(ev.map((e) => e[0]), ['start', 'end']);
  assert.strictEqual(ev[1][1], 30000);
});

test('interrupting: the voice leaking back is ignored, talking over it counts', () => {
  const b = new BargeIn();
  const floor = 0.002;
  let fired = 0;
  // Aeva's own voice leaking through at 0.015 for 3 s.
  for (let i = 0; i < 150; i++) if (b.push(0.015 + (i % 5) * 0.002, floor)) fired++;
  assert.strictEqual(fired, 0);
  // The user talks clearly louder for 400 ms.
  let at = -1;
  for (let i = 0; i < 20; i++) if (b.push(0.12, floor) && at < 0) at = (i + 1) * 20;
  assert.strictEqual(at, 300);
  // A short loud bump (a cough, 100 ms) is not enough.
  const c = new BargeIn();
  let bump = 0;
  for (let i = 0; i < 5; i++) if (c.push(0.2, floor)) bump++;
  for (let i = 0; i < 50; i++) if (c.push(0.01, floor)) bump++;
  assert.strictEqual(bump, 0);
});

test('the ring keeps the last seconds and returns them in order', () => {
  const r = new Ring(1); // 16000 samples
  for (let k = 0; k < 60; k++) r.push(new Float32Array(320).fill(k));
  assert.strictEqual(r.total, 60 * 320);
  const last = r.since(r.total - 640);
  assert.strictEqual(last.length, 640);
  assert.strictEqual(last[0], 58);
  assert.strictEqual(last[639], 59);
  const all = r.since(0); // older than kept: clipped to one second
  assert.strictEqual(all.length, 16000);
  assert.strictEqual(all[all.length - 1], 59);
});

test('helpers: loudness, joining, floor limits', () => {
  assert.ok(Math.abs(rmsOf(new Float32Array([0.5, -0.5, 0.5, -0.5])) - 0.5) < 1e-9);
  assert.deepStrictEqual([...concat([new Float32Array([1, 2]), new Float32Array([3])])], [1, 2, 3]);
  const f = new Floor(0.003);
  for (let i = 0; i < 2000; i++) f.push(0);
  assert.ok(f.value >= 0.0005);
  for (let i = 0; i < 20000; i++) f.push(1);
  assert.ok(f.value <= 0.05);
});
