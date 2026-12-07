'use strict';
// "Only answer my voice" (Settings → Voice). Aeva learns the owner's voice from a few sentences
// they read (enrolment) and keeps a voice print: the average speaker embedding of those
// recordings, made by a small model (WeSpeaker CAM++, VoxCeleb) through sherpa-onnx's native
// module in a separate process (lib/speaker-worker.js). A question picked up without a button
// (the wake word, a reply after an answer, talking over her) is then compared with it, and
// dropped when it isn't close enough: someone else, or a TV.
//
// The voice print is biometric data: it is kept encrypted with this computer's key store
// (a SecretFile), never sent anywhere, and "Forget my voice" deletes it. Recordings used for
// enrolment are not kept.

const path = require('path');
const fs = require('fs');

function norm(v) {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}
function cosine(a, b) {
  let d = 0;
  for (let i = 0; i < a.length && i < b.length; i++) d += a[i] * b[i];
  return d; // both normalised
}
function mean(vs) {
  const out = new Array(vs[0].length).fill(0);
  for (const v of vs) v.forEach((x, i) => { out[i] += x / vs.length; });
  return norm(out);
}

// The bar for "this is the owner", from how alike the enrolment recordings were with each other:
// a little below the least alike pair, never below 0.3 or above 0.6. (With this model the same
// speaker usually scores 0.6-0.8 and different people under 0.3.)
function calibrate(selfScores) {
  if (!selfScores.length) return 0.45;
  const low = Math.min(...selfScores);
  return Math.round(Math.min(0.6, Math.max(0.3, low - 0.15)) * 100) / 100;
}

const MIN_SECONDS = 1.5;
const MAX_SECONDS = 10;

// Only the speech: the quiet before and after (the microphone's pre-roll and the pause that ends
// a recording) is cut off, so room noise doesn't go into the voice print. 30 ms frames; quiet =
// under a tenth of the loudest frame. Nothing is cut when that would leave too little.
function trimSilence(samples) {
  const n = 480;
  const frames = Math.floor(samples.length / n);
  if (frames < 4) return samples;
  const rms = new Float32Array(frames);
  let max = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (let i = f * n; i < (f + 1) * n; i++) s += samples[i] * samples[i];
    rms[f] = Math.sqrt(s / n);
    if (rms[f] > max) max = rms[f];
  }
  const bar = max * 0.1;
  let a = 0;
  let b = frames - 1;
  while (a < b && rms[a] < bar) a++;
  while (b > a && rms[b] < bar) b--;
  const out = samples.subarray(Math.max(0, (a - 3) * n), Math.min(samples.length, (b + 4) * n)); // a little margin
  return out.length >= MIN_SECONDS * 16000 ? out : samples;
}

class SpeakerId {
  // dir: models/speaker on the drive. store: { get(key), set(key, value) } (a SecretFile).
  // spawn(script, args): the worker (tests give a stand-in). log(text).
  // modelFile: the model's file name (app/catalog.json). allowSmall: tests' stand-in models.
  constructor({ dir, store, spawn, log = () => {}, timeoutMs = 15000, modelFile = '', allowSmall = false, modelSize = 0, modelSha256 = '' }) {
    Object.assign(this, { dir, store, spawn, log, timeoutMs, modelFile, allowSmall, modelSize, modelSha256 });
    this.child = null;
    this.ready = false;
    this.error = '';
    this.pending = new Map();
    this.seq = 0;
  }

  // The model file: the catalog's name if it is there, else the largest .onnx. Never a file whose
  // name starts with "." : on an exFAT or FAT drive macOS adds "._name.onnx" files (4 KB of
  // metadata) next to each file, and one of those was handed to sherpa-onnx as the model
  // ("Please check your config!").
  modelPath() {
    try {
      if (this.modelFile && fs.existsSync(path.join(this.dir, this.modelFile))) return path.join(this.dir, this.modelFile);
      const files = fs.readdirSync(this.dir).filter((x) => /\.onnx$/i.test(x) && !x.startsWith('.'))
        .map((x) => ({ x, size: fs.statSync(path.join(this.dir, x)).size })).filter((f) => f.size > 1024 * 1024 || this.allowSmall)
        .sort((a, b) => b.size - a.size);
      return files.length ? path.join(this.dir, files[0].x) : '';
    } catch { return ''; }
  }

