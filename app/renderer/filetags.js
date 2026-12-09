'use strict';
// The tags the model writes to work with files and folders in the vault's Files (main.js,
// lib/vaultfiles.js). Paths are inside Files, with "/" between folders:
//   <vault_folder path="Projects/Website"/>                         make a folder
//   <vault_file path="Projects/Website/index.html">content</vault_file>  create or replace a file
//   <vault_edit path="Notes/todo.md"><find>old</find><replace>new</replace></vault_edit>  change part of one
//   <vault_move from="Old name.md" to="Archive/New name.md"/>       rename or move
//   <vault_delete path="Drafts/old.txt"/>                           delete (only after the user confirms)
// parse() lists them; display() turns them into short lines for the chat; strip() is for speech.
(function (root) {
  const TAG = /<vault_(folder|file|edit|move|delete)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/vault_\1\s*>)/gi;
  const OPEN_END = /<vault_(file|edit)\b[^>]*>(?![\s\S]*<\/vault_\1\s*>)[\s\S]*$/i; // still being written
  const PARTIAL_END = /<\/?(v|va|vau|vaul|vault|vault_\w*)(\s[^>]*)?$/i;
  const MAX = 20;
  const MAX_CHARS = 1000000;

  function readAttrs(s) {
    const out = {};
    String(s || '').replace(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+))/g, (_m, k, a, b, c) => {
      out[k.toLowerCase()] = (a != null ? a : b != null ? b : c).trim();
      return '';
    });
    return out;
  }

  // A path inside Files: folders and a name, nothing that climbs out or is hidden.
  function cleanPath(p) {
    const parts = String(p || '').replace(/\\/g, '/').replace(/^\/*(Files\/)?/i, '').split('/')
      .map((x) => x.replace(/[\u0000-\u001f<>:"|?*]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, ''))
      .filter((x) => x && x !== '..' && x !== '.');
    return parts.join('/').slice(0, 300);
  }

  function unfence(body) {
    const t = String(body || '').replace(/^\n+|\s+$/g, '');
    const m = t.match(/^```[\w+#.-]*\n([\s\S]*?)\n```$/);
    return m ? m[1] : t;
  }

  function edits(body) {
    const out = [];
    String(body || '').replace(/<find>\n?([\s\S]*?)\n?<\/find>\s*<replace>\n?([\s\S]*?)\n?<\/replace>/gi, (m, f, r) => { if (f) out.push({ find: f, replace: r }); return m; });
    return out;
  }

  function toOp(kind, attrs, body) {
    const a = readAttrs(attrs);
    const k = kind.toLowerCase();
    if (k === 'move') {
      const from = cleanPath(a.from);
      const to = cleanPath(a.to);
      return from && to && from !== to ? { op: 'move', from, to } : null;
    }
    const path = cleanPath(a.path || a.name);
    if (!path) return null;
    if (k === 'folder') return { op: 'folder', path };
    if (k === 'delete') return { op: 'delete', path };
    if (k === 'edit') { const e = edits(body); return e.length ? { op: 'edit', path, edits: e } : null; }
    return { op: 'file', path, text: unfence(body).slice(0, MAX_CHARS) };
  }

  function parse(text) {
    const out = [];
    String(text || '').replace(TAG, (m, kind, attrs, body) => {
      const op = toOp(kind, attrs, body);
      if (op && out.length < MAX) out.push(op);
      return m;
    });
    return out;
  }

  const esc = (s) => String(s).replace(/([\\[\]*_`<>])/g, '\\$1');
  const shown = (p) => esc(String(p).split('/').join(' › '));

  // results: what the app did with each, in order (main.js), to say done, waiting or not done.
  function display(text, { streaming = false, results = null } = {}) {
    let i = 0;
    let out = String(text || '').replace(TAG, (m, kind, attrs, body) => {
      const op = toOp(kind, attrs, body);
      if (!op) return '';
      const r = results ? results[i++] : null;
      const state = !r ? 'done' : r.pending ? 'pending' : r.ok ? 'done' : 'not';
      const what = {
        folder: { done: `📁 Made the folder ${shown(op.path)}`, pending: `📁 To make the folder ${shown(op.path)} (confirm below)`, not: `📁 Couldn't make ${shown(op.path)}` },
        file: { done: `📄 ${r && r.replaced ? 'Updated' : 'Saved'} ${shown(op.path)} in the vault`, pending: `📄 To save ${shown(op.path)} (confirm below)`, not: `📄 Not saved: ${shown(op.path)}` },
        edit: { done: `✏️ Changed ${shown(op.path)}`, pending: `✏️ To change ${shown(op.path)} (confirm below)`, not: `✏️ Not changed: ${shown(op.path)}` },
        move: { done: `📦 Moved ${shown(op.from || '')} to ${shown(op.to || '')}`, pending: `📦 To move ${shown(op.from || '')} to ${shown(op.to || '')} (confirm below)`, not: `📦 Not moved: ${shown(op.from || '')}` },
        delete: { done: `🗑️ Deleted ${shown(op.path)}`, pending: `🗑️ To delete ${shown(op.path)} (confirm below)`, not: `🗑️ Not deleted: ${shown(op.path)}` },
      }[op.op][state];
      const why = state === 'not' && r && r.message ? ` (${esc(r.message)})` : '';
      return `\n\n*${what}${why}*\n\n`;
    });
    if (streaming) {
      out = out.replace(OPEN_END, (m) => {
        const a = readAttrs((m.match(/^<vault_\w+\b([^>]*)>/i) || [])[1]);
        return `\n\n*📄 Writing ${shown(cleanPath(a.path || a.name))} in the vault…*\n\n`;
      }).replace(PARTIAL_END, '');
    }
    return out;
  }

  function strip(text) {
    return String(text || '').replace(TAG, (m, kind) => ` (${{ folder: 'folder made', file: 'file saved', edit: 'file changed', move: 'file moved', delete: 'file to delete' }[kind.toLowerCase()]}) `)
      .replace(OPEN_END, '');
  }

  // Earlier answers as the model reads them again: a file it wrote is a short line.
  function forModel(history) {
    return history.map((m) => (m.role !== 'assistant' || !Array.isArray(m.parts) ? m : {
      ...m, parts: m.parts.map((p) => (p.type === 'text' && /<vault_(file|edit)\b/i.test(p.text) ? { ...p, text: p.text.replace(TAG, (x, kind, attrs, body) => {
        const op = toOp(kind, attrs, body);
        if (!op || !['file', 'edit'].includes(op.op)) return x;
        return `[${op.op === 'file' ? 'Saved' : 'Changed'} "${op.path}" in the vault.]`;
      }) } : p)),
    }));
  }

  const api = { parse, display, strip, forModel, cleanPath, edits, readAttrs, MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiFileTags = api;
})(typeof self !== 'undefined' ? self : this);
