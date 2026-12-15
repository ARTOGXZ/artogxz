'use strict';
/* global pai, PaiSpeech, PaiMemTags, PaiPoints, PaiSearchTags, settings */
// Speaks answers. The natural voice is Kokoro (a female voice by default), run by the
// engine on the drive; the computer's own voice is used if Kokoro is missing or the
// text is in a script Kokoro can't read.

const SCRIPT_LANG = [
  [/\p{Script=Tamil}/u, 'ta'], [/\p{Script=Devanagari}/u, 'hi'], [/\p{Script=Bengali}/u, 'bn'], [/\p{Script=Telugu}/u, 'te'],
  [/\p{Script=Kannada}/u, 'kn'], [/\p{Script=Malayalam}/u, 'ml'], [/\p{Script=Arabic}/u, 'ar'], [/\p{Script=Cyrillic}/u, 'ru'],
  [/\p{Script=Hangul}/u, 'ko'], [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, 'ja'], [/\p{Script=Han}/u, 'zh'], [/\p{Script=Greek}/u, 'el'], [/\p{Script=Hebrew}/u, 'he'], [/\p{Script=Thai}/u, 'th'],
];
const FEMALE_SYSTEM_VOICES = ['Samantha', 'Ava', 'Allison', 'Susan', 'Victoria', 'Karen', 'Moira', 'Tessa', 'Fiona', 'Serena', 'Zoe',
  'Zira', 'Hazel', 'Aria', 'Jenny', 'Libby', 'Sonia', 'Heera', 'Catherine', 'Linda', 'Female', 'female'];

function systemVoiceFor(text) {
  const voices = speechSynthesis.getVoices();
  const script = SCRIPT_LANG.find(([re]) => re.test(text));
  const pool = script ? voices.filter((v) => v.lang.toLowerCase().startsWith(script[1])) : voices.filter((v) => /^en/i.test(v.lang));
  for (const name of FEMALE_SYSTEM_VOICES) {
    const v = pool.find((x) => x.name.includes(name));
    if (v) return { voice: v, lang: v.lang };
  }
  return { voice: pool[0] || null, lang: script ? script[1] : undefined };
}

// One audio output for everything Aeva says (and her chimes): a single Web Audio stream that
// stays open while she talks. Sentences are queued back to back on its clock, so there are no
// gaps between them, and outputs that wake up slowly (Bluetooth headphones, displays, USB
// speakers; often just after the Mac wakes) don't clip the start of each sentence. It used to
// be one <audio> element per sentence, started when the previous one ended.
//   sources -> gain (ducking) -> analyser (her level, for interrupting) -> speakers
// Hands-free interrupting compares the microphone with her level here, so her own voice
// leaking back from the speakers isn't taken for someone talking over her (listen.js, BargeIn).
const outMeter = { ctx: null, gain: null, analyser: null, buf: null, recent: [], timer: null, idleTimer: null };
function aevaOutput() {
  if (!outMeter.ctx || outMeter.ctx.state === 'closed') {
    outMeter.ctx = new AudioContext({ latencyHint: 'playback' });
    outMeter.gain = outMeter.ctx.createGain();
    outMeter.analyser = outMeter.ctx.createAnalyser();
    outMeter.analyser.fftSize = 512;
    outMeter.buf = new Float32Array(512);
    outMeter.gain.connect(outMeter.analyser);
    outMeter.analyser.connect(outMeter.ctx.destination);
    clearInterval(outMeter.timer);
    outMeter.timer = setInterval(() => {
      outMeter.analyser.getFloatTimeDomainData(outMeter.buf);
      let e = 0;
      for (let i = 0; i < outMeter.buf.length; i++) e += outMeter.buf[i] * outMeter.buf[i];
      outMeter.recent.push(Math.sqrt(e / outMeter.buf.length));
      if (outMeter.recent.length > 20) outMeter.recent.shift(); // 400 ms (speakers and Bluetooth lag behind)
    }, 20);
  }
  if (outMeter.ctx.state === 'suspended') outMeter.ctx.resume().catch(() => {});
  clearTimeout(outMeter.idleTimer);
  return outMeter;
}
// After a minute without sound the stream pauses, so the computer can idle.
function aevaOutputIdle(busy) {
  clearTimeout(outMeter.idleTimer);
  outMeter.idleTimer = setTimeout(() => { if (outMeter.ctx && !busy()) outMeter.ctx.suspend().catch(() => {}); }, 60000);
}

