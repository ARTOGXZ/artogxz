'use strict';
// Some models (MiMo) were trained to call tools in a format of their own, and at times write that
// instead of Aeva's <do> tags, whatever the instructions say:
//   <tool_call><function=find_file><parameter=query>budget</parameter></function></tool_call>
//   <tool_call><function=do action="copy" text="Hello"/></function></tool_call>   (half its own, half Aeva's)
// Unread, the command is not carried out and the raw text is shown. Here it becomes the tag Aeva
// knows (<do action="find_file" query="budget"/>, or <search>…</search>) while the answer comes in,
// so everything after it (lib/asked.js, lib/safety.js, Confirm) works on it as on any other tag.
// Used only for models marked "nativeCalls" in catalog.json.

const START = /<tool_call\b[^>]*>|<function\s*=/i;
const CALL = /<function\s*=\s*([^>\s/]*)([^>]*)>([\s\S]*?)<\/function\s*>/gi;
const ATTR = /([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const PARAM = /<parameter\s*=\s*([^>\s]*)\s*>([\s\S]*?)<\/parameter\s*>/gi;
const SEARCHES = ['search', 'web_search', 'websearch'];
const MAX_HELD = 20000; // a call longer than this is not one

// A value as a tag attribute: no ">" (it would end the tag) and only one kind of quote.
function attr(key, value) {
  const v = String(value).trim().replace(/>/g, '\u203a');
  return v.includes('"') && !v.includes("'") ? ` ${key}='${v}'` : ` ${key}="${v.replace(/"/g, "'")}"`;
}

// The finished calls in a block -> Aeva's tags. A call that was cut off gives nothing.
function toTags(block) {
  const out = [];
  for (const [, name, attrs, body] of block.matchAll(CALL)) {
    const params = {};
    for (const [, k, a, b] of attrs.matchAll(ATTR)) params[k.toLowerCase()] = a != null ? a : b;
    for (const [, k, v] of body.matchAll(PARAM)) if (/^[\w-]+$/.test(k)) params[k.toLowerCase()] = v;
    // <function=do><parameter=action>timer</parameter>… : the tag's own name used as the tool's.
    let action = name.toLowerCase();
    if (action === 'do') action = String(params.action || '').trim().toLowerCase();
    delete params.action;
    if (!/^[\w-]+$/.test(action)) continue;
    if (SEARCHES.includes(action)) {
      const q = String(params.query || params.q || '').replace(/[<>]/g, ' ').trim();
      if (q) out.push(`<search>${q}</search>`);
    } else out.push(`<do action="${action}"${Object.entries(params).map(([k, v]) => attr(k, v)).join('')}/>`);
  }
  return out.join('\n');
}

class ToolCalls {
  constructor() { this.held = ''; }

  // The next piece of the answer -> what can be passed on now.
  push(piece) {
    this.held += piece;
    let out = '';
    for (;;) {
      const m = START.exec(this.held);
      if (!m) {
        // Nothing yet: only a beginning that may still become a call is kept back.
        const at = this.held.lastIndexOf('<');
        const keep = at >= 0 && /^<(?:t(?:o(?:o(?:l(?:_(?:c(?:a(?:l(?:l[^>]*)?)?)?)?)?)?)?)?|f(?:u(?:n(?:c(?:t(?:i(?:o(?:n\s*)?)?)?)?)?)?)?)?$/i.test(this.held.slice(at)) ? at : this.held.length;
        out += this.held.slice(0, keep);
        this.held = this.held.slice(keep);
        return out;
      }
      out += this.held.slice(0, m.index);
      this.held = this.held.slice(m.index);
      const wrapped = /^<tool_call/i.test(this.held);
      const end = (wrapped ? /<\/tool_call\s*>/i : /<\/function\s*>/i).exec(this.held);
      if (!end) {
        if (this.held.length > MAX_HELD) { out += this.held; this.held = ''; }
        return out;
      }
      const to = end.index + end[0].length;
      out += toTags(this.held.slice(0, to));
      this.held = this.held.slice(to);
    }
  }

  // The answer is over: a call whose last closing tag is missing still counts; half a call doesn't.
  end() {
    const rest = this.held;
    this.held = '';
    return START.test(rest) ? toTags(rest) : rest;
  }
}

// The same for the pieces an engine's chat() yields ({ content, … }).
async function* translate(stream) {
  const calls = new ToolCalls();
  for await (const d of stream) yield d.content ? { ...d, content: calls.push(d.content) } : d;
  const rest = calls.end();
  if (rest) yield { content: rest, reasoning: '', finish: null };
}

module.exports = { ToolCalls, translate, toTags };
