'use strict';
// "Aeva, stop everything" / "emergency stop": recognised by the app itself (no model), typed or
// said, so it works at once and while she is answering. Resuming is never by words: only the
// Resume button on the computer. Used by the window (app.js) and by main.js (a phone).
(function (root) {
  function clean(text) {
    return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^(hey |ok |okay |hi )?(aeva|eva|ava) /, '').replace(/ (aeva|eva|ava)$/, '').replace(/^please /, '').replace(/ (please|now|right now|immediately)$/, '');
  }
  const STOP = /^(emergency stop|safety stop|panic stop|stop (everything|all actions|all activity)|stop doing (everything|anything)|stop everything you(?:'re| are) doing|freeze everything|abort everything|shut everything down)$/;
  const isStop = (text) => { const t = clean(text); return t.length < 60 && STOP.test(t); };
  const api = { isStop };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiSafetyStop = api;
})(typeof self !== 'undefined' ? self : this);
