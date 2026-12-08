'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { WakeWord, keywordsText, findRuntime, SENSITIVITY } = require('../app/lib/wake');

// Test clips: Piper TTS voices (en_US lessac), 16 kHz mono.
function readWav(file) {
  const b = fs.readFileSync(path.join(__dirname, 'fixtures', file));
  const n = b.readUInt32LE(40) / 2;
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = b.readInt16LE(44 + i * 2) / 32768;
  return s;
}

async function listen(file, sensitivity = 'normal', cut = null) {
  const w = new WakeWord({ modelsDir: null });
  const hits = [];
  w.on('wake', (m) => hits.push(m));
  await new Promise((resolve, reject) => {
    w.on('state', (s) => { if (s.ready) resolve(); if (s.error) reject(new Error(s.error)); });
    w.start(sensitivity);
  });
  let samples = readWav(file);
  if (cut) samples = cut(samples);
  for (let i = 0; i < samples.length; i += 1600) w.feed(samples.slice(i, i + 1600), 50000 + i);
  w.feed(new Float32Array(16000), 50000 + samples.length); // a second of quiet lets the last words finish
  await new Promise((r) => setTimeout(r, 1500));
  w.stop();
  return hits;
}

test('the keywords cover "Aeva", "Ava", "Eva" with and without "hey"', () => {
  const text = keywordsText('normal');
  const lines = text.trim().split('\n');
  assert.strictEqual(lines.length, 8);
  assert.ok(lines.every((l) => l.endsWith('@AEVA') && l.includes(`#${SENSITIVITY.normal}`)));
  assert.ok(text.includes('▁A E V A :'));
  assert.ok(text.includes('▁HE Y ▁E V A :'));
  assert.ok(keywordsText('high').includes(`#${SENSITIVITY.high} `));
  assert.ok(keywordsText('nonsense').includes(`#${SENSITIVITY.normal} `));
});

test('the wake word runtime is found (node_modules in development)', () => {
  assert.ok(findRuntime(null));
  assert.strictEqual(new WakeWord({ modelsDir: '/nowhere' }).available, true);
});

test('hears "Hey Eva" and reports where in the sound the name started', async () => {
  const hits = await listen('wake-hey-eva.wav');
  assert.strictEqual(hits.length, 1);
  assert.strictEqual(hits[0].keyword, 'AEVA');
  // The clip has half a second of quiet, then "Hey Eva": the name starts after that.
  assert.ok(hits[0].at >= 50000 + 0.4 * 16000 && hits[0].at < 50000 + 2 * 16000, `at ${hits[0].at}`);
  assert.ok(hits[0].heardAt >= hits[0].at);
});

test('stays quiet for an ordinary sentence', async () => {
  const hits = await listen('no-wake.wav');
  assert.deepStrictEqual(hits, []);
});

test('the runtime on the drive is preferred over node_modules', () => {
  const os = require('os');
  const models = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-wake-'));
  fs.mkdirSync(path.join(models, 'wake'));
  for (const f of require('../app/lib/wake').RUNTIME_FILES) fs.writeFileSync(path.join(models, 'wake', f), '');
  assert.strictEqual(findRuntime(models), path.join(models, 'wake'));
  fs.rmSync(path.join(models, 'wake', 'sherpa-onnx-kws.js'));
  assert.notStrictEqual(findRuntime(models), path.join(models, 'wake')); // incomplete: not used
  fs.rmSync(models, { recursive: true, force: true });
});

test('hears the name on its own, without "hey" (the same recording with "Hey" cut off)', async () => {
  // In the clip, "Hey" is 0.56–0.78 s and the name 0.79–1.15 s (measured from its loudness).
  // Cut at 0.8 s, with half a second of quiet in front, it is the name alone.
  const hits = await listen('wake-hey-eva.wav', 'normal', (s) => {
    const name = s.slice(Math.round(0.8 * 16000));
    const out = new Float32Array(8000 + name.length);
    out.set(name, 8000);
    return out;
  });
  assert.strictEqual(hits.length, 1, `heard ${hits.length} times`);
  assert.deepStrictEqual(hits[0].tokens.map((t) => t.trim()).filter(Boolean), ['E', 'V', 'A'], 'matched without "hey"');
});
