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

// Aeva's voice level at the output (Kokoro's audio, before the speakers). Hands-free
// interrupting compares the microphone with it, so her own voice leaking back from the
// speakers isn't taken for someone talking over her (listen.js, BargeIn).
const outMeter = { ctx: null, analyser: null, buf: null, recent: [], timer: null };
function meterDone(audio) {
  if (!audio || !audio.meterSource) return;
  try { audio.meterSource.disconnect(); } catch { /* already */ }
  audio.meterSource = null;
  try { audio.removeAttribute('src'); audio.load(); } catch { /* gone */ }
}

function meterAudio(audio) {
  try {
    if (!outMeter.ctx) {
      outMeter.ctx = new AudioContext();
      outMeter.analyser = outMeter.ctx.createAnalyser();
      outMeter.analyser.fftSize = 512;
      outMeter.buf = new Float32Array(512);
      outMeter.analyser.connect(outMeter.ctx.destination);
    }
    // Routed through a stopped audio context the voice would be silent: play it directly then.
    if (outMeter.ctx.state !== 'running') { outMeter.ctx.resume().catch(() => {}); return false; }
    // Kept on the element so it can be disconnected when the sentence ends (meterDone); otherwise
    // every sentence's audio stays connected to the context, and in memory.
    audio.meterSource = outMeter.ctx.createMediaElementSource(audio);
    audio.meterSource.connect(outMeter.analyser);
    if (!outMeter.timer) {
      outMeter.timer = setInterval(() => {
        outMeter.analyser.getFloatTimeDomainData(outMeter.buf);
        let e = 0;
        for (let i = 0; i < outMeter.buf.length; i++) e += outMeter.buf[i] * outMeter.buf[i];
        outMeter.recent.push(Math.sqrt(e / outMeter.buf.length));
        if (outMeter.recent.length > 20) outMeter.recent.shift(); // 400 ms (speakers and Bluetooth lag behind)
      }, 20);
    }
    return true;
  } catch { return false; }
}

class Speaker {
  constructor() {
    this.gen = 0;
    this.chain = Promise.resolve();
    this.audio = null;
    this.stream = null;
    this.active = false;
    this.pending = 0;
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
    this.chain = this.chain.then(async () => {
      if (gen !== this.gen) return;
      await this.play(await audio, sentence, gen);
    }).catch(() => {}).finally(() => {
      if (gen !== this.gen) return;
      this.pending--;
      if (this.pending <= 0 && !this.active) setSpeaking(false);
    });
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
    if (gen !== this.gen) return;
    if (item.wav) {
      const url = URL.createObjectURL(new Blob([item.wav], { type: 'audio/wav' }));
      const a = new Audio(url);
      this.audio = a;
      this.metered = meterAudio(a);
      if (this.ducked) a.volume = 0.3;
      a.onplaying = () => this.started(sentence, gen);
      try {
        const done = new Promise((resolve) => { a.onended = resolve; a.onerror = resolve; a.onpause = resolve; });
        await a.play();
        await done;
      } catch { /* no audio output */ } finally {
        URL.revokeObjectURL(url);
        meterDone(a);
        if (this.audio === a) { this.audio = null; outMeter.recent = []; }
      }
      return;
    }
    if (!('speechSynthesis' in window)) return;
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
    if (this.audio) this.audio.volume = on ? 0.3 : 1;
  }

  // How loud her voice is at the output now (the loudest of the last 400 ms), or null when it
  // can't be measured (the computer's own voice).
  outputLevel() {
    if (!this.audio || !this.metered || !outMeter.recent.length) return null;
    return Math.max(...outMeter.recent);
  }

  stop() {
    this.gen++;
    this.active = false;
    this.pending = 0;
    this.chain = Promise.resolve();
    if (this.audio) { this.audio.pause(); this.audio = null; }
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
