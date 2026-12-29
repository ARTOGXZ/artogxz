'use strict';
// One main chat. The chat on the computer and the chat on a paired phone are the same one while
// the vault is unlocked, and the chats before it can be scrolled back to. How a model that reads
// only a few thousand tokens keeps up with it:
//   - the newest messages word for word,
//   - a summary of the older part (lib/compact.js),
//   - the older exchanges that match the question, word for word (memory.js earlierBlock for this
//     chat, pastChatsBlock for the chats before it).
// This file is the phone's side: what it is shown, and what it adds (main.js, lib/remote.js).

const CompactView = require('../renderer/compact');
const WorkTags = require('../renderer/worktags');
const MessageTags = require('../renderer/messagetags');
const DoTags = require('../renderer/dotags');
const FileTags = require('../renderer/filetags');

const SHOWN = 80; // messages of the current chat a phone gets
const UNSAVED_MS = 10 * 60 * 1000;

const isTurn = (m) => Boolean(m) && (m.role === 'user' || m.role === 'assistant');

// The commands and documents in an answer as the computer shows them. The phone page itself
// handles the tags it knows (memories, files, searches, drafts of templates).
function phoneText(m) {
  const text = CompactView.textOf(m);
  if (m.role !== 'assistant') return text;
  return DoTags.display(MessageTags.display(WorkTags.display(text)), { results: m.actions && m.actions.length ? m.actions : null });
}

function forPhone(history) {
  const turns = history.filter(isTurn);
  return {
    left: Math.max(0, turns.length - SHOWN), // older messages of this chat, on the computer only
    messages: turns.slice(-SHOWN).map((m) => {
      const d = m.display || {};
      const chips = [...(d.chips || []), ...(d.thumbs && d.thumbs.length ? [`📷 ${d.thumbs.length}`] : [])];
      return { mid: m.mid || '', role: m.role, text: phoneText(m), ...(m.role === 'user' ? { chips } : { sources: m.sources || [], skill: m.skill || null, stopped: Boolean(m.stopped) }) };
    }),
  };
}

// What the model is sent for a question from the phone: the same as for one from the computer.
function conversation(stored, question) {
  const c = CompactView.forModel(stored);
  const sent = FileTags.forModel(WorkTags.forModel(DoTags.forModel(c.history)))
    .filter((m) => isTurn(m) && Array.isArray(m.parts)).map(({ role, parts }) => ({ role, parts }));
  return {
    history: [...sent, question],
    summary: c.summary ? { text: c.summary, count: c.count, earlier: c.earlier } : null,
    sentFrom: stored.length - c.history.length,
  };
}

// The phone's question as the computer's chat keeps it.
function userMessage(question, { mid = '', device = 'phone' } = {}) {
  const files = question.parts.filter((p) => p.type === 'text' && /^File "[^"]+"/.test(p.text || ''));
  const text = question.parts.filter((p) => p.type === 'text' && !files.includes(p)).map((p) => p.text).join('\n').trim();
  const chips = [`📱 ${device}`, ...files.map((p) => `📄 ${p.text.match(/^File "([^"]+)"/)[1]}`), ...(question.parts.some((p) => p.type === 'audio') ? ['🎤 Spoken question'] : [])];
  return { role: 'user', mid, parts: question.parts, display: { text, thumbs: question.parts.filter((p) => p.type === 'image').map((p) => p.url), chips } };
}