class Speaker {
  constructor() {
    this.gen = 0;
    this.chain = Promise.resolve();
    this.stream = null;
    this.active = false;
    this.pending = 0;
    this.sources = new Set(); // sentences queued or playing on the output stream
    this.nextTime = -10;      // when the queued speech ends, on the stream's clock (long ago: none)
    this.timeline = [];       // [start, duration] of recent sentences, for tests
  }

  // Starts following a new answer.
  begin() {
    this.stop();
    this.active = true;
    this.spoken = [];        // the sentences that have started playing (what the user heard)
    this.firstSoundAt = 0;
    this.stream = new PaiSpeech.SentenceStream((t0) => { const t1 = typeof PaiFileTags !== 'undefined' ? PaiFileTags.strip(t0) : t0; const t = typeof PaiWorkTags !== 'undefined' ? PaiWorkTags.strip(t1) : t1; return PaiPoints.extract(PaiMemTags.display(PaiSearchTags.strip(PaiDoTags.strip(PaiDraftTags.strip(typeof PaiMessageTags !== 'undefined' ? PaiMessageTags.strip(t) : t))), { linkable: false, speech: true }).text, { linkable: false }).text; });
  }

  // full: the answer so far, as the model wrote it. Complete sentences are spoken.
  feed(full, final = false) {
    if (!this.active) return;
    this.stream.push(full, final).forEach((s) => this.enqueue(s));
    if (final) {
      this.active = false;
      // Everything was already spoken (the answer ended with a tag, such as an action):
      // nothing else will end "speaking", and while it lasts the wake word gets no sound
      // and conversation mode doesn't listen.
      if (this.pending <= 0) setSpeaking(false);
    }
  }

  speakText(text) {
    this.begin();
    this.feed(text, true);
  }

  enqueue(sentence) {
    const gen = this.gen;
    const audio = this.synth(sentence); // start making the audio now, while earlier sentences play
    this.pending++;
    setSpeaking(true);
    const done = () => {
      if (gen !== this.gen) return;
      this.pending--;
      if (this.pending <= 0 && !this.active) { setSpeaking(false); aevaOutputIdle(() => this.sources.size > 0); }
    };
    // play() returns as soon as the sentence is queued, with a promise for when it has been
    // heard, so the next sentence is queued right behind it.
    this.chain = this.chain.then(async () => {
      if (gen !== this.gen) return;
      const queued = await this.play(await audio, sentence, gen);
      Promise.resolve(queued && queued.heard).catch(() => {}).finally(done);
    }).catch(() => { done(); });
  }

  async synth(sentence) {
    const voice = settings.voiceName || 'af_heart';
    if (voice !== 'system' && PaiSpeech.readableByKokoro(sentence)) {
      try {
        const r = await pai.speak(sentence, voice, settings.voiceSpeed || 1);
        if (r && r.wav) return { wav: r.wav };
      } catch { /* fall back to the computer's voice */ }
    }
    return { system: true };
  }

