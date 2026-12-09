'use strict';
// Speech-to-text: writes down spoken questions, offline, run by sherpa-onnx's WebAssembly
// build (the same runtime as the wake word) in a worker thread. Two models (both English):
//  - accurate: Parakeet TDT 0.6B v2 (NVIDIA, CC-BY-4.0, 661 MB), in models/stt-parakeet.
//    On accented, conversational speech it got about 2.5 times fewer words wrong than
//    Moonshine tiny (Indian English: 17 % against 42 %), and is about 4 times slower;
//  - fast: Moonshine tiny (Useful Sensors, MIT, 123 MB), in models/stt.
// Settings → Voice chooses when both are on the drive; "accurate" is the default.
//
// What the text is used for:
//  - the chat shows what you said, and later questions keep it (older recordings are not
//    sent again, so without it the model would forget what was asked);
//  - a recording with no words in it (noise) is not sent at all;
//  - models that can't hear (Basic mode) get the question as text, so voice works there too.
// Models that can hear still get the recording as well: they hear names and tone that the
// transcript may get wrong.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { findRuntime } = require('./wake');

const MODEL_FILES = ['preprocess.onnx', 'encode.int8.onnx', 'uncached_decode.int8.onnx', 'cached_decode.int8.onnx', 'tokens.txt'];
const PARAKEET_FILES = ['encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt'];
const KINDS = {
  accurate: { folder: 'stt-parakeet', files: PARAKEET_FILES, name: 'Parakeet TDT 0.6B, accurate' },
  fast: { folder: 'stt', files: MODEL_FILES, name: 'Moonshine tiny, fast' },
};
const MAX_SECONDS = 30;

// Which kind of model a folder holds, or null.
function kindOf(dir) {
  for (const [kind, k] of Object.entries(KINDS)) if (k.files.every((f) => fs.existsSync(path.join(dir, f)))) return kind;
  return null;
}

// The models on the drive (or in the folder given for tests): { accurate?: dir, fast?: dir }.
function findModels(modelsDir, env = process.env) {
  const out = {};
  if (env.PORTABLE_AI_STT_DIR) { const k = kindOf(env.PORTABLE_AI_STT_DIR); if (k) out[k] = env.PORTABLE_AI_STT_DIR; }
  for (const [kind, k] of Object.entries(KINDS)) {
    const dir = modelsDir && path.join(modelsDir, k.folder);
    if (!out[kind] && dir && kindOf(dir) === kind) out[kind] = dir;
  }
  return out;
}

// The model to use: the one preferred if it is there, else the other. { kind, dir } or null.
function pickModel(modelsDir, prefer = 'accurate', env = process.env) {
  const found = findModels(modelsDir, env);
  const kind = found[prefer] ? prefer : Object.keys(KINDS).find((k) => found[k]);
  return kind ? { kind, dir: found[kind] } : null;
}

// Kept for the tests and the self-test: the folder of the model that would be used.
function findModel(modelsDir, env = process.env) {
  const m = pickModel(modelsDir, 'accurate', env);
  return m ? m.dir : null;
}

function hasAsrRuntime(dir) {
  return Boolean(dir && fs.existsSync(path.join(dir, 'sherpa-onnx-asr.js')));
}

// Cuts quiet from the start and end, keeping a quarter second around the speech. The model
// returns nothing for some recordings that start with a long silence (found with a test
// recording that began with 1.5 s of digital silence), and shorter audio is quicker.
function trimSilence(samples, rate = 16000) {
  const frame = Math.round(rate * 0.02);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const th = Math.max(0.003, peak * 0.05);
  const loud = (k) => {
    let e = 0;
    for (let i = k; i < k + frame && i < samples.length; i++) e += samples[i] * samples[i];
    return Math.sqrt(e / frame) > th;
  };
  let first = -1;
  let last = -1;
  for (let k = 0; k < samples.length; k += frame) if (loud(k)) { if (first < 0) first = k; last = k + frame; }
  if (first < 0) return samples.subarray(0, 0);
  const pad = Math.round(rate * 0.25);
  return samples.subarray(Math.max(0, first - pad), Math.min(samples.length, last + pad));
}

class Transcriber extends EventEmitter {
  // prefer(): 'accurate' or 'fast' (Settings → Voice, and whether the accurate one fits).
  // idleMs: unloaded after this long unused (Parakeet holds about 1 GB); it loads again when
  // listening starts (main.js, stt:warm) or at the next recording.
  constructor({ modelsDir, log = () => {}, prefer = () => 'accurate', idleMs = 3 * 60 * 1000 }) {
    super();
    this.modelsDir = modelsDir;
    this.log = log;
    this.prefer = prefer;
    this.idleMs = idleMs;
    this.idleTimer = null;
    this.kind = null; // the model running now
    this.worker = null;
    this.ready = false;
    this.error = null;
    this.waiting = new Map(); // id -> { resolve, reject, timer }
    this.nextId = 1;
    this.starting = null;
  }

