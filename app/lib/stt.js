'use strict';
// Speech-to-text: writes down spoken questions, offline. Moonshine tiny (Useful Sensors,
// MIT, 27M parameters, English) run by sherpa-onnx's WebAssembly build (the same runtime
// as the wake word) in a worker thread.
//
// What the text is used for:
//  - the chat shows what you said, and later questions keep it (older recordings are not
//    sent again, so without it the model would forget what was asked);
//  - models that can't hear (Basic mode) get the question as text, so voice works there too.
// Models that can hear still get the recording as well: they hear names and tone that the
// transcript may get wrong.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { findRuntime } = require('./wake');

const MODEL_FILES = ['preprocess.onnx', 'encode.int8.onnx', 'uncached_decode.int8.onnx', 'cached_decode.int8.onnx', 'tokens.txt'];
const MAX_SECONDS = 30;

// models/stt on the drive, or a folder given for tests.
function findModel(modelsDir, env = process.env) {
  for (const dir of [env.PORTABLE_AI_STT_DIR, modelsDir && path.join(modelsDir, 'stt')].filter(Boolean)) {
    if (MODEL_FILES.every((f) => fs.existsSync(path.join(dir, f)))) return dir;
  }
  return null;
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
  constructor({ modelsDir, log = () => {} }) {
    super();
    this.modelsDir = modelsDir;
    this.log = log;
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
    return { available: this.available, ready: this.ready, error: this.error };
  }

  start() {
    if (this.ready) return Promise.resolve(true);
    if (this.starting) return this.starting;
    const model = findModel(this.modelsDir);
    const runtime = findRuntime(this.modelsDir);
    if (!model || !hasAsrRuntime(runtime)) {
      this.error = 'the speech-to-text files are missing; run the drive setup again';
      this.emit('state', this.state());
      return Promise.resolve(false);
    }
    const { Worker } = require('worker_threads');
    this.starting = new Promise((resolve) => {
      const worker = new Worker(path.join(__dirname, 'stt-worker.js'), { workerData: { runtime, model } });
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
          this.log('[stt] speech-to-text is ready');
          this.emit('state', this.state());
          resolve(true);
        } else if (m.type === 'text' || m.type === 'failed') {
          const w = this.waiting.get(m.id);
          if (!w) return;
          clearTimeout(w.timer);
          this.waiting.delete(m.id);
          if (m.type === 'text') w.resolve(m.text);
          else w.reject(new Error(m.message));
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

  stop() {
    if (this.worker) { const w = this.worker; this.worker = null; w.terminate(); }
    this.ready = false;
  }
}

module.exports = { Transcriber, findModel, hasAsrRuntime, trimSilence, MODEL_FILES };
