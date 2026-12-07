'use strict';
// Voice prints (lib/speaker.js), in a separate process: sherpa-onnx's native module computes a
// speaker embedding for a recording. A separate process, so that if the native code can't load
// or crashes, Aeva itself keeps running and voice recognition just switches off.
// Started with ELECTRON_RUN_AS_NODE=1; argv: <folder with sherpa-onnx-node> <model.onnx>

const fs = require('fs');
const path = require('path');

let extractor = null;
const model = process.argv[3];
// What the worker sees of the model: its name, size and first bytes (an ONNX file starts with
// byte 0x08; an HTML error page or an empty file doesn't).
let seen;
try {
  const st = fs.statSync(model);
  const head = Buffer.alloc(4);
  const fd = fs.openSync(model, 'r');
  fs.readSync(fd, head, 0, 4, 0);
  fs.closeSync(fd);
  seen = `model ${path.basename(model)}, ${st.size} bytes, starts ${head.toString('hex')}`;
} catch (err) {
  seen = `model ${model || '(none)'} can't be read: ${err.code || err.message}`;
}
// Which build is loaded, for aeva.log when something goes wrong on a computer.
process.send({ type: 'log', text: `worker: ${process.platform}-${process.arch}, node ${process.versions.node}, napi ${process.versions.napi || '?'}; ${seen}` });
let sherpa = null;
try {
  sherpa = require(path.join(process.argv[2], 'sherpa-onnx-node'));
  extractor = new sherpa.SpeakerEmbeddingExtractor({ model, numThreads: 2, debug: false, provider: 'cpu' });
  process.send({ type: 'ready', dim: extractor.dim });
} catch (err) {
  const msg = String(err && err.message ? err.message : err).slice(0, 300);
  // Once more with debug on: sherpa-onnx then prints its whole config and why it refused it
  // (to stderr or stdout, which lib/speaker.js adds to the message).
  if (sherpa) { try { new sherpa.SpeakerEmbeddingExtractor({ model, numThreads: 1, debug: true, provider: 'cpu' }); } catch { /* same error */ } }
  process.send({ type: 'error', message: `${msg} [${seen}]` });
  setTimeout(() => process.exit(1), 300);
}

process.on('message', (m) => {
  if (!m || m.type !== 'embed' || !extractor) return;
  try {
    const stream = extractor.createStream();
    stream.acceptWaveform({ sampleRate: 16000, samples: Float32Array.from(m.samples) });
    stream.inputFinished();
    if (!extractor.isReady(stream)) throw new Error('the recording is too short');
    // false: copy the result. Electron (even as plain Node) refuses buffers that point into the
    // library's own memory: "External buffers are not allowed".
    process.send({ type: 'embedding', id: m.id, v: Array.from(extractor.compute(stream, false)) });
  } catch (err) {
    process.send({ type: 'embedding', id: m.id, error: String(err && err.message ? err.message : err).slice(0, 200) });
  }
});