  async play(item, sentence, gen) {
    if (gen !== this.gen) return null;
    if (item.wav) {
      const out = aevaOutput();
      const ctx = out.ctx;
      const bytes = item.wav instanceof ArrayBuffer ? item.wav : item.wav.buffer.slice(item.wav.byteOffset, item.wav.byteOffset + item.wav.byteLength);
      let buf;
      try { buf = await ctx.decodeAudioData(bytes); } catch { return null; }
      if (gen !== this.gen) return null;
      out.gain.gain.value = this.ducked ? 0.3 : 1;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(out.gain);
      // Straight after the previous sentence. If this one arrives a little late, as soon as
      // possible; after more than a second of silence, with a short lead-in so an output that
      // went to sleep is awake for the first word.
      const now = ctx.currentTime;
      const start = this.nextTime > now + 0.005 ? this.nextTime : now + (now - this.nextTime < 1 ? 0.02 : 0.15);
      src.start(start);
      this.nextTime = start + buf.duration;
      this.sources.add(src);
      this.timeline.push([start, buf.duration]);
      if (this.timeline.length > 50) this.timeline.shift();
      setTimeout(() => this.started(sentence, gen), Math.max(0, (start - ctx.currentTime) * 1000));
      // Wrapped: an async function would otherwise wait for the promise before returning.
      return { heard: new Promise((resolve) => { src.onended = () => { this.sources.delete(src); if (!this.sources.size) outMeter.recent = []; resolve(); }; }) };
    }
    if (!('speechSynthesis' in window)) return null;
    // The computer's voice (a sentence the natural voice couldn't make, for example while it was
    // loading again after a while unused) starts at once, while natural-voice sentences are
    // queued on the audio clock: wait until those have played, or both voices talk at once.
    const ctx = outMeter.ctx;
    if (ctx && this.nextTime > ctx.currentTime) {
      await new Promise((r) => setTimeout(r, (this.nextTime - ctx.currentTime) * 1000 + 30));
      if (gen !== this.gen) return null;
    }
    await new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(sentence);
      const { voice, lang } = systemVoiceFor(sentence);
      if (voice) u.voice = voice;
      if (lang) u.lang = lang;
      u.rate = settings.voiceSpeed || 1;
      u.onstart = () => this.started(sentence, gen);
      u.onend = resolve;
      u.onerror = resolve;
      speechSynthesis.speak(u);
    });
  }

  // A sentence started playing: the user hears it from now.
  started(sentence, gen) {
    if (gen !== this.gen) return;
    if (!this.spoken) this.spoken = [];
    if (this.spoken[this.spoken.length - 1] !== sentence) this.spoken.push(sentence);
    if (!this.firstSoundAt) {
      this.firstSoundAt = performance.now();
      window.dispatchEvent(new CustomEvent('aeva-first-sound'));
    }
  }

  // What the user has heard of this answer so far (its last 300 characters).
  spokenSoFar() {
    const t = (this.spoken || []).join(' ');
    return t.length > 300 ? `…${t.slice(-300)}` : t;
  }

  // Someone may be talking over her: quieter at once, back to full if it was nothing.
  duck(on) {
    this.ducked = Boolean(on);
    if (outMeter.gain) outMeter.gain.gain.setTargetAtTime(on ? 0.3 : 1, outMeter.ctx.currentTime, 0.02);
  }

  // How loud her voice is at the output now (the loudest of the last 400 ms), or null when it
  // can't be measured (the computer's own voice).
  outputLevel() {
    if (!this.sources.size || !outMeter.recent.length) return null;
    return Math.max(...outMeter.recent);
  }

  stop() {
    this.gen++;
    this.active = false;
    this.pending = 0;
    this.chain = Promise.resolve();
    for (const src of this.sources) { try { src.onended = null; src.stop(); } catch { /* already ended */ } }
    this.sources.clear();
    this.nextTime = -10;
    outMeter.recent = [];
    if (outMeter.ctx) aevaOutputIdle(() => this.sources.size > 0);
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    setSpeaking(false);
  }
}

function setSpeaking(on) {
  const was = document.body.classList.contains('speaking');
  document.body.classList.toggle('speaking', on);
  if (was !== on) window.dispatchEvent(new CustomEvent('aeva-speaking', { detail: on }));
  const b = document.querySelector('#btn-hush');
  if (b) b.hidden = !on;
}

const speaker = new Speaker();
if ('speechSynthesis' in window) speechSynthesis.getVoices(); // loads the list early
