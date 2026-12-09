'use strict';
// Compacted chats (main.js, lib/compact.js): a marker in the history, { role: 'compact', text,
// covers, by, at }, says that the messages before it were summarized. The user still sees them;
// the model is sent only the summary and the messages after the newest marker.
(function (root) {
  // { history: the messages to send, summary, count } (markers taken out).
  function forModel(history) {
    let last = -1;
    for (let i = history.length - 1; i >= 0; i--) if (history[i] && history[i].role === 'compact') { last = i; break; }
    const after = history.slice(last + 1).filter((m) => m && m.role !== 'compact');
    const marker = last >= 0 ? history[last] : null;
    const count = history.slice(0, Math.max(0, last)).filter((m) => m && m.role !== 'compact').length;
    return { history: after, summary: marker ? marker.text : '', count };
  }

  // Where a new marker goes: sentFrom (the index the sent messages began at) + covers.
  function insert(history, sentFrom, covers, marker) {
    const at = Math.max(0, Math.min(history.length, sentFrom + covers));
    return [...history.slice(0, at), { role: 'compact', ...marker }, ...history.slice(at)];
  }

  const api = { forModel, insert };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiCompact = api;
})(typeof self !== 'undefined' ? self : this);
