/* global sampleRate, registerProcessor, AudioWorkletProcessor */
// Runs on the audio thread, like mic-worklet.js, but first takes background noise out of the
// microphone with RNNoise (vendor/rnnoise): a fan, an air conditioner, hum, keyboard clicks,
// music. Voices are kept, including voices on a TV: telling those apart from the user is the
// voice print's job (lib/speaker.js), not this one's.
//
// RNNoise works on 10 ms frames (480 samples) at 48 kHz, so the AudioContext is opened at
// 48 kHz for it (listen.js). The cleaned sound is then turned into 16 kHz mono and posted in
// 20 ms pieces (320 samples), exactly as mic-worklet.js does. Each piece also carries RNNoise's
// estimate that someone is speaking in it (0 to 1).
import createRNNWasmModuleSync from './vendor/rnnoise/rnnoise-sync.js';

const OUT_RATE = 16000;
const FRAME = 320;
const RN = 480; // RNNoise frame at 48 kHz
const SCALE = 32768; // RNNoise expects 16-bit sample values

class MicTapClean extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ok = sampleRate === 48000;
    if (this.ok) {
      const m = createRNNWasmModuleSync();
      this.m = m;
      this.ptr = m._malloc(RN * 4);
      this.idx = this.ptr >> 2;
      this.state = m._rnnoise_create();
    }
    this.port.postMessage({ ready: this.ok, rate: sampleRate });
    this.inBuf = new Float32Array(RN);
    this.inN = 0;
    this.vad = 0; // the highest speech estimate in the current 20 ms piece
    this.step = 48000 / OUT_RATE;
    this.pos = 0;
    this.frame = new Float32Array(FRAME);
    this.n = 0;
  }

  // 480 cleaned samples at 48 kHz -> 16 kHz (the average of each 3), posted in 20 ms pieces.
  emit(clean, vad) {
    this.vad = Math.max(this.vad, vad);
    for (let i = 0; i + 2 < clean.length; i += 3) {
      this.frame[this.n++] = (clean[i] + clean[i + 1] + clean[i + 2]) / 3;
      if (this.n === FRAME) {
        this.port.postMessage({ frame: this.frame, vad: this.vad });
        this.frame = new Float32Array(FRAME);
        this.n = 0;
        this.vad = 0;
      }
    }
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length || !this.ok) return true;
    const ch = input[0];
    for (let i = 0; i < ch.length; i++) {
      this.inBuf[this.inN++] = ch[i] * SCALE;
      if (this.inN === RN) {
        this.m.HEAPF32.set(this.inBuf, this.idx);
        const vad = this.m._rnnoise_process_frame(this.state, this.ptr, this.ptr);
        const out = this.m.HEAPF32.slice(this.idx, this.idx + RN);
        for (let k = 0; k < RN; k++) out[k] /= SCALE;
        this.emit(out, vad);
        this.inN = 0;
      }
    }
    return true;
  }
}

registerProcessor('mic-tap-clean', MicTapClean);
