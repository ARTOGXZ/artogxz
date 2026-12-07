'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const { SpeakerId, calibrate, cosine, norm } = require('../app/lib/speaker');

const tone = (div, secs = 2.5, amp = 0.3) => Float32Array.from({ length: Math.round(16000 * secs) }, (_, i) => Math.sin(i / div) * amp);
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-spk-'));
  fs.mkdirSync(path.join(dir, 'sherpa-onnx-node'));
  fs.writeFileSync(path.join(dir, 'model.onnx'), 'x');
  const data = new Map();
  const store = { get: (k) => data.get(k), set: (k, v) => (v == null ? data.delete(k) : data.set(k, v)) };
  const worker = path.join(__dirname, 'fixtures', 'mock-speaker-worker.js');
  const s = new SpeakerId({ dir, store, allowSmall: true, spawn: (_script, args) => fork(worker, args, { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }) });
  return { s, data };
}

test('voice print: the bar comes from how alike the enrolment recordings were', () => {
  assert.strictEqual(calibrate([0.8, 0.75, 0.7]), 0.55);
  assert.strictEqual(calibrate([0.95, 0.9]), 0.6, 'never above 0.6');
  assert.strictEqual(calibrate([0.4]), 0.3, 'never below 0.3');
  assert.strictEqual(calibrate([]), 0.45);
  assert.ok(Math.abs(cosine(norm([1, 2, 3]), norm([1, 2, 3])) - 1) < 1e-9);
});

test('voice print: learned from three recordings, then the same voice matches and another does not', async () => {
  const { s, data } = setup();
  try {
    assert.strictEqual(s.state().installed, true);
    assert.deepStrictEqual(await s.verify(tone(8)), { enrolled: false, match: true, score: null }, 'not set up: nothing is blocked');
    const r = await s.enroll([tone(8), tone(8.1), tone(7.9)]);
    assert.strictEqual(r.enrolled, true);
    assert.ok(data.get('voiceprint').v.length === 8, 'kept in the store (encrypted in the app)');
    const same = await s.verify(tone(8.05));
    const other = await s.verify(tone(3));
    assert.strictEqual(same.match, true, JSON.stringify(same));
    assert.strictEqual(other.match, false, JSON.stringify(other));
    s.forget();
    assert.strictEqual(s.state().enrolled, false);
  } finally { s.stop(); }
});

test('voice print: too few or too short recordings, and recordings of different people, are refused', async () => {
  const { s } = setup();
  try {
    await assert.rejects(s.enroll([tone(8), tone(8)]), /all three sentences/);
    await assert.rejects(s.enroll([tone(8, 0.5), tone(8), tone(8)]), /all three sentences/);
    await assert.rejects(s.enroll([tone(8), tone(3), tone(15)]), /didn't sound like the same person/);
  } finally { s.stop(); }
});

test('voice print: when the native part can\'t load, it says why and blocks nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-spk-'));
  fs.mkdirSync(path.join(dir, 'sherpa-onnx-node'));
  fs.writeFileSync(path.join(dir, 'model.onnx'), 'x');
  const s = new SpeakerId({ dir, allowSmall: true, store: { get: () => null, set: () => {} }, spawn: (script, args) => fork(path.join(__dirname, '..', 'app', 'lib', 'speaker-worker.js'), args, { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }) });
  assert.strictEqual(await s.start(), false);
  assert.match(s.state().error, /Cannot find module|sherpa-onnx/);
  const missing = new SpeakerId({ dir: path.join(dir, 'nope'), store: { get: () => null, set: () => {} }, spawn: () => { throw new Error('should not start'); } });
  assert.strictEqual(missing.state().installed, false);
});

test('voice print: the quiet before and after the speech is cut off', () => {
  const { trimSilence } = require('../app/lib/speaker');
  const s = new Float32Array(16000 * 5);
  for (let i = 16000; i < 16000 * 3.5; i++) s[i] = Math.sin(i / 8) * 0.3;
  for (let i = 0; i < 16000; i++) s[i] = (Math.random() - 0.5) * 0.004;
  const t = trimSilence(s);
  assert.ok(t.length < s.length && t.length >= 16000 * 2.5 && t.length <= 16000 * 2.7, `${t.length / 16000} s`);
  const short = Float32Array.from({ length: 16000 * 2 }, (_, i) => (i > 16000 && i < 20000 ? 0.3 : 0.001));
  assert.strictEqual(trimSilence(short), short, 'too little left: nothing is cut');
});

