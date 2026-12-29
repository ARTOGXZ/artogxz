'use strict';
// Compacted chats (main.js, lib/compact.js): a marker in the history, { role: 'compact', text,
// covers, by, at }, says that the messages before it were summarized. The user still sees them;
// the model is sent only the summary and the messages after the newest marker.
(function (root) {
  const isTurn = (m) => Boolean(m) && (m.role === 'user' || m.role === 'assistant');
  const ROLL_AT = 160; // messages before the newest summary that move to the saved chats
  const ROLL_KEEP = 40;

  // What was said in a message, without files and notes added by the app.
  function textOf(m) {
    if (!m) return '';
    if (m.display && typeof m.display.text === 'string') return m.display.text;
    return (m.parts || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  }

  // The text the model was sent of a message, to tell whether a chat still is the one it read.
  const sentText = (m) => ((m && m.parts) || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n');

  // [{ q, a }]: each question with its answer.
  function exchanges(messages) {
    const out = [];
    let q = null;
    for (const m of messages) {
      if (!isTurn(m)) continue;
      const text = textOf(m).trim();
      if (m.role === 'user') q = text;
      else if (q && text) { out.push({ q: q.slice(0, 1500), a: text.slice(0, 6000) }); q = null; }
    }
    return out;
  }

  // { history: the messages to send, summary, count, earlier } (markers taken out). earlier: the
  // exchanges the summary stands for, to look up the ones a question is about (memory.js).
  function forModel(history) {
    let last = -1;
    for (let i = history.length - 1; i >= 0; i--) if (history[i] && history[i].role === 'compact') { last = i; break; }
    const after = history.slice(last + 1).filter((m) => m && m.role !== 'compact');
    const marker = last >= 0 ? history[last] : null;
    const before = history.slice(0, Math.max(0, last)).filter((m) => m && m.role !== 'compact');
    // After roll() the messages before the marker are in the saved chats; the marker knows how many.
    const count = Math.max(before.length, marker ? Number(marker.count) || 0 : 0);
    return { history: after, summary: marker ? marker.text : '', count, earlier: exchanges(before) };
  }

  // Where a new marker goes: sentFrom (the index the sent messages began at) + covers.
  function insert(history, sentFrom, covers, marker) {
    const at = Math.max(0, Math.min(history.length, sentFrom + covers));
    return [...history.slice(0, at), { role: 'compact', ...marker }, ...history.slice(at)];
  }

  // A chat that never ends would make every save and every start slower: once many messages lie
  // before the newest summary, they are to be kept with the saved chats. { old, kept } or null.
  function roll(history, at = ROLL_AT) {
    let last = -1;
    for (let i = history.length - 1; i >= 0; i--) if (history[i] && history[i].role === 'compact') { last = i; break; }
    if (last < at) return null;
    let cut = last - ROLL_KEEP; // the last of them stay on screen
    while (cut > 0 && history[cut].role !== 'user') cut--;
    return cut > 0 ? { old: history.slice(0, cut), kept: history.slice(cut) } : null;
  }

  const api = { forModel, insert, exchanges, textOf, sentText, roll };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiCompact = api;
})(typeof self !== 'undefined' ? self : this);
