'use strict';
// Worker thread for the wake word: feeds sound to the keyword spotter and reports each
// time it hears the name. See wake.js.

const path = require('path');
const { parentPort, workerData } = require('worker_threads');

try {
  const wasm = {};
  // Emscripten attaches the exports to the object it is given, synchronously.
  require(path.join(workerData.runtime, 'sherpa-onnx-wasm-nodejs.js'))(wasm);
  const { createKws } = require(path.join(workerData.runtime, 'sherpa-onnx-kws.js'));
  const kws = createKws(wasm, workerData.config);
  let stream = kws.createStream();
  let fed = 0;      // samples given to the current stream
  let base = 0;     // the page's sample counter at the start of the current stream

  parentPort.on('message', (m) => {
    if (m.type === 'reset') {
      stream.free();
      stream = kws.createStream();
      fed = 0;
      return;
    }
    if (m.type !== 'audio') return;
    const samples = m.samples instanceof Float32Array ? m.samples : new Float32Array(m.samples);
    if (fed === 0) base = m.at || 0;
    stream.acceptWaveform(16000, samples);
    fed += samples.length;
    while (kws.isReady(stream)) {
      kws.decode(stream);
      const r = kws.getResult(stream);
      if (r.keyword) {
        // timestamps: seconds from the start of the stream, for each sub-word of the keyword.
        const first = r.timestamps && r.timestamps.length ? r.timestamps[0] : fed / 16000;
        parentPort.postMessage({ type: 'wake', keyword: r.keyword, tokens: r.tokens, at: base + Math.round(first * 16000), heardAt: base + fed });
        kws.reset(stream);
      }
    }
  });
  parentPort.postMessage({ type: 'ready' });
} catch (err) {
  parentPort.postMessage({ type: 'error', message: `The wake word could not start: ${err.message}` });
}
