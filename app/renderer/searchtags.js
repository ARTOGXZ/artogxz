'use strict';
// The tag the model writes when it wants to look something up on the web:
//   <search>short search words</search>
// find() gives the first complete tag (the app stops the answer there, searches,
// and lets the model continue with the results). display() turns tags into a
// readable line for the chat; strip() removes them for speech.
(function (root) {
  const TAG = /<search\b[^>]*>([\s\S]*?)<\/search\s*>/gi;
  const PARTIAL_END = /<\/?(s|se|sea|sear|searc|search)?$/i; // a tag name still being typed
  const OPEN_END = /<search\b[^>]*>?[^<]*$/i;                 // a tag opened but not closed yet

  const clean = (q) => String(q).replace(/\s+/g, ' ').trim().slice(0, 200);

  function find(text) {
    TAG.lastIndex = 0;
    const m = TAG.exec(String(text || ''));
    if (!m) return null;
    const query = clean(m[1]);
    return { query, index: m.index, end: m.index + m[0].length };
  }

  function all(text) {
    return [...String(text || '').matchAll(TAG)].map((m) => clean(m[1])).filter(Boolean);
  }

  const esc = (s) => String(s).replace(/([\\[\]*_`<>])/g, '\\$1');

  // streaming: the answer is still coming in, so a tag at the very end is in progress.
  function display(text, { streaming = false } = {}) {
    const s = String(text || '');
    let out = s.replace(TAG, (m, q, offset) => {
      const query = clean(q);
      if (!query) return '';
      const last = !s.slice(offset + m.length).trim();
      const label = streaming && last ? `🔎 Searching the web for “${esc(query)}”…` : `🔎 Searched the web for “${esc(query)}”`;
      return `\n\n*${label}*\n\n`;
    });
    if (streaming) out = out.replace(OPEN_END, '\n\n*🔎 Searching the web…*').replace(PARTIAL_END, '');
    return out;
  }

  function strip(text) {
    return String(text || '').replace(TAG, ' ').replace(OPEN_END, '').replace(PARTIAL_END, '');
  }

  // [1], [2] citations become links to the sources the app found.
  function linkCitations(text, sources) {
    if (!sources || !sources.length) return text;
    const byN = new Map(sources.map((x) => [x.n, x.url]));
    return String(text).replace(/\[(\d{1,2})\](?!\()/g, (m, n) => (byN.has(Number(n)) ? `[[${n}]](${byN.get(Number(n))})` : m));
  }

  const api = { find, all, display, strip, linkCitations };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiSearchTags = api;
})(typeof self !== 'undefined' ? self : this);