test('voice print: the macOS "._" file on an exFAT drive is never taken for the model (the Mac bug)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-spk-'));
  fs.mkdirSync(path.join(dir, 'sherpa-onnx-node'));
  const name = 'wespeaker_en_voxceleb_CAM++.onnx';
  fs.writeFileSync(path.join(dir, `._${name}`), Buffer.alloc(4096)); // what macOS writes on exFAT
  const only = new SpeakerId({ dir, store: { get: () => null, set: () => {} }, spawn: () => null, modelFile: name });
  assert.strictEqual(only.modelPath(), '', 'only the "._" file: no model');
  assert.strictEqual(only.state().installed, false);
  fs.writeFileSync(path.join(dir, name), Buffer.alloc(2 * 1024 * 1024));
  assert.strictEqual(path.basename(only.modelPath()), name, 'by its catalog name');
  const any = new SpeakerId({ dir, store: { get: () => null, set: () => {} }, spawn: () => null });
  assert.strictEqual(path.basename(any.modelPath()), name, 'without the name: the largest real .onnx');
});

test('a model file cut short or changed is named plainly, before the native code says "check your config"', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spk-model-'));
  fs.mkdirSync(path.join(dir, 'sherpa-onnx-node'));
  const body = Buffer.alloc(2 * 1024 * 1024, 8);
  fs.writeFileSync(path.join(dir, 'm.onnx'), body.subarray(0, 1536 * 1024));
  const sha = require('crypto').createHash('sha256').update(body).digest('hex');
  let spawned = false;
  const s = new SpeakerId({ dir, modelFile: 'm.onnx', modelSize: body.length, modelSha256: sha, store: { get: () => null, set: () => {} }, spawn: () => { spawned = true; throw new Error('no'); } });
  assert.match(s.checkModel(), /incomplete \(1\.5 MB, should be 2\.0 MB\)/);
  assert.strictEqual(await s.start(), false);
  assert.strictEqual(spawned, false);
  assert.match(s.state().error, /incomplete/);
  const changed = Buffer.from(body); changed[5] = 1;
  fs.writeFileSync(path.join(dir, 'm.onnx'), changed);
  assert.strictEqual(s.checkModel(), '');
  assert.match(s.checkModel({ full: true }), /damaged/);
  fs.writeFileSync(path.join(dir, 'm.onnx'), body);
  assert.strictEqual(s.checkModel({ full: true }), '');
});

test('the real worker asks the native module for a copied result (Electron refuses external buffers)', async () => {
  const { fork } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spk-ext-'));
  const mod = path.join(dir, 'sherpa-onnx-node');
  fs.mkdirSync(mod);
  // A stand-in with the same API as sherpa-onnx-node 2.0.3, failing as it does under Electron.
  fs.writeFileSync(path.join(mod, 'index.js'), `
    class SpeakerEmbeddingExtractor {
      constructor() { this.dim = 4; }
      createStream() { return { acceptWaveform() {}, inputFinished() {} }; }
      isReady() { return true; }
      compute(_s, enableExternalBuffer = true) {
        if (enableExternalBuffer) throw new Error('External buffers are not allowed');
        return Float32Array.from([1, 2, 3, 4]);
      }
    }
    module.exports = { SpeakerEmbeddingExtractor };`);
  fs.writeFileSync(path.join(dir, 'm.onnx'), Buffer.alloc(2048, 8));
  const s = new SpeakerId({ dir, modelFile: 'm.onnx', allowSmall: true, store: { get: () => null, set: () => {} },
    spawn: (script, args) => fork(script, args, { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }) });
  try {
    const v = await s.embed(Float32Array.from({ length: 32000 }, (_, i) => Math.sin(i / 8) * 0.2));
    assert.strictEqual(v.length, 4);
  } finally { s.stop && s.stop(); }
});
