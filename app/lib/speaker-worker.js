'use strict';
// Voice prints (lib/speaker.js), in a separate process: sherpa-onnx's native module computes a
// speaker embedding for a recording. A separate process, so that if the native code can't load
// or crashes, Aeva itself keeps running and voice recognition just switches off.
// Started with ELECTRON_RUN_AS_NODE=1; argv: <folder with sherpa-onnx-node> <model.onnx>

const path = require('path');

let extractor = null;
// Which build is loaded, for aeva.log when something goes wrong on a computer.
process.send({ type: 'log', text: `worker: ${process.platform}-${process.arch}, node ${process.versions.node}, napi ${process.versions.napi || '?'}` });
try {
  const sherpa = require(path.join(process.argv[2], 'sherpa-onnx-node'));
  extractor = new sherpa.SpeakerEmbeddingExtractor({ model: process.argv[3], numThreads: 2, debug: false, provider: 'cpu' });
  process.send({ type: 'ready', dim: extractor.dim });
} catch (err) {
  process.send({ type: 'error', message: String(err && err.message ? err.message : err).slice(0, 300) });
  setTimeout(() => process.exit(1), 100);
}

process.on('message', (m) => {
  if (!m || m.type !== 'embed' || !extractor) return;
  try {
    const stream = extractor.createStream();
    stream.acceptWaveform({ sampleRate: 16000, samples: Float32Array.from(m.samples) });
    stream.inputFinished();
    if (!extractor.isReady(stream)) throw new Error('the recording is too short');
    process.send({ type: 'embedding', id: m.id, v: Array.from(extractor.compute(stream)) });
  } catch (err) {
    process.send({ type: 'embedding', id: m.id, error: String(err && err.message ? err.message : err).slice(0, 200) });
  }
});
