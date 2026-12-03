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
    this.stream = new PaiSpeech.SentenceStream((t) => PaiPoints.extract(PaiMemTags.display(PaiSearchTags.strip(PaiDoTags.strip(PaiDraftTags.strip(t))), { linkable: false, speech: true }).text, { linkable: false }).text);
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
      try {
        const done = new Promise((resolve) => { a.onended = resolve; a.onerror = resolve; a.onpause = resolve; });
        await a.play();
        await done;
      } catch { /* no audio output */ } finally {
        URL.revokeObjectURL(url);
        if (this.audio === a) this.audio = null;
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
      u.onend = resolve;
      u.onerror = resolve;
      speechSynthesis.speak(u);
    });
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