  get available() {
    const runtime = findRuntime(this.modelsDir);
    return Boolean(findModel(this.modelsDir) && hasAsrRuntime(runtime));
  }

  state() {
    const found = findModels(this.modelsDir);
    const m = pickModel(this.modelsDir, this.prefer());
    return { available: this.available, ready: this.ready, error: this.error, model: m ? KINDS[m.kind].name : null, kind: m ? m.kind : null, kinds: Object.keys(found) };
  }

  // The choice in Settings changed: the next recording uses the other model.
  reload() {
    const m = pickModel(this.modelsDir, this.prefer());
    if (this.kind && m && m.kind !== this.kind) { this.stop(); this.emit('state', this.state()); }
  }

  start() {
    if (this.ready) return Promise.resolve(true);
    if (this.starting) return this.starting;
    const picked = pickModel(this.modelsDir, this.prefer());
    const model = picked && picked.dir;
    const runtime = findRuntime(this.modelsDir);
    if (!model || !hasAsrRuntime(runtime)) {
      this.error = 'the speech-to-text files are missing; run the drive setup again';
      this.emit('state', this.state());
      return Promise.resolve(false);
    }
    const { Worker } = require('worker_threads');
    this.starting = new Promise((resolve) => {
      const worker = new Worker(path.join(__dirname, 'stt-worker.js'), { workerData: { runtime, model, kind: picked.kind } });
      this.kind = picked.kind;
      this.worker = worker;
      const fail = (message) => {
        this.error = message;
        this.ready = false;
        if (this.worker === worker) this.worker = null;
        for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(new Error(message)); }
        this.waiting.clear();
        this.log(`[stt] ${message}`);
        this.emit('state', this.state());
        resolve(false);
      };
      worker.on('message', (m) => {
        if (m.type === 'ready') {
          this.ready = true;
          this.error = null;
          this.log(`[stt] speech-to-text is ready (${KINDS[this.kind].name})`);
          this.touch();
          this.emit('state', this.state());
          resolve(true);
        } else if (m.type === 'text' || m.type === 'failed') {
          const w = this.waiting.get(m.id);
          if (!w) return;
          clearTimeout(w.timer);
          this.waiting.delete(m.id);
          if (m.type === 'text') w.resolve(m.text);
          else w.reject(new Error(m.message));
          this.touch();
        } else if (m.type === 'error') {
          fail(m.message);
          worker.terminate();
        }
      });
      worker.on('error', (err) => fail(err.message));
      worker.on('exit', () => { if (this.worker === worker) fail('speech-to-text stopped'); });
    }).finally(() => { this.starting = null; });
    return this.starting;
  }

  // samples: 16 kHz mono Float32Array. Resolves with the text ('' for silence).
  async transcribe(samples) {
    if (!(await this.start())) throw new Error(this.error || 'speech-to-text is not available');
    const s = samples instanceof Float32Array ? samples : Float32Array.from(samples);
    const speech = trimSilence(s);
    if (speech.length < 16000 * 0.2) return ''; // nothing said
    const clipped = speech.length > MAX_SECONDS * 16000 ? speech.subarray(0, MAX_SECONDS * 16000) : speech;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('speech-to-text took too long')); }, 30000);
      this.waiting.set(id, { resolve, reject, timer });
      this.worker.postMessage({ type: 'transcribe', id, samples: clipped });
    });
  }

  // Used now: unloaded after idleMs more without use.
  touch() {
    clearTimeout(this.idleTimer);
    if (!this.idleMs) return;
    this.idleTimer = setTimeout(() => {
      if (!this.worker || this.waiting.size) return;
      this.log(`[stt] unloaded after ${Math.round(this.idleMs / 60000)} minutes unused, to free memory (it loads again when you speak)`);
      this.stop();
      this.emit('state', this.state());
    }, this.idleMs);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  stop() {
    clearTimeout(this.idleTimer);
    if (this.worker) { const w = this.worker; this.worker = null; w.terminate(); }
    this.ready = false;
    this.kind = null;
  }
}

// Whether the accurate model (Parakeet, about 1 GB in use) fits next to the AI model: what is left
// after the model and the rest (the system, Aeva's windows, the voice, the browser, other apps).
const STT_ACCURATE_GB = 1.1;
const SYSTEM_GB = 6;
function accurateFits({ totalGB, modelGB }) {
  return Number(totalGB) - (Number(modelGB) || 0) - SYSTEM_GB >= STT_ACCURATE_GB;
}

module.exports = { accurateFits, STT_ACCURATE_GB, SYSTEM_GB, Transcriber, findModel, findModels, pickModel, hasAsrRuntime, trimSilence, MODEL_FILES, PARAKEET_FILES, KINDS };
