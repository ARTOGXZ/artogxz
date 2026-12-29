'use strict';
// The tag the model writes to put a note or a code file into the Work tab (work-ui.js):
//   <work_doc name="plan.md" lang="markdown" mode="replace">the whole text</work_doc>
//   mode="append" adds to the end of that document instead.
//   mode="edit" changes parts of it: <find>exact old text</find><replace>new text</replace>, repeated
//   (far less to write than the whole document again).
// partial() reads the tag still being written, so the Work tab shows the code as it is written.
// The app writes it into the Work tab at once (with Undo); nothing leaves the computer.
// parse() lists them; display() turns them into a short line for the chat; strip() is for speech.
(function (root) {
  const TAG = /<work_doc\b([^>]*)>([\s\S]*?)<\/work_doc\s*>/gi;
  const OPEN_END = /<work_doc\b[\s\S]*$/i; // a tag still being written
  const PARTIAL_END = /<\/?(w|wo|wor|work|work_\w*)?$/i;
  const MAX = 8;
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

  // A name may hold folders: "Scenes/Act 1/Scene 2.md" (each part cleaned, no "..").
  function cleanName(n) {
    const parts = String(n || '').split(/[\\/]+/).map((x) => x.replace(/[:*?"<>|\u0000-\u001f]/g, '').trim()).filter((x) => x && x !== '.' && x !== '..');
    return parts.map((x) => x.slice(0, 60)).join('/').slice(0, 160);
  }
  const cleanProject = (p) => String(p || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 60);

  function parse(text) {
    const out = [];
    String(text || '').replace(TAG, (m, attrs, body) => {
      const a = readAttrs(attrs);
      const name = cleanName(a.name);
      if (!name || out.length >= MAX) return m;
      const mode = ['append', 'edit'].includes(a.mode) ? a.mode : 'replace';
      const item = { name, lang: String(a.lang || '').toLowerCase().slice(0, 20), mode, text: mode === 'edit' ? '' : unfence(body).slice(0, MAX_CHARS) };
      if (cleanProject(a.project)) item.project = cleanProject(a.project); // only when given
      if (mode === 'edit') item.edits = edits(body);
      out.push(item);
      return m;
    });
    return out;
  }

  // <find>…</find><replace>…</replace> pairs of an edit.
  function edits(body) {
    const out = [];
    String(body || '').replace(/<find>\n?([\s\S]*?)\n?<\/find>\s*<replace>\n?([\s\S]*?)\n?<\/replace>/gi, (m, f, r) => { if (f) out.push({ find: f, replace: r }); return m; });
    return out;
  }

  // Apply edits to a text: { text, missed: [find texts not found] }. Exact match first, then
  // ignoring differences in spaces at line ends and indentation.
  function applyEdits(text, list) {
    let t = String(text || '');
    const missed = [];
    for (const e of list || []) {
      if (t.includes(e.find)) { t = t.replace(e.find, () => e.replace); continue; }
      const norm = (s) => s.split('\n').map((l) => l.trim()).join('\n');
      const lines = t.split('\n');
      const want = norm(e.find).split('\n');
      let hit = -1;
      for (let i = 0; i + want.length <= lines.length && hit < 0; i++) {
        if (lines.slice(i, i + want.length).map((l) => l.trim()).join('\n') === want.join('\n')) hit = i;
      }
      if (hit < 0) { missed.push(e.find); continue; }
      lines.splice(hit, want.length, ...String(e.replace).split('\n'));
      t = lines.join('\n');
    }
    return { text: t, missed };
  }

  // The tag being written right now (an answer still streaming): { name, lang, mode, text } with
  // the text so far, or null. For mode="edit" the text is empty (the edits apply at the end).
  function partial(text) {
    const s = String(text || '');
    const at = s.search(/<work_doc\b[^>]*>(?![\s\S]*<\/work_doc\s*>)[\s\S]*$/i);
    if (at < 0) return null;
    const m = s.slice(at).match(/^<work_doc\b([^>]*)>([\s\S]*)$/i);
    if (!m) return null;
    const a = readAttrs(m[1]);
    const name = cleanName(a.name);
    if (!name) return null;
    const mode = ['append', 'edit'].includes(a.mode) ? a.mode : 'replace';
    // The body so far: an opening code fence taken off, and a closing tag being typed left out.
    let body = m[2].replace(/^\n+/, '').replace(/^```[\w+#.-]*\n?/, '').replace(/<\/?w?o?r?k?_?d?o?c?$/i, '');
    body = body.replace(/\n```\s*$/, '');
    return { name, project: cleanProject(a.project), lang: String(a.lang || '').toLowerCase().slice(0, 20), mode, text: mode === 'edit' ? '' : body };
  }

  const esc = (s) => String(s).replace(/([\\[\]*_`<>])/g, '\\$1');

  function display(text, { streaming = false } = {}) {
    let out = String(text || '').replace(TAG, (m, attrs) => {
      const a = readAttrs(attrs);
      if (!a.name) return '';
      return `\n\n*✎ ${a.mode === 'append' ? 'Added to' : a.mode === 'edit' ? 'Changed' : 'Wrote'} “${esc(a.name)}” in the Work tab*\n\n`;
    });
    if (streaming) out = out.replace(OPEN_END, '\n\n*✎ Writing in the Work tab…*').replace(PARTIAL_END, '');
    return out;
  }

  function strip(text) {
    return String(text || '').replace(TAG, (m, attrs) => ` (written in the Work tab: ${readAttrs(attrs).name || 'a document'}) `).replace(OPEN_END, '');
  }

  // Earlier answers, as the model reads them again: a document it wrote is a short line (the
  // current text is in the Work tab note), so it doesn't fill the context.
  // SVG drawing code left in the chat (a code block, or bare) is a short line too: a model with a
  // small context would otherwise read every earlier drawing again before each answer.
  function shortenText(t) {
    let s = String(t);
    if (/<work_doc\b/i.test(s)) s = s.replace(TAG, (x, attrs) => `[Wrote "${readAttrs(attrs).name || 'a document'}" in the Work tab.]`);
    s = s.replace(/<work_doc\b([^>]*)>(?![\s\S]*<\/work_doc\s*>)[\s\S]*$/i, (x, attrs) => `[Started "${readAttrs(attrs).name || 'a document'}" in the Work tab; the answer was cut off there.]`);
    s = s.replace(/```(?:svg|xml|html)?[^\n]*\n\s*<svg\b[\s\S]*?(?:```|$)/gi, (x) => `[An SVG drawing (${x.split('\n').length} lines) was here; the current design is in the Work tab.]`);
    s = s.replace(/<svg\b[\s\S]*?(?:<\/svg>|$)/gi, (x) => (x.length > 300 ? `[An SVG drawing (${x.split('\n').length} lines) was here.]` : x));
    return s;
  }
  function forModel(history) {
    return history.map((m) => (m.role !== 'assistant' || !Array.isArray(m.parts) ? m : {
      ...m, parts: m.parts.map((p) => (p.type === 'text' && /<work_doc\b|<svg\b/i.test(p.text) ? { ...p, text: shortenText(p.text) } : p)),
    }));
  }

  // The answer to a plain question ("What is 17 times 6?") without a drawing left in it as SVG code,
  // in a code block or bare, finished or cut off. A drawing that is all there is to the answer stays.
  function withoutDrawing(text) {
    const t = String(text || '');
    const out = t.replace(/```(?:svg|xml|html)?[^\S\n]*\n\s*<svg\b[\s\S]*?(?:```|$)/gi, '').replace(/<svg\b[\s\S]*?(?:<\/svg>|$)/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    return /[\p{L}\p{N}]/u.test(out) ? out : t;
  }

  const api = { withoutDrawing, parse, partial, edits, applyEdits, display, strip, forModel, readAttrs, unfence, cleanName, MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiWorkTags = api;
})(typeof self !== 'undefined' ? self : this);
