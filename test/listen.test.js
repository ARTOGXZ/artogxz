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
  assert.deepStrictEqual(run(talk, [[0.01, 300], [0.08, 400]]).map((e) => e[0]), ['start']);
});

test('after the wake word, speech is already under way and a longer pause ends it', () => {
  const vad = new Vad({ floor: 0.002, heard: true, endMs: 1300 });
  const ev = run(vad, [[0.05, 600], [0.002, 1000], [0.05, 600], [0.002, 1400]]);
  assert.deepStrictEqual(ev, [['end', 600 + 1000 + 600 + 1300]]);
});

test('a question stops at 30 seconds', () => {
  const vad = new Vad({ floor: 0.002 });
  // Speech: words with short gaps between them.
  const words = [];
  for (let t = 0; t < 31000; t += 300) words.push([0.05, 240], [0.003, 60]);
  const ev = run(vad, words);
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

// Speech-like sound: words with short gaps between them, at a level.
const speech = (level, ms) => { const out = []; for (let t = 0; t < ms; t += 300) out.push([level, 240], [level / 10, 60]); return out; };

test('noise the microphone was not told about (a phone turning its gain up) is learned, not recorded', () => {
  // The detector starts with a low guess (0.003); the room is at 0.02, steady, then someone talks.
  const vad = new Vad({ noSpeechMs: 4000 });
  assert.deepStrictEqual(run(vad, [[0.02, 4000]]).map((e) => e[0]), ['timeout']);
  const talk = new Vad();
  const ev = run(talk, [[0.02, 600], ...speech(0.15, 1500), [0.02, 1500]]);
  assert.deepStrictEqual(ev.map((e) => e[0]), ['start', 'end']);
  assert.ok(ev[1][1] <= 600 + 1500 + 1000, `ends after the pause (${ev[1][1]})`);
});

test('noise that varies around its level (hiss, a fan) is not speech', () => {
  const vad = new Vad({ noSpeechMs: 6000 });
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const pieces = [];
  for (let i = 0; i < 300; i++) pieces.push([0.02 * (0.75 + rnd() * 0.5), 20]); // +-25 %
  assert.deepStrictEqual(run(vad, pieces).map((e) => e[0]), ['timeout']);
});

test('while someone talks, a fan or TV far below their voice does not keep the recording going', () => {
  const vad = new Vad({ floor: 0.002 });
  // Quiet room, a question at 0.2, then a TV at 0.015 (above the room's noise, far below the voice).
  const ev = run(vad, [[0.002, 400], ...speech(0.2, 1500), [0.015, 3000]]);
  assert.deepStrictEqual(ev.map((e) => e[0]), ['start', 'end']);
  assert.ok(ev[1][1] < 400 + 1500 + 1200, `ended at ${ev[1][1]} ms`);
});

test('clicks during the pause do not restart it; a knock alone is never a question', () => {
  const vad = new Vad({ floor: 0.002, endMs: 900 });
  const ev = run(vad, [[0.002, 400], [0.05, 1000], [0.002, 400], [0.3, 40], [0.002, 600]]);
  assert.deepStrictEqual(ev, [['start', 520], ['end', 400 + 1000 + 400 + 40 + 500]]);
  // 160 ms of something loud, then quiet: it started, but it was too short to be a question.
  const knock = new Vad({ floor: 0.002 });
  assert.deepStrictEqual(run(knock, [[0.002, 400], [0.3, 160], [0.002, 2000]]).map((e) => e[0]), ['start', 'timeout']);
});

test('interrupting through laptop speakers: her own loud voice is not taken for the user', () => {
  const floor = 0.002;
  // Her voice at the output varies between 0.1 and 0.3; 20 % of it reaches the microphone.
  const out = (i) => 0.1 + 0.2 * Math.abs(Math.sin(i / 7));
  // Without the output level, a loud leak (0.02-0.06) passes as someone talking: the old bug.
  const old = new BargeIn();
  let oldFired = 0;
  for (let i = 0; i < 150; i++) if (old.push(out(i) * 0.2, floor)) oldFired++;
  assert.ok(oldFired > 0, 'without a reference, the leak triggers');
  // With it, 3 s of her voice: nothing.
  const b = new BargeIn();
  let fired = 0;
  for (let i = 0; i < 150; i++) if (b.push(out(i) * 0.2, floor, out(i)) && ++fired) break;
  assert.strictEqual(fired, 0);
  assert.ok(Math.abs(b.coupling - 0.2) < 0.02, `learned the leak (${b.coupling})`);
  // The user talks over her (0.35 at the microphone): heard within 300 ms.
  let at = -1;
  for (let i = 0; i < 25; i++) if (b.push(0.35 + out(i) * 0.2, floor, out(i)) && at < 0) at = (i + 1) * 20;
  assert.strictEqual(at, 300);
});

test('people talking in the background (a TV) do not keep the recording going after the speaker stops', () => {
  // The speaker at 0.06 with word gaps; a TV 15 dB lower (0.011), also speech-like, all along.
  const tv = (ms) => { const out = []; for (let t = 0; t < ms; t += 200) out.push([0.016, 120], [0.004, 80]); return out; };
  const mix = [];
  for (let t = 0; t < 400; t += 200) mix.push([0.016, 120], [0.004, 80]);
  for (let t = 0; t < 2000; t += 300) mix.push([0.06, 240], [0.012, 60]);
  const vad = new Vad({ floor: 0.003 });
  const ev = run(vad, [...mix, ...tv(6000)]);
  const end = ev.find((e) => e[0] === 'end');
  assert.ok(end, `it ended (${JSON.stringify(ev)})`);
  assert.ok(end[1] - 2400 <= 1500, `within 1.5 s of the last word (${end[1] - 2400} ms)`);
});

test('a loud start (the gain control after silence) does not make the rest of the question look like background', () => {
  // Seen in the app: the first words at 0.35-0.5, the rest of the question at 0.1-0.2, with a
  // 0.7 s pause in the middle; it must end after the speech, not during it.
  const words = (level, ms) => { const out = []; for (let t = 0; t < ms; t += 300) out.push([level, 240], [level / 8, 60]); return out; };
  const vad = new Vad({ floor: 0.003 });
  // (The loud start lasted 0.7 s in the app; the first 0.8 s of speech isn't used for the level.)
  const ev = run(vad, [[0.001, 1000], ...words(0.45, 600), ...words(0.15, 900), [0.002, 700], ...words(0.12, 1200), [0.001, 2000]]);
  const speechEnd = 1000 + 600 + 900 + 700 + 1200;
  const end = ev.find((e) => e[0] === 'end');
  assert.ok(end && end[1] >= speechEnd, `ended after the speech (${end && end[1]} >= ${speechEnd})`);
});

test('voice: a last piece with only a breath or room noise is left out; a real last phrase is kept', () => {
  const { peakOf, weakPiece, RATE } = require('../app/renderer/listen');
  const tone = (secs, amp) => Float32Array.from({ length: Math.round(secs * RATE) }, (_, i) => amp * Math.sin(i / 5));
  const speech = tone(1, 0.3);
  const loudest = peakOf(speech);
  assert.ok(weakPiece(tone(0.6, 0.03), loudest), 'a breath at a tenth of the voice');
  assert.ok(!weakPiece(tone(0.6, 0.2), loudest), 'a quieter last word is still speech');
  assert.ok(!weakPiece(tone(0.6, 0.03), 0), 'nothing to compare with: kept');
});

test('voice: filler words speech-to-text invents at the end', () => {
  const { isFillerPiece } = require('../app/renderer/speech');
  for (const t of ['You know.', 'So much.', 'Yeah.', 'Thank you.', 'Okay', 'Hmm.']) assert.ok(isFillerPiece(t), t);
  for (const t of ['the designs', 'in Figma', 'You know what, open Safari', 'thank you, open Notes']) assert.ok(!isFillerPiece(t), t);
});

test('talking over her: what set it off is kept for the log', () => {
  const b = new BargeIn({ needMs: 60 });
  let fired = false;
  for (let i = 0; i < 10 && !fired; i++) fired = b.push(0.2, 0.004, null);
  assert.ok(fired);
  assert.strictEqual(b.lastFire.rms, 0.2);
  assert.ok(b.lastFire.th > 0 && b.lastFire.floor === 0.004);
});