  // What is wrong with the model file, or '' (the catalog's size; with full, its SHA-256 too).
  // A copy cut short or changed on the way to the drive makes sherpa-onnx refuse it with only
  // "Please check your config!", so this says it plainly first.
  checkModel({ full = false } = {}) {
    const file = this.modelPath();
    if (!file) return 'the voice model is not on this drive: run the drive setup again';
    let size;
    try { size = fs.statSync(file).size; } catch (err) { return `the voice model can't be read (${err.code || err.message})`; }
    const mb = (n) => (n / 1048576).toFixed(1);
    if (this.modelSize && path.basename(file) === this.modelFile && size !== this.modelSize) return `the voice model file is ${size < this.modelSize ? 'incomplete' : 'the wrong size'} (${mb(size)} MB, should be ${mb(this.modelSize)} MB): run the drive setup again`;
    if (full && this.modelSha256 && path.basename(file) === this.modelFile) {
      const h = require('crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      if (h !== this.modelSha256) return 'the voice model file is damaged (its checksum doesn\'t match): run the drive setup again';
    }
    return '';
  }

  // On the drive at all (the package and the model).
  get installed() { return Boolean(this.dir && fs.existsSync(path.join(this.dir, 'sherpa-onnx-node')) && this.modelPath()); }

  voicePrint() {
    const p = this.store.get('voiceprint');
    return p && Array.isArray(p.v) ? p : null;
  }

  state() {
    const p = this.voicePrint();
    return { installed: this.installed, ready: this.ready, error: this.error, enrolled: Boolean(p), threshold: p ? p.threshold : null, at: p ? p.at : null, samples: p ? p.n : 0 };
  }

  start() {
    if (this.child || !this.installed) return Promise.resolve(this.ready);
    if (this.starting) return this.starting;
    this.starting = new Promise((resolve) => {
      const bad = this.checkModel();
      if (bad) { this.error = bad; this.log(`[speaker] ${bad}`); resolve(false); return; }
      let child;
      try { child = this.spawn(path.join(__dirname, 'speaker-worker.js'), [this.dir, this.modelPath()]); } catch (err) { this.error = err.message; resolve(false); return; }
      this.child = child;
      // What the native code says when it can't load (macOS: a refused library, a missing file):
      // kept for Settings and aeva.log, so the reason is known.
      let said = '';
      // stdout too: some sherpa-onnx builds print their errors there.
      for (const out of [child.stderr, child.stdout]) if (out) out.on('data', (d) => { said = (said + d.toString('utf8')).slice(-4000); });
      const t = setTimeout(() => { this.error = 'voice recognition did not start in time'; resolve(false); }, this.timeoutMs);
      child.on('message', (m) => {
        if (m.type === 'ready') { clearTimeout(t); this.ready = true; this.error = ''; this.log(`[speaker] ready (${m.dim} numbers per voice print)`); resolve(true); return; }
        if (m.type === 'error') {
          clearTimeout(t);
          this.error = m.message; // at once: the worker exits right after, and that mustn't hide it
          // sherpa-onnx writes what is wrong with the config to stderr just before: add it.
          setTimeout(() => {
            const why = said.split('\n').map((x) => x.trim()).filter((x) => x && !/^\s*at /.test(x)).slice(-4).join(' | ').slice(0, 600);
            if (why && !this.error.includes(why.slice(0, 40))) this.error = `${m.message} (${why})`;
            this.log(`[speaker] could not start: ${this.error}; model ${path.basename(this.modelPath()) || 'none'}`);
            resolve(false);
          }, 300);
          return;
        }
        if (m.type === 'log') { this.log(`[speaker] ${String(m.text).slice(0, 300)}`); return; }
        if (m.type === 'embedding') {
          const p = this.pending.get(m.id);
          if (!p) return;
          this.pending.delete(m.id);
          if (m.error) p.reject(new Error(m.error)); else p.resolve(norm(m.v));
        }
      });
      child.on('exit', (code, signal) => {
        clearTimeout(t);
        this.child = null;
        this.ready = false;
        const why = said.split('\n').map((x) => x.trim()).filter(Boolean).slice(-3).join(' | ').slice(0, 400);
        if (!this.error || /stopped/.test(this.error)) this.error = `voice recognition stopped (${signal || `code ${code}`})${why ? `: ${why}` : ''}`;
        else if (why && !this.error.includes(why.slice(0, 40))) this.error += ` (${why})`;
        this.log(`[speaker] the worker stopped: ${this.error}`);
        for (const p of this.pending.values()) p.reject(new Error(this.error));
        this.pending.clear();
        resolve(false);
      });
    }).finally(() => { this.starting = null; });
    return this.starting;
  }

  async embed(samples) {
    if (!(await this.start())) throw new Error(this.error || 'voice recognition is not available');
    if (!samples || samples.length < MIN_SECONDS * 16000) throw new Error('the recording is too short');
    // A voice print needs a few seconds; a long question would only make the check slower.
    samples = trimSilence(samples).subarray(0, MAX_SECONDS * 16000);
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error('no answer in time')); }, this.timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.child.send({ type: 'embed', id, samples: Array.from(samples) });
    });
  }

  // clips: 3 or more recordings of the owner reading. Returns the state, plus how alike they were.
  async enroll(clips) {
    const good = clips.filter((c) => c && c.length >= MIN_SECONDS * 16000);
    if (good.length < 3) throw new Error('Read all three sentences (each at least 2 seconds).');
    const vs = [];
    for (const c of good) vs.push(await this.embed(c));
    const self = [];
    for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) self.push(cosine(vs[i], vs[j]));
    const low = Math.min(...self);
    this.log(`[speaker] enrolment: ${vs.length} recordings of ${good.map((c) => (c.length / 16000).toFixed(1)).join(', ')} s; alike: ${self.map((x) => x.toFixed(2)).join(', ')}`);
    if (low < 0.25) throw new Error('The recordings didn\'t sound like the same person (or there was a lot of noise). Try again somewhere quiet.');
    const p = { v: mean(vs), threshold: calibrate(self), self: Math.round(low * 100) / 100, n: vs.length, at: new Date().toISOString() };
    this.store.set('voiceprint', p);
    this.log(`[speaker] voice learned from ${vs.length} recordings (alike: ${p.self}, bar: ${p.threshold})`);
    return { ...this.state(), self: p.self };
  }

  // { enrolled, match, score }. Not enrolled: match is true (nothing to compare with).
  async verify(samples) {
    const p = this.voicePrint();
    if (!p) return { enrolled: false, match: true, score: null };
    const v = await this.embed(samples);
    const score = Math.round(cosine(v, p.v) * 100) / 100;
    return { enrolled: true, match: score >= p.threshold, score, threshold: p.threshold };
  }

  forget() { this.store.set('voiceprint', null); }

  stop() { if (this.child) { try { this.child.kill(); } catch { /* gone */ } } }
}

module.exports = { SpeakerId, calibrate, cosine, norm, mean, trimSilence, MIN_SECONDS };
