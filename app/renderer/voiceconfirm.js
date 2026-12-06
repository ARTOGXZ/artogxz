'use strict';
// Answering a Confirm card by voice: after Aeva says "Open Safari? Say yes or no.", a spoken
// "yes" or "no" presses Confirm or Cancel. Only for the latest answer, and only for actions
// where hearing "yes" is safe enough: not clicks or typing on web pages (send, pay, post) and
// not deleting calendar events; those still need a press on the screen. main.js checks the
// same list, and refuses a spoken yes while a page in the browser pane is making sound (it
// could be playing "yes" itself).
(function (root) {
  const BY_VOICE = ['open_app', 'open_url', 'open_file', 'shortcut', 'browser_open', 'device', 'calendar_add', 'calendar_move', 'automation'];

  const YES = /^(yes|yeah|yep|yup|ya|sure|ok|okay|confirm|confirmed|go ahead|do it|go for it|please do|yes please|correct|right|that's right|sounds good)$/;
  const NO = /^(no|nope|nah|cancel|cancel it|don't|do not|stop|never ?mind|no thanks|no thank you|leave it|forget it)$/;

  // "Yes, please.", "Aeva, yes", "okay go ahead" -> 'yes'; "no thanks" -> 'no'; else ''.
  function answer(text) {
    let t = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^((uh+|um+|uhm+|hmm+|ah+|oh|er+|mm+|well|so) )+/, '')
      .replace(/^(hey |ok |okay )?(aeva|eva) /, '').replace(/ (aeva|eva)$/, '').replace(/ (please|thanks|thank you)$/, '');
    if (YES.test(t)) return 'yes';
    if (/^(ok|okay|yes|yeah|sure) (go ahead|do it|confirm|open it|please)$/.test(t)) return 'yes';
    if (NO.test(t)) return 'no';
    return '';
  }

  // What Aeva says to ask: the card's text with web addresses shortened to the site's name.
  function spoken(confirmText) {
    const t = String(confirmText || '').replace(/https?:\/\/([^/\s]+)\S*/g, (_m, host) => host.replace(/^www\./, '')).replace(/[“”"]/g, '').trim();
    return `${t.replace(/[.?!]+$/, '')}? Say yes or no.`;
  }

  // The level of the speech in a recording: the loud end (90th percentile) of 30 ms frames.
  function speechLevel(samples) {
    const n = 480;
    const frames = [];
    for (let i = 0; i + n <= (samples ? samples.length : 0); i += n) {
      let s = 0;
      for (let j = i; j < i + n; j++) s += samples[j] * samples[j];
      frames.push(Math.sqrt(s / n));
    }
    if (!frames.length) return 0;
    frames.sort((a, b) => a - b);
    return frames[Math.min(frames.length - 1, Math.floor(frames.length * 0.9))];
  }
  const dbBelow = (level, ref) => (level > 0 && ref > 0 ? Math.round(20 * Math.log10(ref / level)) : 0);
  // 9 dB or more below the user's own question (about a third of the loudness).
  const tooFar = (level, ref) => ref > 0 && level > 0 && dbBelow(level, ref) >= 9;

  const api = { BY_VOICE, answer, spoken, speechLevel, dbBelow, tooFar };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiVoiceConfirm = api;
})(typeof self !== 'undefined' ? self : this);
