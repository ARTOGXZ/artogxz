'use strict';
// Learning from corrections. When the user corrects Aeva ("no, I meant Spotify", "don't open
// Safari, use your browser", "call me Arto", "keep it short from now on"), the model is asked,
// in a fixed JSON format, whether this is a lasting preference or a one-off fix of this
// answer. A lasting one is kept as one short rule, given to the model with every question
// after that, so the same mistake isn't made again.
//
// Kept encrypted inside the vault (.app/learned.json), only while it is unlocked, never in
// Incognito, and only with "Learn from how I use Aeva" on. Settings → Vault lists them; each
// can be removed. At most 40; a new rule that says the same as an old one replaces it.

const FILE = '.app/learned.json';
const MAX = 40;

// Words that usually mean the user is correcting Aeva or telling her how to do things.
// Deliberately broad: the model then decides whether anything lasting was said.
const HINT = new RegExp([
  "^(no|nope|nah|wrong|not that|not quite)\\b",
  "\\bi (said|meant|asked( you)?( for| to)?|wanted|told you)\\b",
  "\\bthat'?s (wrong|not (right|it|what i))",
  "\\bnot what i (asked|meant|wanted|said)",
  "\\byou (got it wrong|misunderstood|misheard|keep)\\b",
  "\\b(please )?(don'?t|do not|stop|never) (do|say|use|open|call|play|answer|reply|give|add|put|write|search|ask)\\b",
  "\\b(from now on|next time|in future|in the future|always (use|do|open|answer|reply|call|play|write|give|say))\\b",
  "\\b(i prefer|i'?d prefer|i like it when|i'?d rather|call me)\\b",
  "\\binstead of\\b",
].join('|'), 'i');

function looksLikeCorrection(text) {
  const t = String(text || '').trim();
  if (t.length < 4 || t.length > 600) return false;
  return HINT.test(t.replace(/^(hey |ok |okay )?(aeva|eva|ava)[,!.]?\s*/i, ''));
}

const SCHEMA = {
  type: 'object',
  properties: {
    lasting: { type: 'boolean' },
    rule: { type: 'string', maxLength: 160 },
  },
  required: ['lasting', 'rule'],
  additionalProperties: false,
};

// last: { question, answer } before the correction (either may be '').
function prompt(correction, last = {}) {
  const sys = [
    'You decide whether the user\'s latest message teaches the assistant Aeva something to remember for future conversations. Reply only with JSON.',
    'lasting=true only for how the user wants things done from now on: a name or word they use ("when I say music I mean Spotify"), how to address them, units, length or style of answers, which app or browser to use, what not to do again.',
    'lasting=false for a one-off fix of this answer: a wrong fact, a misheard word, a different choice this time, a follow-up question, or anything unclear.',
    'rule: when lasting, one short sentence for Aeva in the third person about the user, e.g. "When the user says music, they mean Spotify." or "The user wants answers in Celsius." Only what the user said; never add anything. When not lasting, rule is "".',
  ].join('\n');
  const before = [last.question ? `The user asked: ${String(last.question).replace(/\s+/g, ' ').slice(0, 400)}` : '', last.answer ? `Aeva answered: ${String(last.answer).replace(/\s+/g, ' ').slice(0, 600)}` : ''].filter(Boolean).join('\n');
  return [{ role: 'system', content: sys }, { role: 'user', content: `${before ? `${before}\n` : ''}The user's latest message: ${String(correction).replace(/\s+/g, ' ').slice(0, 600)}` }];
}

// The JSON -> a clean rule, or ''.
function parse(text) {
  let o;
  try { o = JSON.parse(String(text || '').trim()); } catch { return ''; }
  if (!o || o.lasting !== true) return '';
  const rule = clean(o.rule);
  return rule.length >= 8 ? rule : '';
}

// One plain line: no line breaks, brackets or tags that could read as instructions or markup.
function clean(s) {
  let r = String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/[<>[\]{}`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (r && !/[.!?]$/.test(r)) r += '.';
  return r;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 2));
// How much two rules share (0..1): the same rule said again replaces the old one.
function overlap(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return 0;
  let n = 0;
  for (const w of x) if (y.has(w)) n++;
  return n / Math.min(x.size, y.size);
}

class Corrections {
  // vault: { unlocked, readText(path), writeText(path, text, type) }. enabled(): setting and Incognito.
  constructor({ vault, enabled = () => true, now = () => new Date() }) {
    Object.assign(this, { vault, enabled, now });
    this.cache = null;
    this.writing = Promise.resolve();
  }

  get available() { return Boolean(this.vault && this.vault.unlocked); }

  async list() {
    if (!this.available) { this.cache = null; return []; }
    if (this.cache) return this.cache;
    let l = [];
    try { l = JSON.parse((await this.vault.readText(FILE)) || '[]'); } catch { l = []; }
    this.cache = Array.isArray(l) ? l.filter((x) => x && typeof x.rule === 'string' && x.id) : [];
    return this.cache;
  }

  async write(l) {
    this.cache = l;
    await this.vault.writeText(FILE, JSON.stringify(l), 'application/json');
  }

  // Returns the entry kept, or null. One at a time (see habits.js).
  add(rule) {
    const job = this.writing.catch(() => {}).then(async () => {
      const r = clean(rule);
      if (!r || !this.enabled() || !this.available) return null;
      const l = (await this.list()).filter((x) => norm(x.rule) !== norm(r) && overlap(x.rule, r) < 0.8);
      const e = { id: `${this.now().getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`, rule: r, at: this.now().toISOString() };
      await this.write([...l, e].slice(-MAX));
      return e;
    });
    this.writing = job;
    return job;
  }

  remove(id) {
    const job = this.writing.catch(() => {}).then(async () => {
      if (!this.available) return false;
      const l = await this.list();
      const next = l.filter((x) => x.id !== id);
      if (next.length === l.length) return false;
      await this.write(next);
      return true;
    });
    this.writing = job;
    return job;
  }

  async clear() { if (this.available) await this.write([]); }

  // For the model's instructions, or ''.
  async block() {
    if (!this.enabled() || !this.available) return '';
    const l = await this.list();
    if (!l.length) return '';
    return `What the user has taught you (follow these; the newest wins if two disagree):\n${l.map((x) => `- ${x.rule}`).join('\n')}`;
  }
}

module.exports = { Corrections, looksLikeCorrection, prompt, parse, clean, overlap, SCHEMA, FILE, MAX };
