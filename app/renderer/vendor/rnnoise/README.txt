RNNoise noise suppression (Xiph.Org, BSD-3-Clause), compiled to WebAssembly by Jitsi.
Source: npm package @jitsi/rnnoise-wasm 0.2.1, file dist/rnnoise-sync.js (the RNNoise 0.2 model,
the WebAssembly inlined so it loads inside an AudioWorklet). Licence of the package: Apache-2.0
(LICENSE). Used by ../../mic-clean-worklet.js to take steady background noise (a fan, an air
conditioner, hum, keyboard) out of the microphone before Aeva listens to it.
