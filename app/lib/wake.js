'use strict';
// The wake word "Aeva". A small keyword spotter (sherpa-onnx, Apache-2.0, a 3.3M-parameter
// model trained on 10,000 hours of English) listens for the name. It runs offline in a
// worker thread and only gets sound when the page's voice detector hears something.
//
// The spotter alone also fires on words that contain the same sounds ("available",
// "evaluate", "average"), so a detection is only a first step: the clip then goes to the
// main model, which is told to answer with <ignore/> if nobody was talking to Aeva.
//
// The model files are in app/lib/vendor/kws. The runtime (sherpa-onnx's WebAssembly build,
// about 16 MB) is downloaded by the drive setup into models/wake; in development it comes
// from node_modules.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const MODEL_DIR = path.join(__dirname, 'vendor', 'kws');
const RUNTIME_FILES = ['sherpa-onnx-wasm-nodejs.js', 'sherpa-onnx-wasm-nodejs.wasm', 'sherpa-onnx-kws.js']; // speech-to-text also needs sherpa-onnx-asr.js

// Ways of writing how people say the name, as the model's sub-word units. "AY-vuh" is
// AEVA, AYVA or AVA; "EE-vuh" is EVA. "Hey" in front is optional.
const SPELLINGS = [
  ['▁A', 'E', 'V', 'A'],
  ['▁A', 'Y', 'V', 'A'],
  ['▁A', 'V', 'A'],
  ['▁E', 'V', 'A'],
];

// Lower thresholds hear the name more easily, but react to more words that only sound alike.
const SENSITIVITY = { low: 0.3, normal: 0.22, high: 0.15 };

function keywordsText(sensitivity = 'normal') {
  const th = SENSITIVITY[sensitivity] || SENSITIVITY.normal;
  const lines = [];
  for (const s of SPELLINGS) {
    lines.push(`${s.join(' ')} :1.0 #${th} @AEVA`);
    lines.push(`▁HE Y ${s.join(' ')} :1.0 #${th} @AEVA`);
  }
  return `${lines.join('\n')}\n`;
}

// Where the runtime is: on the drive, or (in development) in node_modules.
function findRuntime(modelsDir) {
  const onDrive = modelsDir ? path.join(modelsDir, 'wake') : null;
  if (onDrive && RUNTIME_FILES.every((f) => fs.existsSync(path.join(onDrive, f)))) return onDrive;
  try {
    const dir = path.dirname(require.resolve('sherpa-onnx/package.json'));
    if (RUNTIME_FILES.every((f) => fs.existsSync(path.join(dir, f)))) return dir;
  } catch { /* not installed */ }
  return null;
}

function modelConfig(sensitivity) {
  const text = keywordsText(sensitivity);
  return {
    featConfig: { samplingRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: {
        encoder: path.join(MODEL_DIR, 'encoder.int8.onnx'),
        decoder: path.join(MODEL_DIR, 'decoder.int8.onnx'),
        joiner: path.join(MODEL_DIR, 'joiner.int8.onnx'),
      },
      tokens: path.join(MODEL_DIR, 'tokens.txt'),
      numThreads: 1,
      provider: 'cpu',
      debug: 0,
    },
    maxActivePaths: 4,
    numTrailingBlanks: 1,
    keywordsScore: 1.0,
    keywordsThreshold: SENSITIVITY[sensitivity] || SENSITIVITY.normal,
    keywords: '',
    keywordsBuf: text,
    keywordsBufSize: Buffer.byteLength(text),
  };
}

// Runs the spotter in a worker thread, so the app never waits for it.
class WakeWord extends EventEmitter {
  constructor({ modelsDir, log = () => {} }) {
    super();
    this.modelsDir = modelsDir;
    this.log = log;
    this.worker = null;
    this.ready = false;
    this.error = null;
    this.sensitivity = 'normal';
  }

  get available() {
    return Boolean(findRuntime(this.modelsDir));
  }

  start(sensitivity = 'normal') {
    if (this.worker && sensitivity === this.sensitivity) return;
    this.stop();
    this.sensitivity = sensitivity;
    const runtime = findRuntime(this.modelsDir);
    if (!runtime) {
      this.error = 'the wake word files are missing; run the drive setup again';
      this.emit('state', this.state());
      return;
    }
    const { Worker } = require('worker_threads');
    this.error = null;
    this.ready = false;
    const worker = new Worker(path.join(__dirname, 'wake-worker.js'), { workerData: { runtime, config: modelConfig(sensitivity) } });
    this.worker = worker;
    worker.on('message', (m) => {
      if (worker !== this.worker) return;
      if (m.type === 'ready') { this.ready = true; this.log(`[wake] listening for "Aeva" (${sensitivity})`); this.emit('state', this.state()); }
      if (m.type === 'wake') this.emit('wake', m);
      if (m.type === 'error') { this.error = m.message; this.log(`[wake] ${m.message}`); this.emit('state', this.state()); }
    });
    worker.on('error', (err) => {
      if (worker !== this.worker) return;
      this.error = err.message;
      this.ready = false;
      this.worker = null;
      this.log(`[wake] ${err.message}`);
      this.emit('state', this.state());
    });
    worker.on('exit', () => { if (worker === this.worker) { this.worker = null; this.ready = false; } });
  }

  // samples: 16 kHz mono Float32Array. at: the page's sample counter for the first sample.
  feed(samples, at) {
    if (this.worker && this.ready) this.worker.postMessage({ type: 'audio', samples, at });
  }

  // Forget what was heard (after a detection, or when the sound stops for a while).
  reset() {
    if (this.worker) this.worker.postMessage({ type: 'reset' });
  }

  stop() {
    if (this.worker) { this.worker.terminate(); this.worker = null; }
    this.ready = false;
    this.emit('state', this.state());
  }

  state() {
    return { running: Boolean(this.worker), ready: this.ready, error: this.error, available: this.available };
  }
}

module.exports = { WakeWord, keywordsText, findRuntime, modelConfig, SENSITIVITY, SPELLINGS, RUNTIME_FILES, MODEL_DIR };
