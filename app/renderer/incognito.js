'use strict';
// "Aeva, incognito mode" / "exit incognito mode": recognised by the app itself (no model), typed
// or said, so it works at once and the words are never sent to the model or saved.
(function (root) {
  function clean(text) {
    return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^(hey |ok |okay |hi )?(aeva|eva|ava) /, '').replace(/ (aeva|eva|ava)$/, '').replace(/^(please |can you |could you )/, '').replace(/ please$/, '');
  }
  const ON = /^((go|going|switch|switch to|turn on|start|enter|use|open|activate|enable) )?(an |the )?incognito( mode)?( on| please| now)?$/;
  const OFF = /^((exit|leave|end|stop|close|quit|turn off|disable|deactivate|get out of|switch off) )(the )?incognito( mode)?$|^incognito( mode)? off$/;
  // 'on', 'off' or ''.
  function command(text) {
    const t = clean(text);
    if (!t || t.length > 60) return '';
    if (OFF.test(t)) return 'off';
    if (ON.test(t)) return 'on';
    return '';
  }
  const api = { command };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiIncognito = api;
})(typeof self !== 'undefined' ? self : this);
