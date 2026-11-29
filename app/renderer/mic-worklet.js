'use strict';
/* global sampleRate, registerProcessor, AudioWorkletProcessor */
// Runs on the audio thread: turns the microphone into 16 kHz mono and posts it in
// 20 ms pieces (320 samples) to the page.

const OUT_RATE = 16000;
const FRAME = 320;

class MicTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / OUT_RATE; // input samples per output sample
    this.pos = 0;                      // where the next output sample falls in the input
    this.prev = 0;
    this.frame = new Float32Array(FRAME);
    this.n = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const ch = input[0];
    const len = ch.length;
    // Average the input around each output sample (a simple low-pass), then pick it.
    while (this.pos < len) {
      const i = Math.floor(this.pos);
      let v;
      if (this.step >= 2) {
        const a = Math.max(0, Math.floor(this.pos - this.step / 2));
        const b = Math.min(len, Math.ceil(this.pos + this.step / 2));
        let s = 0;
        for (let k = a; k < b; k++) s += ch[k];
        v = b > a ? s / (b - a) : ch[i];
      } else {
        const f = this.pos - i;
        const x0 = i === 0 ? this.prev : ch[i - 1];
        v = x0 + (ch[i] - x0) * f;
      }
      this.frame[this.n++] = v;
      if (this.n === FRAME) {
        this.port.postMessage(this.frame);
        this.frame = new Float32Array(FRAME);
        this.n = 0;
      }
      this.pos += this.step;
    }
    this.pos -= len;
    this.prev = ch[len - 1];
    return true;
  }
}

registerProcessor('mic-tap', MicTap);
