'use strict';
// Templates: saved prompts the user picks for a question ("/" in the message box or the
// template button). A template has short instructions, optionally one example of input
// and output (small models follow an example better than a list of rules), an answer
// length, and whether to attach a screenshot. It applies to that one question: its text
// goes in front of the question, so the system prompt stays the same and the engine can
// reuse its cache.
//
// Stored in data/templates.json on the drive (not encrypted, like the preferences).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIMITS = { name: 40, instructions: 2000, example: 1000 };
const LENGTHS = ['short', 'normal', 'long'];
const MAX_TEMPLATES = 50;

const DEFAULTS = [
  {
    id: 'summarise', icon: '📝', name: 'Summarise', length: 'short', screen: false,
    instructions: 'Summarise what I give you (text, a file or a page) in 3 to 5 bullet points. Start with the main point. Keep names, numbers and dates exactly as written. Do not add anything that is not in it.',
    exampleIn: '', exampleOut: '',
  },
  {
    id: 'rewrite', icon: '✏️', name: 'Rewrite clearly', length: 'normal', screen: false,
    instructions: 'Rewrite my text so it is clear and concise. Keep my meaning, facts and tone. Reply with only the rewritten text.',
    exampleIn: 'hey so i was wondering if maybe we could possibly move the meeting to like thursday if thats ok with everyone?',
    exampleOut: 'Could we move the meeting to Thursday, if that works for everyone?',
  },
  {
    id: 'reply', icon: '💬', name: 'Reply to a message', length: 'short', screen: false,
    instructions: 'Write a short reply to the message I paste. Polite and direct, in the language of the message. Reply with only the reply text.',
    exampleIn: 'Hi! Are you still able to send the designs by Friday? Thanks, Sam',
    exampleOut: 'Hi Sam, yes, the designs will be with you by Friday. Best,',
  },
  {
    id: 'screen-steps', icon: '🖥️', name: 'Show me how (screen)', length: 'normal', screen: true,
    instructions: 'Look at the screenshot and tell me step by step how to do what I ask. Number the steps, one action each, and point at where to click for each step.',
    exampleIn: '', exampleOut: '',
  },
  {
    id: 'translate', icon: '🌐', name: 'Translate to English', length: 'normal', screen: false,
    instructions: 'Translate what I give you into natural English. Keep names and numbers. Reply with only the translation.',
    exampleIn: '', exampleOut: '',
  },
];

const clip = (v, n) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, n);

function clean(t) {
  const name = clip(t.name, LIMITS.name);
  const instructions = clip(t.instructions, LIMITS.instructions);
  if (!name) throw new Error('A template needs a name.');
  if (!instructions) throw new Error('A template needs instructions.');
  return {
    id: /^[\w-]{1,40}$/.test(String(t.id || '')) ? t.id : crypto.randomBytes(6).toString('hex'),
    icon: clip(t.icon, 4) || '📋',
    name,
    instructions,
    exampleIn: clip(t.exampleIn, LIMITS.example),
    exampleOut: clip(t.exampleOut, LIMITS.example),
    length: LENGTHS.includes(t.length) ? t.length : 'normal',
    screen: Boolean(t.screen),
  };
}

// The note put in front of the question.
function noteFor(t) {
  const lines = [`[Template "${t.name}", chosen by the user for this question. Follow it.]`, t.instructions];
  if (t.exampleIn && t.exampleOut) lines.push(`Example of what is wanted:\nInput: ${t.exampleIn}\nOutput: ${t.exampleOut}`);
  if (t.length === 'short') lines.push('Keep the answer short.');
  return lines.join('\n');
}

// Answer token limit for a template's length, within the mode's limit.
function maxTokensFor(t, tierMax) {
  if (!t || t.length === 'normal') return tierMax;
  if (t.length === 'short') return Math.min(tierMax, 400);
  return tierMax; // long: the most the mode allows
}

class Templates {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'templates.json');
  }

  list() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(saved)) return saved.map((t) => { try { return clean(t); } catch { return null; } }).filter(Boolean);
    } catch { /* first run, or unreadable: the defaults */ }
    return DEFAULTS.map(clean);
  }

  get(id) {
    return this.list().find((t) => t.id === id) || null;
  }

  write(list) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
    fs.renameSync(tmp, this.file);
    return list;
  }

  save(t) {
    const list = this.list();
    const item = clean(t);
    const at = list.findIndex((x) => x.id === item.id);
    if (at >= 0) list[at] = item;
    else if (list.length >= MAX_TEMPLATES) throw new Error(`At most ${MAX_TEMPLATES} templates.`);
    else list.push(item);
    return this.write(list);
  }

  remove(id) {
    return this.write(this.list().filter((t) => t.id !== id));
  }

  reset() {
    return this.write(DEFAULTS.map(clean));
  }
}

module.exports = { Templates, DEFAULTS, LIMITS, noteFor, maxTokensFor, clean };
