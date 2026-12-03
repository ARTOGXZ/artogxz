'use strict';
// The tags the model writes when the user asks it to make a template or a skill:
//   <new_template name="Meeting notes" icon="📝" length="short">instructions</new_template>
//   <new_skill name="Weekly plan" icon="📅" when="when I ask for my weekly plan"
//              commands="calendar_list">steps</new_skill>
// Nothing is saved from these: the app shows each one as a draft, and it is saved only
// when the user presses Save (main.js, drafts). parse() lists them; display() turns them
// into a short line for the chat; strip() removes them for speech.
(function (root) {
  const TAG = /<new_(template|skill)\b([^>]*)>([\s\S]*?)<\/new_\1\s*>/gi;
  const OPEN_END = /<new_(template|skill)\b[\s\S]*$/i; // a tag still being written
  const PARTIAL_END = /<\/?(n|ne|new|new_\w*)?$/i;
  const MAX = 2;

  function readAttrs(s) {
    const out = {};
    String(s || '').replace(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g, (_m, k, a, b, c) => {
      out[k.toLowerCase()] = (a != null ? a : b != null ? b : c).trim();
      return '';
    });
    return out;
  }

  function toDraft(kind, attrs, body) {
    const a = readAttrs(attrs);
    const instructions = String(body || '').trim();
    const name = String(a.name || '').trim();
    if (!name || !instructions) return null;
    if (kind.toLowerCase() === 'template') {
      return { kind: 'template', item: { name, icon: a.icon || '📋', length: a.length || 'normal', instructions } };
    }
    return { kind: 'skill', item: { name, icon: a.icon || '🧩', when: a.when || '', actions: a.commands || a.actions || '', instructions } };
  }

  // At most MAX drafts per answer.
  function parse(text) {
    const out = [];
    String(text || '').replace(TAG, (m, kind, attrs, body) => {
      const d = toDraft(kind, attrs, body);
      if (d && out.length < MAX) out.push(d);
      return m;
    });
    return out;
  }

  const esc = (s) => String(s).replace(/([\\[\]*_`<>])/g, '\\$1');

  // streaming: hide a tag that is still being written.
  function display(text, { streaming = false } = {}) {
    let out = String(text || '').replace(TAG, (m, kind, attrs, body) => {
      const d = toDraft(kind, attrs, body);
      if (!d) return '';
      const what = d.kind === 'skill' ? 'skill' : 'template';
      return `\n\n*${d.item.icon} Drafted a ${what}: “${esc(d.item.name)}” (see below; it is saved only if you press Save)*\n\n`;
    });
    if (streaming) out = out.replace(OPEN_END, '').replace(PARTIAL_END, '');
    return out;
  }

  // For the voice: a draft is mentioned, not read out.
  function strip(text) {
    return String(text || '').replace(TAG, (m, kind) => ` (${kind.toLowerCase() === 'skill' ? 'skill' : 'template'} drafted) `)
      .replace(OPEN_END, '');
  }

  const api = { parse, display, strip, readAttrs, MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiDraftTags = api;
})(typeof self !== 'undefined' ? self : this);
