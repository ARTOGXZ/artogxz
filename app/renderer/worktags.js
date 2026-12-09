'use strict';
// The tag the model writes to put a note or a code file into the Work tab (work-ui.js):
//   <work_doc name="plan.md" lang="markdown" mode="replace">the whole text</work_doc>
//   mode="append" adds to the end of that document instead.
// The app writes it into the Work tab at once (with Undo); nothing leaves the computer.
// parse() lists them; display() turns them into a short line for the chat; strip() is for speech.
(function (root) {
  const TAG = /<work_doc\b([^>]*)>([\s\S]*?)<\/work_doc\s*>/gi;
  const OPEN_END = /<work_doc\b[\s\S]*$/i; // a tag still being written
  const PARTIAL_END = /<\/?(w|wo|wor|work|work_\w*)?$/i;
  const MAX = 4;
  const MAX_CHARS = 200000;

  function readAttrs(s) {
    const out = {};
    String(s || '').replace(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g, (_m, k, a, b, c) => {
      out[k.toLowerCase()] = (a != null ? a : b != null ? b : c).trim();
      return '';
    });
    return out;
  }

  // A code fence around the whole body is taken off (models often add one).
  function unfence(body) {
    const t = String(body || '').replace(/^\n+|\s+$/g, '');
    const m = t.match(/^```[\w+#.-]*\n([\s\S]*?)\n```$/);
    return m ? m[1] : t;
  }

  function parse(text) {
    const out = [];
    String(text || '').replace(TAG, (m, attrs, body) => {
      const a = readAttrs(attrs);
      const name = String(a.name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 80);
      if (!name || out.length >= MAX) return m;
      out.push({ name, lang: String(a.lang || '').toLowerCase().slice(0, 20), mode: a.mode === 'append' ? 'append' : 'replace', text: unfence(body).slice(0, MAX_CHARS) });
      return m;
    });
    return out;
  }

  const esc = (s) => String(s).replace(/([\\[\]*_`<>])/g, '\\$1');

  function display(text, { streaming = false } = {}) {
    let out = String(text || '').replace(TAG, (m, attrs) => {
      const a = readAttrs(attrs);
      if (!a.name) return '';
      return `\n\n*✎ ${a.mode === 'append' ? 'Added to' : 'Wrote'} “${esc(a.name)}” in the Work tab*\n\n`;
    });
    if (streaming) out = out.replace(OPEN_END, '\n\n*✎ Writing in the Work tab…*').replace(PARTIAL_END, '');
    return out;
  }

  function strip(text) {
    return String(text || '').replace(TAG, (m, attrs) => ` (written in the Work tab: ${readAttrs(attrs).name || 'a document'}) `).replace(OPEN_END, '');
  }

  // Earlier answers, as the model reads them again: a document it wrote is a short line (the
  // current text is in the Work tab note), so it doesn't fill the context.
  function forModel(history) {
    return history.map((m) => (m.role !== 'assistant' || !Array.isArray(m.parts) ? m : {
      ...m, parts: m.parts.map((p) => (p.type === 'text' && /<work_doc\b/i.test(p.text) ? { ...p, text: p.text.replace(TAG, (x, attrs) => `[Wrote "${readAttrs(attrs).name || 'a document'}" in the Work tab.]`) } : p)),
    }));
  }

  const api = { parse, display, strip, forModel, readAttrs, unfence, MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiWorkTags = api;
})(typeof self !== 'undefined' ? self : this);
