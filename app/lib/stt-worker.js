'use strict';
// Worker thread for speech-to-text (see stt.js): one recording at a time, in order.

const path = require('path');
const { parentPort, workerData } = require('worker_threads');

try {
  const wasm = {};
  require(path.join(workerData.runtime, 'sherpa-onnx-wasm-nodejs.js'))(wasm);
  const asr = require(path.join(workerData.runtime, 'sherpa-onnx-asr.js'));
  const M = workerData.model;
  const model = workerData.kind === 'accurate'
    ? {
      // Parakeet TDT 0.6B v2 (NVIDIA NeMo transducer)
      transducer: { encoder: path.join(M, 'encoder.int8.onnx'), decoder: path.join(M, 'decoder.int8.onnx'), joiner: path.join(M, 'joiner.int8.onnx') },
      modelType: 'nemo_transducer',
    }
    : {
      moonshine: {
        preprocessor: path.join(M, 'preprocess.onnx'),
        encoder: path.join(M, 'encode.int8.onnx'),
        uncachedDecoder: path.join(M, 'uncached_decode.int8.onnx'),
        cachedDecoder: path.join(M, 'cached_decode.int8.onnx'),
      },
    };
  const recognizer = new asr.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      ...model,
      tokens: path.join(M, 'tokens.txt'),
      numThreads: 1, // the WebAssembly build runs on one thread
      provider: 'cpu',
      debug: 0,
    },
  }, wasm);

  parentPort.on('message', (m) => {
    if (m.type !== 'transcribe') return;
    let stream = null;
    try {
      stream = recognizer.createStream();
      stream.acceptWaveform(16000, m.samples instanceof Float32Array ? m.samples : new Float32Array(m.samples));
      recognizer.decode(stream);
      const text = String(recognizer.getResult(stream).text || '').trim();
      parentPort.postMessage({ type: 'text', id: m.id, text });
    } catch (err) {
      parentPort.postMessage({ type: 'failed', id: m.id, message: err.message });
    } finally {
      if (stream) stream.free();
    }
  });
  parentPort.postMessage({ type: 'ready' });
} catch (err) {
  parentPort.postMessage({ type: 'error', message: `Speech-to-text could not start: ${err.message}` });
}
