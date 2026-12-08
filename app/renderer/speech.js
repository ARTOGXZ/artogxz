'use strict';
// Turning answers into speech: Markdown and tags become plain sentences, and
// sentences are taken off the stream as soon as they are complete, so the voice
// can start before the answer has finished.
(function (root) {
  // Female English voices of the Kokoro model, best first (grades from its voice list).
  const VOICES = [
    ['af_heart', 'Heart', 'American'], ['af_bella', 'Bella', 'American'], ['af_nicole', 'Nicole', 'American, soft'],
    ['bf_emma', 'Emma', 'British'], ['af_aoede', 'Aoede', 'American'], ['af_kore', 'Kore', 'American'],
    ['af_sarah', 'Sarah', 'American'], ['bf_isabella', 'Isabella', 'British'], ['af_nova', 'Nova', 'American'],
    ['af_sky', 'Sky', 'American'], ['af_alloy', 'Alloy', 'American'], ['af_jessica', 'Jessica', 'American'],
    ['af_river', 'River', 'American'], ['bf_alice', 'Alice', 'British'], ['bf_lily', 'Lily', 'British'],
  ];

  // The female voices this model has, in quality order, with readable names.
  function femaleVoices(available) {
    const have = new Set(available || []);
    return VOICES.filter(([id]) => have.has(id)).map(([id, name, accent]) => ({ id, label: `${name} (${accent})` }));
  }

  // Each rule only looks at nearby characters, so cleaning a longer prefix of a
  // streaming answer never changes what an earlier, shorter prefix produced.
  function cleanForSpeech(md) {
    return String(md || '')
      .replace(/```[\s\S]*?```/g, '\n(The code is on screen.)\n')
      .replace(/```[\s\S]*$/, '')
      .replace(/`/g, '')
      .replace(/\[\d{1,2}\](?!\()/g, '') // citations like [1]
      .replace(/!\[[^\]\n]*\]?(\([^)\s]*\)?)?/g, '')
      .replace(/\]\([^)\s]*\)?/g, '')
      .replace(/[[\]]/g, '')
      .replace(/^[ \t]*\|?[ \t]*:?-{3,}[-|: ]*$/gm, '')
      .replace(/[ \t]*\|[ \t]*/g, ', ')
      .replace(/^\s*#{1,6}\s+/gm, '')
      .replace(/^\s*>\s?/gm, '')
      .replace(/^\s*[-*+•]\s+/gm, '')
      .replace(/\\(?=[\\*_`])/g, '')
      .replace(/\*\*|__|~~/g, '')
      .replace(/(^|[\s(])[*_](?=\S)/g, '$1')
      .replace(/(\S)[*_](?=[\s.,!?;:)]|$)/g, '$1')
      .replace(/https?:\/\/\S+/g, 'a link')
      .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '')
      .replace(/^[ \t,]+|[ \t,]+$/gm, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/ +([.,!?;:])/g, '$1')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  // Follows an answer as it streams in and hands out each sentence once. It cuts the
  // raw answer only at sentence ends that are outside tags and code blocks, and only
  // before anything still unfinished, then cleans each finished piece on its own.
  // prepare(raw) turns a piece into display text (tags resolved).
  const TAGS = 'point|remember|forget|save|search|do|message_draft';
  const WHOLE = new RegExp(`<(${TAGS})\\b[^>]*?(?:/>|>[\\s\\S]*?</\\1\\s*>)|\`\`\`[\\s\\S]*?\`\`\``, 'gi');
  const OPENING = new RegExp(`<(?:${TAGS})\\b|\`\`\``, 'gi');
  const BOUNDARY = /[.!?…]+["'”’)\]]*(?=\s)|\n/g;
  // For the first piece only: a clause end ("Sure, ", "In Bangalore today; ") after at least
  // four words, so the voice can start before the first sentence is finished.
  const CLAUSE = /[,;:–—](?=\s)/g;

  class SentenceStream {
    constructor(prepare = (t) => t) {
      this.prepare = prepare;
      this.pos = 0;     // how much of the raw answer has been handed out
      this.carry = '';  // a scrap like "1." waiting to join the next sentence
    }

    push(full, final = false) {
      const rest = full.slice(this.pos);
      let cut = rest.length;
      if (!final) {
        const whole = [];
        for (const m of rest.matchAll(WHOLE)) whole.push([m.index, m.index + m[0].length]);
        const inside = (i) => whole.some(([a, b]) => i > a && i < b);
        let safe = rest.length;
        for (const m of rest.matchAll(OPENING)) if (!whole.some(([a]) => a === m.index)) { safe = Math.min(safe, m.index); break; }
        const partial = rest.match(/<\/?[a-z]*$/i);
        if (partial) safe = Math.min(safe, partial.index);
        cut = 0;
        for (const m of rest.slice(0, safe).matchAll(BOUNDARY)) {
          const end = m.index + m[0].length;
          if (!inside(m.index)) cut = end;
        }
        if (!cut && this.pos === 0 && !this.started) {
          for (const m of rest.slice(0, safe).matchAll(CLAUSE)) {
            const before = rest.slice(0, m.index);
            if (!inside(m.index) && before.length >= 20 && before.trim().split(/\s+/).length >= 4) { cut = m.index + 1; break; }
          }
        }
      }
      if (!cut) return [];
      this.pos += cut;
      const { sentences } = takeSentences(cleanForSpeech(this.prepare(rest.slice(0, cut))), true);
      const out = [];
      for (const sentence of sentences) {
        const joined = this.carry ? `${this.carry} ${sentence}` : sentence;
        if (joined.length < 12 && !final) this.carry = joined;
        else { out.push(joined); this.carry = ''; }
      }
      if (final && this.carry) { out.push(this.carry); this.carry = ''; }
      if (out.length) this.started = true;
      return out;
    }
  }

  // Complete sentences in text (a line break or . ! ? followed by a space ends one).
  // With final=true the remainder counts as a sentence too.
  function takeSentences(text, final = false) {
    const out = [];
    const re = /[.!?…]+["'”’)\]]*(?=\s)|\n/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      const end = m.index + m[0].length;
      const s = text.slice(last, end).trim();
      if (s) out.push(s);
      last = end;
    }
    if (final && text.slice(last).trim()) {
      out.push(text.slice(last).trim());
      last = text.length;
    }
    // Join scraps like "1." or "OK." with the next sentence, so the voice doesn't stutter.
    const merged = [];
    for (const s of out) {
      if (merged.length && merged[merged.length - 1].length < 12) merged[merged.length - 1] += ` ${s}`;
      else merged.push(s);
    }
    return { sentences: merged, consumed: last };
  }

  // Mostly Latin letters: the Kokoro voices can read it. Otherwise use the computer's voice.
  function readableByKokoro(text) {
    const letters = String(text).match(/\p{L}/gu) || [];
    if (!letters.length) return true;
    const latin = letters.filter((c) => /[A-Za-zÀ-ɏ]/.test(c)).length;
    return latin / letters.length > 0.85;
  }

  // What a speech-to-text model writes for a recording with no words in it: nothing, a
  // filler sound, a caption-style tag, or one word over and over. Such a recording is never
  // sent as a question.
  function isNoiseTranscript(text) {
    const t = String(text || '').trim();
    if (!t) return true;
    if (/^[\s([{<♪*.,!?-]*(blank[_ ]audio|music|noise|silence|inaudible|applause|laughter|background noise|no speech)?[\s)\]}>♪*.,!?-]*$/i.test(t)) return true;
    const words = t.toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, ' ').split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    if (words.length === 1 && /^(you|uh+|um+|hmm+|mm+|mhm|mm-hmm|ah+|oh|eh|huh|so|the|a|i)$/.test(words[0])) return true;
    if (words.length >= 4 && new Set(words).size === 1) return true;
    return /^(thanks for watching|thank you for watching|please subscribe)$/.test(words.join(' '));
  }

  // What speech-to-text models write for a breath or noise at the end of a recording, when that
  // is all a piece cut at a pause says ("You know.", "So much.", "Yeah."). Only dropped as the
  // last piece of a longer question, never when it is the whole question.
  const FILLER = /^(you know|so much|yeah|yes|yep|you|so|okay|ok|right|thank you|thank you so much|thanks|bye|mm+|hmm+|uh+|um+|oh|ah|i|the|and|but)$/;
  function isFillerPiece(text) {
    const t = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim();
    return !t || FILLER.test(t);
  }

  // Said on its own, these end voice chat (or drop the question) instead of being answered.
  // "stop" / "cancel" / "never mind" always; "thank you", "bye", "that's all" only when Aeva is
  // listening for a follow-up (asked as a fresh question, they are answered).
  const STOP_WORDS = /^(stop( listening)?|cancel|never ?mind|forget it|be quiet|quiet|shut up|enough|nothing)$/;
  const CLOSERS = /^((ok(ay)?|no|great|perfect|cool|alright|all right) )?(thank you|thanks|thank you so much|thanks a lot|bye|goodbye|bye bye|see you|that'?s all|that'?s it|that'?s enough|no thanks|no thank you|i'?m done|we'?re done|done|nothing else|that will be all)( (aeva|eva))?$/;
  function stopPhrase(text, followUp = false) {
    const t = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^(hey |ok |okay )?(aeva|eva) /, '');
    if (STOP_WORDS.test(t)) return true;
    return Boolean(followUp && CLOSERS.test(t));
  }

  const api = { VOICES, femaleVoices, cleanForSpeech, takeSentences, readableByKokoro, SentenceStream, isNoiseTranscript, isFillerPiece, stopPhrase };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiSpeech = api;
})(typeof self !== 'undefined' ? self : this);
