'use strict';
// Answering a Confirm card by voice: after Aeva says "Open Safari? Say yes or no.", a spoken
// "yes" or "no" presses Confirm or Cancel. Only for the latest answer, and only for actions
// where hearing "yes" is safe enough: not clicks or typing on web pages (send, pay, post) and
// not deleting calendar events; those still need a press on the screen. main.js checks the
// same list, and refuses a spoken yes while a page in the browser pane is making sound (it
// could be playing "yes" itself).
(function (root) {
  const BY_VOICE = ['open_app', 'open_url', 'open_file', 'shortcut', 'browser_open', 'device', 'calendar_add', 'calendar_move'];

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

  const api = { BY_VOICE, answer, spoken };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiVoiceConfirm = api;
})(typeof self !== 'undefined' ? self : this);
