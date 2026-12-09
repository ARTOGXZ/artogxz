'use strict';
// The model (123 MB) isn't in the repository. Point PORTABLE_AI_STT_DIR at a folder with
// the Moonshine tiny files to run the transcription test; without it, it is skipped.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transcriber, findModel, findModels, pickModel, trimSilence, MODEL_FILES, PARAKEET_FILES } = require('../app/lib/stt');

function readWav(file) {
  const b = fs.readFileSync(path.join(__dirname, 'fixtures', file));
  const n = b.readUInt32LE(40) / 2;
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = b.readInt16LE(44 + i * 2) / 32768;
  return s;
}

test('the model is found on the drive, or in the folder given for tests', () => {
  const models = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-stt-'));
  assert.strictEqual(findModel(models, {}), null);
  fs.mkdirSync(path.join(models, 'stt'));
  for (const f of MODEL_FILES) fs.writeFileSync(path.join(models, 'stt', f), '');
  assert.strictEqual(findModel(models, {}), path.join(models, 'stt'));
  assert.strictEqual(findModel(null, { PORTABLE_AI_STT_DIR: path.join(models, 'stt') }), path.join(models, 'stt'));
  fs.rmSync(models, { recursive: true, force: true });
});

test('two models: the accurate one (Parakeet) is used when it is there, unless "fast" is chosen', () => {
  const models = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-stt-'));
  fs.mkdirSync(path.join(models, 'stt'));
  for (const f of MODEL_FILES) fs.writeFileSync(path.join(models, 'stt', f), '');
  // Only Moonshine tiny (a drive made before): it is used whatever is chosen.
  assert.deepStrictEqual(pickModel(models, 'accurate', {}), { kind: 'fast', dir: path.join(models, 'stt') });
  fs.mkdirSync(path.join(models, 'stt-parakeet'));
  for (const f of PARAKEET_FILES) fs.writeFileSync(path.join(models, 'stt-parakeet', f), '');
  assert.deepStrictEqual(Object.keys(findModels(models, {})).sort(), ['accurate', 'fast']);
  assert.deepStrictEqual(pickModel(models, 'accurate', {}), { kind: 'accurate', dir: path.join(models, 'stt-parakeet') });
  assert.deepStrictEqual(pickModel(models, 'fast', {}), { kind: 'fast', dir: path.join(models, 'stt') });
  // A half-copied model (a file missing) doesn't count.
  fs.rmSync(path.join(models, 'stt-parakeet', 'joiner.int8.onnx'));
  assert.deepStrictEqual(pickModel(models, 'accurate', {}), { kind: 'fast', dir: path.join(models, 'stt') });
  fs.rmSync(models, { recursive: true, force: true });
});

test('without the files, it says what is missing instead of failing later', async () => {
  const t = new Transcriber({ modelsDir: '/nowhere' });
  const saved = process.env.PORTABLE_AI_STT_DIR;
  delete process.env.PORTABLE_AI_STT_DIR;
  try {
    assert.strictEqual(t.available, false);
    await assert.rejects(t.transcribe(new Float32Array(16000)), /missing/);
  } finally {
    if (saved) process.env.PORTABLE_AI_STT_DIR = saved;
  }
});

test('quiet edges are cut, a quarter second is kept around the speech', () => {
  const s = new Float32Array(16000 * 5);
  for (let i = 16000 * 2; i < 16000 * 3; i++) s[i] = Math.sin(i / 5) * 0.3; // speech from 2 s to 3 s
  const t = trimSilence(s);
  assert.ok(Math.abs(t.length / 16000 - 1.5) < 0.05, String(t.length / 16000));
  assert.strictEqual(trimSilence(new Float32Array(16000)).length, 0);
  const noisy = Float32Array.from({ length: 16000 * 3 }, (_, i) => (i > 16000 && i < 32000 ? Math.sin(i / 5) * 0.3 : (Math.random() - 0.5) * 0.002));
  assert.ok(trimSilence(noisy).length < 16000 * 1.6);
});

test('a recording that starts with a long digital silence is still written down', { skip: !process.env.PORTABLE_AI_STT_DIR && 'set PORTABLE_AI_STT_DIR to run it' }, async () => {
  const t = new Transcriber({ modelsDir: null });
  test.after(() => t.stop());
  const clip = readWav('no-wake.wav');
  const padded = new Float32Array(16000 * 2 + clip.length);
  padded.set(clip, 16000 * 2);
  assert.match((await t.transcribe(padded)).toLowerCase(), /great day/);
});

test('writes down a spoken sentence', { skip: !process.env.PORTABLE_AI_STT_DIR && 'set PORTABLE_AI_STT_DIR to run it' }, async () => {
  const t = new Transcriber({ modelsDir: null });
  t.on('state', () => {});
  test.after(() => t.stop()); // a failed check must not leave the worker running
  const text = await t.transcribe(readWav('no-wake.wav'));
  assert.match(text.toLowerCase(), /have a great day,? and see you next week/);
  const quiet = await t.transcribe(new Float32Array(16000));
  assert.ok(quiet.length < 10, JSON.stringify(quiet));
  const two = await Promise.all([t.transcribe(readWav('wake-hey-eva.wav')), t.transcribe(readWav('no-wake.wav'))]);
  assert.match(two[0].toLowerCase(), /a timer for (10|ten) minutes/); // it heard "said a timer": the kind of slip to expect
  assert.match(two[1].toLowerCase(), /great day/);
  t.stop();
});

test('stt: the accurate model only when it fits next to the AI model', () => {
  const { accurateFits } = require('../app/lib/stt');
  assert.strictEqual(accurateFits({ totalGB: 16, modelGB: 9 }), false, '16 GB with the 12B: no');
  assert.strictEqual(accurateFits({ totalGB: 16, modelGB: 6 }), true, '16 GB with E4B: yes');
  assert.strictEqual(accurateFits({ totalGB: 8, modelGB: 4 }), false, '8 GB: no');
  assert.strictEqual(accurateFits({ totalGB: 32, modelGB: 17 }), true, '32 GB with the 26B: yes');
});

test('stt: unloaded after the idle time unused, not while a recording is being written down', async () => {
  const { Transcriber } = require('../app/lib/stt');
  const logs = [];
  const t = new Transcriber({ modelsDir: '/nowhere', idleMs: 40, log: (m) => logs.push(m) });
  let terminated = 0;
  t.worker = { terminate: () => { terminated++; } };
  t.ready = true;
  t.waiting.set(1, {});
  t.touch();
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(terminated, 0, 'busy: kept');
  t.waiting.clear();
  t.touch();
  await new Promise((r) => setTimeout(r, 80));
  assert.strictEqual(terminated, 1);
  assert.strictEqual(t.ready, false);
  assert.match(logs.join('\n'), /unloaded after/);
});
