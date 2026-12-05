'use strict';
// The tags the model uses to keep memories and notes in the encrypted vault:
//   <remember section="Preferences">one short fact</remember>
//   <forget>a fact that is wrong or no longer true</forget>
//   <save folder="Recipes" title="Lemon pasta">Markdown content</save>
// parse() turns them into actions for the app to carry out; display() turns them
// into readable markers for the chat. Both list them in the same order.
(function (root) {
  const TAG = /<(remember|forget|save)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;

  function readAttrs(s) {
    const out = {};
    String(s || '').replace(/(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g, (_m, k, a, b, c) => {
      out[k.toLowerCase()] = (a != null ? a : b != null ? b : c).trim();
      return '';
    });
    return out;
  }

  const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim();

  function toAction(tag, attrs, body) {
    const t = tag.toLowerCase();
    const a = readAttrs(attrs);
    const text = String(body).trim();
    if (!text) return null;
    if (t === 'remember') return { kind: 'remember', section: a.section || '', text: oneLine(text).slice(0, 300) };
    if (t === 'forget') return { kind: 'forget', text: oneLine(text).slice(0, 300) };
    return { kind: 'save', folder: a.folder || '', title: a.title || '', text: text.slice(0, 100000) };
  }

  function parse(text) {
    const actions = [];
    String(text || '').replace(TAG, (m, tag, attrs, body) => {
      const a = toAction(tag, attrs, body);
      if (a) actions.push(a);
      return m;
    });
    return actions;
  }

  const esc = (s) => String(s).replace(/([\\[\]*_`])/g, '\\$1');

  // speech: true gives what the voice reads: memories and forgotten facts are left out
  // (they are shown in the chat), and a saved note is only mentioned, not read out.
  // results: what the app did with each tag, in order (main.js). Nothing is kept until the
  // user presses Keep, so a tag waiting for that, or not kept, is labelled as such.
  function display(text, { linkable = true, speech = false, results = null } = {}) {
    let n = 0;
    let i = 0;
    const link = (label) => (linkable ? `[${label}](#mem-${n++})` : `**${label}**`);
    let out = String(text || '').replace(TAG, (m, tag, attrs, body) => {
      const a = toAction(tag, attrs, body);
      if (!a) return '';
      const r = results ? results[i++] : null;
      const state = !r ? 'done' : r.pending ? 'pending' : r.ok ? 'done' : 'not';
      if (speech) {
        // Not "Saved": the note is kept only after the user presses Keep.
        if (a.kind === 'save') return `\n\nA note for ${[a.folder || 'Notes', a.title].filter(Boolean).join(', ')} is below.\n\n`;
        return '';
      }
      const where = [a.folder || 'Notes', a.title].filter(Boolean).map(esc).join(' › ');
      const label = {
        remember: { done: `🧠 Remembered: ${esc(a.text)}`, pending: `🧠 To remember (Keep below): ${esc(a.text)}`, not: `🧠 Not remembered: ${esc(a.text)}` },
        forget: { done: `🗑️ Forgot: ${esc(a.text)}`, pending: `🗑️ To forget (Keep below): ${esc(a.text)}`, not: `🗑️ Not forgotten: ${esc(a.text)}` },
        save: { done: `💾 Saved to ${where}`, pending: `💾 To save to ${where} (Keep below)`, not: `💾 Not saved to ${where}` },
      }[a.kind][state];
      if (a.kind === 'save') return `\n\n${link(label)}\n\n${a.text}\n\n`;
      return link(label);
    });
    // While the answer is still streaming:
    out = out
      .replace(/<\/?([a-z]*)$/i, (m, p) => (['remember', 'forget', 'save'].some((t) => t.startsWith(p.toLowerCase())) ? '' : m)) // tag name being typed
      .replace(/<(remember|forget|save)\b[^>]*$/i, '') // opening tag not finished
      .replace(/<(remember|forget)\b[^>]*>[\s\S]*$/i, speech ? '' : '🧠 …') // memory being written
      .replace(/<save\b([^>]*)>/i, (_m, attrs) => {
        const a = readAttrs(attrs);
        return `\n\n💾 Saving to ${[a.folder || 'Notes', a.title].filter(Boolean).map(esc).join(' › ')}…\n\n`;
      })
      .replace(/<\/?(remember|forget|save)\b[^>]*>/gi, '');
    return { text: out };
  }

  const api = { parse, display, readAttrs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiMemTags = api;
})(typeof self !== 'undefined' ? self : this);