// The questions and answers of a phone's own chat, for the main chat: [{ user, assistant }]. Only
// whole exchanges, as text. What a phone sends as an answer is not one Aeva just wrote, so her
// command tags are taken out of it, and there are no buttons, sources or files.
const MAX_JOINED = 40;
const TAGS = /<\/?(?:do|search|point|remember|forget|save|work_doc|message_draft|new_template|new_skill|vault_[a-z]+|ignore)\b[^<>]*>?/gi;
function plain(t, max) {
  let out = String(t || '');
  for (let was = ''; was !== out;) { was = out; out = out.replace(TAGS, ''); } // also one left by taking out another
  return out.slice(0, max);
}
function fromPhone(messages, { device = 'phone' } = {}) {
  const out = [];
  let q = null;
  for (const m of (Array.isArray(messages) ? messages : []).slice(-2 * MAX_JOINED)) {
    if (!m || typeof m.text !== 'string') { q = null; continue; }
    if (m.role === 'user') q = /^[\w-]{8,64}$/.test(String(m.mid || '')) && m.text.trim() ? m : null;
    else if (m.role === 'assistant' && q) {
      const text = plain(m.text, 20000).trim() || '(no answer)';
      out.push({
        user: userMessage({ role: 'user', parts: [{ type: 'text', text: String(q.text).slice(0, 8000) }] }, { mid: String(q.mid), device }),
        assistant: { role: 'assistant', mid: String(q.mid), parts: [{ type: 'text', text }], display: { text }, sources: [], skill: null, memory: [], files: [], drafts: [], actions: [] },
      });
      q = null;
    } else q = null;
  }
  return out;
}

// Follows one answer to a phone. event() sees every message sent to the phone and returns the
// exchange once it is complete: { user, assistant, compact?, base, last }.
class Exchange {
  constructor({ stored, sentFrom, length, question, mid, device }) {
    Object.assign(this, { stored, sentFrom, length, mid });
    this.user = userMessage(question, { mid, device });
    this.text = '';
    this.sources = [];
    this.skill = null;
    this.marker = null;
  }

  event(ev) {
    if (ev.type === 'delta') this.text += ev.content || '';
    else if (ev.type === 'sources') this.sources = ev.sources || [];
    else if (ev.type === 'skill') this.skill = ev.skill || null;
    else if (ev.type === 'condensed' && Number(ev.index) === this.length - 1) this.user.parts = ev.parts;
    else if (ev.type === 'compact') this.marker = { from: this.sentFrom, covers: Number(ev.covers) || 0, text: String(ev.text || ''), count: ev.count, by: ev.by };
    const text = this.text.trim();
    if (ev.type !== 'done' || ev.ignored || (ev.stopped && !text)) return null;
    const shown = text || '(no answer)';
    return {
      base: this.stored.length,
      last: CompactView.textOf(this.stored[this.stored.length - 1]),
      compact: this.marker,
      user: this.user,
      assistant: {
        role: 'assistant', mid: this.mid, parts: [{ type: 'text', text: shown }], display: { text: shown },
        sources: ev.sources || this.sources, skill: ev.skill || this.skill, memory: ev.memory || [], files: ev.files || [], drafts: ev.drafts || [],
        actions: ev.actions || [], cloud: ev.cloud || null, stopped: Boolean(ev.stopped), viaTor: Boolean(ev.viaTor),
      },
    };
  }
}

// Exchanges from a phone the computer's window hasn't saved yet (it may be writing an answer of
// its own): the phone's next question still sees them.
class Unsaved {
  constructor(now = Date.now) { this.now = now; this.list = []; }
  add(x) { this.list.push({ at: this.now(), x }); }
  clear() { this.list = []; }
  // The window saved the chat: what is in it isn't waiting any more. Without this, it would come
  // back in the next chat when that one starts before the phone asks for the chat again.
  saved(history) {
    const have = new Set((Array.isArray(history) ? history : []).map((m) => m && m.mid).filter(Boolean));
    this.list = this.list.filter(({ at, x }) => this.now() - at < UNSAVED_MS && !have.has(x.user.mid));
  }

  merge(stored) {
    this.saved(stored);
    return this.list.length ? [...stored, ...this.list.flatMap(({ x }) => [x.user, x.assistant])] : stored;
  }
}

module.exports = { fromPhone, forPhone, phoneText, conversation, userMessage, Exchange, Unsaved, SHOWN };
