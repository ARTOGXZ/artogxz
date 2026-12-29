'use strict';
// What the assistant remembers and the notes it saves. Everything lives inside the
// encrypted vault (lib/vault.js), as Markdown files under these vault paths:
//
//   About me.md                 facts it remembers about the user, by section
//   Notes/<Folder>/<Title>.md   notes it saved when asked, one folder per topic
//   Chats/YYYY-MM/<...>.md      text copies of finished chats
//   Files/...                   the user's own documents (added by the user, not the AI)
//   .versions/...               earlier versions of notes it replaced
//
// The assistant can only reach the vault while the user has unlocked it.

const ABOUT = 'About me.md';
const NOTES = 'Notes';
const CHATS = 'Chats';
const VECTORS = '.app/note-vectors.json'; // encrypted like everything in the vault

function normalise(v) {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}
function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length && i < b.length; i++) s += a[i] * b[i];
  return s;
}
const FILES = 'Files';
const VERSIONS = '.versions';
const SECTIONS = ['Personal', 'Preferences', 'Work and projects', 'People', 'Other'];
const LIMITS = {
  basic: { aboutChars: 800, indexEntries: 20, relevantChars: 600 },
  standard: { aboutChars: 2000, indexEntries: 50, relevantChars: 2500 },
  full: { aboutChars: 4000, indexEntries: 100, relevantChars: 6000 },
};
const MAX_CHATS = 500;    // saved chats searched by shared words
const MEANING_CHATS = 60; // of these, the newest also by meaning (their vectors are kept in the vault)
const MAX_EARLIER = 400;  // exchanges of the current chat looked through
const MAX_ACTIONS = { remember: 10, forget: 10, save: 5 };
const SAVED_SUFFIX = /\s*\(saved \d{4}-\d{2}-\d{2}\)\s*$/;
const STOP = new Set(('the and for are but not you your with this that what when where which who how can could would should '
  + 'will about from have has had was were been into them they their there here then than also just like some any all its '
  + 'please tell show give make find open note notes save saved remember want need know does did get got').split(' '));

const pad = (n) => String(n).padStart(2, '0');
const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localStamp = (d) => `${localDate(d)} ${pad(d.getHours())}-${pad(d.getMinutes())}`;
const humanDate = (d) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);

// At most max characters of a text: from its start, or around the question's words when they
// only come later (a detail deep in a long message).
function excerpt(text, max, wanted) {
  const s = String(text || '');
  if (s.length <= max) return s;
  const lower = s.toLowerCase();
  const hits = [...wanted].map((w) => lower.indexOf(w)).filter((i) => i >= 0);
  const first = hits.length ? Math.max(...hits) : 0;
  if (first < max * 0.8) return `${s.slice(0, max)}…`;
  const from = Math.max(0, Math.min(s.length - max, first - Math.floor(max / 2)));
  return `…${s.slice(from, from + max)}${from + max < s.length ? '…' : ''}`;
}

// A name that is safe as one part of a path, on every system.
function safeName(s, max = 60) {
  let n = String(s || '').normalize('NFC')
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n = `_${n}`;
  return n.slice(0, max).trim();
}

const norm = (s) => String(s).replace(SAVED_SUFFIX, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const words = (s) => (String(s).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w));

function parseAbout(text) {
  const sections = [];
  let current = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      current = { name: h[1], facts: [] };
      sections.push(current);
      continue;
    }
    const b = line.match(/^\s*[-*]\s+(.+?)\s*$/);
    if (b) {
      if (!current) { current = { name: 'Other', facts: [] }; sections.push(current); }
      current.facts.push(b[1]);
    }
  }
  return sections;
}

function renderAbout(sections) {
  const body = sections.filter((s) => s.facts.length).map((s) => `## ${s.name}\n${s.facts.map((f) => `- ${f}`).join('\n')}\n`).join('\n');
  return `# About me\n\nWhat Aeva remembers about you. You can edit or delete anything here.\n\n${body || '_Nothing yet._\n'}`;
}

class Memory {
  constructor({ vault, now = () => new Date() }) {
    this.vault = vault;
    this.now = now;
    this.embedder = null; // set by setEmbedder: finds notes by meaning, not only by words
    this.vectors = null;  // rel -> { mtime, v }, loaded from the vault while it is unlocked
    this.indexing = null;
    this.chatCache = new Map();   // rel -> { mtime, exchanges }: saved chats already read
    this.earlierVectors = new Map(); // text -> vector, for this chat's older part; never written down
    if (typeof vault.onLock === 'function') vault.onLock(() => { this.vectors = null; this.chatCache.clear(); this.earlierVectors.clear(); });
  }

  // embedder: { ready(): bool, embed(texts): Promise<number[][]>, queryPrefix, documentPrefix, minSimilarity }
  setEmbedder(embedder) {
    this.embedder = embedder;
  }

  // ---------- finding notes by meaning ----------
  // Each note gets a vector from a small embedding model; a question's vector is compared
  // with them (cosine similarity). The vectors are kept in the vault (encrypted), and in
  // memory only while it is unlocked.

  async loadVectors() {
    if (this.vectors) return this.vectors;
    this.vectors = new Map();
    this.chatVectors = new Map();
    try {
      const saved = JSON.parse((await this.vault.readText(VECTORS)) || '{}');
      if (saved.model === this.embedder.model) for (const [rel, x] of Object.entries(saved.notes || {})) this.vectors.set(rel, x);
      this.chatVectors = new Map(saved.model === this.embedder.model ? Object.entries(saved.chats || {}) : []);
    } catch { /* none yet */ }
    return this.vectors;
  }

  async saveVectors() {
    const notes = Object.fromEntries(this.vectors);
    const chats = Object.fromEntries(this.chatVectors || new Map());
    await this.vault.writeText(VECTORS, JSON.stringify({ model: this.embedder.model, notes, chats }), 'application/json');
  }

  // Adds vectors for new or changed notes (at most `limit` now) and drops deleted ones.
  async indexNotes(limit = Infinity) {
    if (!this.available || !this.embedder || !this.embedder.ready()) return 0;
    const vectors = await this.loadVectors();
    const notes = this.listNotes();
    const live = new Set(notes.map((n) => n.rel));
    let changed = false;
    for (const rel of [...vectors.keys()]) if (!live.has(rel)) { vectors.delete(rel); changed = true; }
    const todo = notes.filter((n) => !vectors.has(n.rel) || vectors.get(n.rel).mtime !== n.mtime).slice(0, limit);
    for (let i = 0; i < todo.length; i += 8) {
      const batch = todo.slice(i, i + 8);
      const texts = [];
      for (const n of batch) {
        let body = '';
        try { body = await this.readNote(n.rel); } catch { /* unreadable: title only */ }
        texts.push(`${this.embedder.documentPrefix}${n.folder} ${n.title}\n${body.slice(0, 4000)}`);
      }
      const vs = await this.embedder.embed(texts);
      batch.forEach((n, k) => vectors.set(n.rel, { mtime: n.mtime, v: normalise(vs[k]) }));
      changed = true;
    }
    if (changed && this.available) await this.saveVectors();
    return todo.length;
  }

  // rel -> similarity to the question, or null when the embedding model isn't ready.
  async similarities(question) {
    if (!this.embedder || !this.embedder.ready() || !String(question || '').trim()) return null;
    try {
      await this.indexNotes(24); // a few now; the rest in the background
      if (!this.indexing) this.indexing = this.indexNotes().catch(() => 0).finally(() => { this.indexing = null; });
      const [q] = await this.embedder.embed([`${this.embedder.queryPrefix}${String(question).slice(0, 2000)}`]);
      const qv = normalise(q);
      const out = new Map();
      for (const [rel, x] of this.vectors || []) out.set(rel, dot(qv, x.v));
      return out;
    } catch {
      return null; // fall back to words only
    }
  }

  get available() { return this.vault.unlocked; }

  // ---------- About me ----------

  async readAbout() { return parseAbout(await this.vault.readText(ABOUT)); }

  async remember(section, text) {
    const fact = String(text).replace(/^[-*\s]+/, '').replace(/\s+/g, ' ').trim();
    if (!fact) return { kind: 'remember', ok: false, error: 'empty' };
    const sections = await this.readAbout();
    if (sections.some((s) => s.facts.some((f) => norm(f) === norm(fact)))) return { kind: 'remember', ok: true, duplicate: true, rel: ABOUT, text: fact };
    const wanted = safeName(section, 40) || 'Other';
    const name = SECTIONS.find((s) => s.toLowerCase() === wanted.toLowerCase())
      || (sections.find((s) => s.name.toLowerCase() === wanted.toLowerCase()) || {}).name
      || wanted;
    let target = sections.find((s) => s.name === name);
    if (!target) {
      target = { name, facts: [] };
      sections.push(target);
      sections.sort((a, b) => (SECTIONS.indexOf(a.name) + 1 || 99) - (SECTIONS.indexOf(b.name) + 1 || 99));
    }
    target.facts.push(`${fact} (saved ${localDate(this.now())})`);
    await this.vault.writeText(ABOUT, renderAbout(sections));
    return { kind: 'remember', ok: true, rel: ABOUT, section: name, text: fact };
  }

  async forget(text) {
    const target = norm(text);
    if (!target) return { kind: 'forget', ok: false, error: 'empty' };
    const sections = await this.readAbout();
    let removed = 0;
    for (const s of sections) {
      s.facts = s.facts.filter((f) => {
        const n = norm(f);
        const match = n === target || (target.length >= 8 && n.includes(target));
        if (match) removed++;
        return !match;
      });
    }
    if (removed) await this.vault.writeText(ABOUT, renderAbout(sections));
    return { kind: 'forget', ok: removed > 0, removed, rel: ABOUT, text, error: removed ? undefined : 'not found' };
  }

  // ---------- Notes ----------

  folders() {
    const set = new Set();
    for (const it of this.vault.list(`${NOTES}/`)) set.add(it.rel.split('/')[1]);
    return [...set].sort((a, b) => a.localeCompare(b));
  }

  resolveFolder(name) {
    const safe = safeName(name, 40) || 'Notes';
    const existing = this.folders().find((f) => f.toLowerCase() === safe.toLowerCase());
    return existing || safe[0].toUpperCase() + safe.slice(1);
  }

  static titleFor(title, text) {
    const first = String(text).split(/\r?\n/).map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean);
    return safeName(title || first || 'Untitled', 80) || 'Untitled';
  }

  async save(folder, title, text) {
    const f = this.resolveFolder(folder);
    const t = Memory.titleFor(title, text);
    const rel = `${NOTES}/${f}/${t}.md`;
    let replaced = false;
    if (this.vault.find(rel)) {
      await this.vault.copy(rel, `${VERSIONS}/${f}/${t} ${localStamp(this.now())}.md`);
      replaced = true;
    }
    const content = String(text).trim().replace(new RegExp(`^#\\s+${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\n+`), '');
    await this.vault.writeText(rel, `# ${t}\n\n_Saved by Aeva on ${humanDate(this.now())}. Folder: ${f}._\n\n${content}\n`);
    return { kind: 'save', ok: true, rel, folder: f, title: t, replaced };
  }

  listNotes() {
    return this.vault.list(`${NOTES}/`).map((it) => {
      const [, folder, file] = it.rel.split('/');
      return { folder, title: file.replace(/\.md$/i, ''), rel: it.rel, mtime: it.mtime };
    });
  }

  async readNote(rel) {
    const text = (await this.vault.readText(rel)) || '';
    return text.replace(/^#\s+.*\n+/, '').replace(/^_Saved by (?:Aeva|Portable AI)[^\n]*_\n+/, '').trim();
  }

  // ---------- what the model sees ----------

  async promptBlock(tierId) {
    if (!this.available) {
      return 'Memory: the user\'s private vault (where you keep memories and notes) is locked, so you cannot remember or save anything right now. If the user asks you to remember or save something, tell them to unlock the vault with the … menu at the top, then Private vault of the chat first.';
    }
    const lim = LIMITS[tierId] || LIMITS.standard;
    let about = '';
    for (const s of await this.readAbout()) {
      for (const f of s.facts) {
        const line = `- [${s.name}] ${f.replace(SAVED_SUFFIX, '')}\n`;
        if (about.length + line.length > lim.aboutChars) { about += '- (more in About me.md)\n'; break; }
        about += line;
      }
    }
    const notes = this.listNotes().sort((a, b) => b.mtime - a.mtime);
    const index = notes.slice(0, lim.indexEntries).map((n) => `- ${n.folder} › ${n.title}`);
    if (notes.length > lim.indexEntries) index.push(`- …and ${notes.length - lim.indexEntries} more`);
    const folders = this.folders();
    return [
      'Memory: you keep memories and notes in the user\'s private, password-protected vault on their drive. The user can open and read it.',
      '- When the user tells you something worth knowing in future chats (their name, preferences, projects, people, important dates) or asks you to remember something, write <remember section="SECTION">one short fact</remember>. Also notice preferences they show without saying "remember": when they correct you or ask for something different (shorter or longer answers, another unit, language, tone or format, a favourite app, site or way of doing something), remember the preference itself in Preferences, once (not if it is already listed below). The user is asked to keep each one. Sections: Personal, Preferences, Work and projects, People, Other. Never remember passwords, card or account numbers, or other secrets, even if asked; say they belong in the vault\'s Files instead. Do not remember things that only matter for this chat.',
      '- When a remembered fact is wrong or no longer true, write <forget>the fact as listed below</forget>, plus a new <remember> if it changed.',
      '- When the user asks you to save, keep, note down or write down something longer (a recipe, plan, list, summary, design notes), write <save folder="FOLDER" title="TITLE">the full content in Markdown</save>. Use a short topic folder and reuse an existing one when it fits. Saving with the title of an existing note replaces it (the old version is kept).',
      '- Say briefly that you remembered or saved it. Relevant saved notes are added to the user\'s message when they seem related. You cannot see the user\'s own files in the vault unless they share one with you.',
      `What you remember about the user:\n${about || '(nothing yet)\n'}`,
      `Saved notes (folder › title):\n${index.length ? index.join('\n') : '(none yet)'}`,
      folders.length ? `Existing note folders: ${folders.join(', ')}` : '',
    ].filter(Boolean).join('\n');
  }

  async relevantBlock(question, tierId) {
    if (!this.available) return '';
    const lim = LIMITS[tierId] || LIMITS.standard;
    const q = new Set(words(question));
    const sims = await this.similarities(question);
    if (!q.size && !sims) return '';
    const minSim = (this.embedder && this.embedder.minSimilarity) || 0.6;
    const scored = [];
    for (const n of this.listNotes().sort((a, b) => b.mtime - a.mtime).slice(0, 300)) {
      const sim = sims ? sims.get(n.rel) || 0 : 0;
      const t = new Set(words(n.title));
      const f = new Set(words(n.folder));
      let words2 = 0;
      for (const w of q) words2 += (t.has(w) ? 3 : 0) + (f.has(w) ? 2 : 0);
      // Read the note when the title, the folder or its meaning might match.
      let body = null;
      if (words2 >= 2 || sim >= minSim || q.size) {
        try { body = await this.readNote(n.rel); } catch { continue; }
      }
      let score = words2;
      if (body) { const b = new Set(words(body)); for (const w of q) score += b.has(w) ? 1 : 0; }
      // A close match in meaning counts for more than shared words.
      const rank = (sim >= minSim ? 10 * sim : 0) + (score >= 2 ? score : 0);
      if (rank > 0) scored.push({ ...n, body: body || '', score: rank });
    }
    scored.sort((a, b) => b.score - a.score || b.mtime - a.mtime);
    let budget = lim.relevantChars;
    const parts = [];
    for (const n of scored.slice(0, 3)) {
      if (budget < 200) break;
      const body = n.body.length > budget ? `${n.body.slice(0, budget)}\n…(cut short)` : n.body;
      budget -= body.length;
      parts.push(`### ${n.folder} › ${n.title}\n${body}`);
    }
    return parts.length ? `[Saved notes from the vault that may be relevant]\n${parts.join('\n\n')}` : '';
  }

  // ---------- earlier chats (memory across chats) ----------
  // Saved chats (Chats/…, written when a new chat starts) are split into exchanges (a question
  // and its answer). The ones closest to the new question in meaning, or sharing its words, are
  // added to it, with their dates, so "what did we decide about the booking?" works. Vectors
  // are kept with the note vectors, encrypted in the vault.

  listChats() {
    return this.vault.list(`${CHATS}/`).filter((it) => /\.md$/i.test(it.rel)).map((it) => ({ rel: it.rel, mtime: it.mtime }));
  }

  // [{ role, text }] from a saved chat's Markdown.
  static messagesOf(text) {
    return String(text || '').split(/\n(?=\*\*(?:You|Aeva):\*\* )/)
      .map((block) => block.match(/^\*\*(You|Aeva):\*\* ([\s\S]*)$/)).filter(Boolean)
      .map((m) => ({ role: m[1] === 'You' ? 'user' : 'assistant', text: m[2].trim() }));
  }

  // [{ q, a }] from a saved chat's Markdown.
  static exchanges(text) {
    const out = [];
    let cur = null;
    for (const block of String(text || '').split(/\n(?=\*\*(?:You|Aeva):\*\* )/)) {
      const m = block.match(/^\*\*(You|Aeva):\*\* ([\s\S]*)$/);
      if (!m) continue;
      const body = m[2].trim();
      if (m[1] === 'You') { cur = { q: body, a: '' }; out.push(cur); } else if (cur && !cur.a) cur.a = body;
    }
    return out.filter((x) => x.q && x.a);
  }

  // Newest first. byMeaning: among the newest chats, the ones that also get vectors.
  async chatExchanges(limit = MAX_CHATS) {
    const list = this.listChats().sort((a, b) => b.mtime - a.mtime).slice(0, limit);
    const live = new Set(list.map((c) => c.rel));
    for (const rel of [...this.chatCache.keys()]) if (!live.has(rel)) this.chatCache.delete(rel);
    const out = [];
    for (const [n, c] of list.entries()) {
      const cached = this.chatCache.get(c.rel);
      if (cached && cached.mtime === c.mtime) { for (const x of cached.exchanges) out.push({ ...x, byMeaning: n < MEANING_CHATS }); continue; }
      let text = '';
      try { text = (await this.vault.readText(c.rel)) || ''; } catch { continue; }
      const title = (text.match(/^#\s+(.*)$/m) || [])[1] || '';
      const when = (c.rel.match(/(\d{4}-\d{2}-\d{2}) (\d{2})-(\d{2})/) || []);
      const exchanges = Memory.exchanges(text).map((x, i) => ({ key: `${c.rel}#${i}`, rel: c.rel, mtime: c.mtime, title, when: when[1] ? `${when[1]} ${when[2]}:${when[3]}` : '', ...x }));
      if (this.available) this.chatCache.set(c.rel, { mtime: c.mtime, exchanges });
      for (const x of exchanges) out.push({ ...x, byMeaning: n < MEANING_CHATS });
    }
    return out;
  }

  // The earlier exchanges most related to the question, as a block for the model, or ''.
  // asksAboutPast: the question says "last time", "earlier", "we talked about" (a lower bar).
  async pastChatsBlock(question, tierId, { asksAboutPast = /\b(last time|earlier|before|previous(ly)?|yesterday|the other day|we (talked|spoke|discussed|decided|said)|you (said|told me|suggested)|remember when|again)\b/i.test(String(question || '')) } = {}) {
    if (!this.available || !String(question || '').trim()) return '';
    const lim = LIMITS[tierId] || LIMITS.standard;
    const all = await this.chatExchanges();
    if (!all.length) return '';
    const q = new Set(words(question));
    let sims = null;
    if (this.embedder && this.embedder.ready()) {
      try {
        await this.loadVectors();
        const todo = all.filter((x) => x.byMeaning).filter((x) => !this.chatVectors.has(x.key) || this.chatVectors.get(x.key).mtime !== x.mtime).slice(0, 48);
        for (let i = 0; i < todo.length; i += 8) {
          const batch = todo.slice(i, i + 8);
          const vs = await this.embedder.embed(batch.map((x) => `${this.embedder.documentPrefix}${x.title}\n${x.q}\n${x.a.slice(0, 1500)}`));
          batch.forEach((x, k) => this.chatVectors.set(x.key, { mtime: x.mtime, v: normalise(vs[k]) }));
        }
        const live = new Set(all.filter((x) => x.byMeaning).map((x) => x.key));
        for (const k of [...this.chatVectors.keys()]) if (!live.has(k)) this.chatVectors.delete(k);
        if (todo.length) await this.saveVectors();
        const [qv] = await this.embedder.embed([`${this.embedder.queryPrefix}${String(question).slice(0, 2000)}`]);
        const nq = normalise(qv);
        sims = new Map(all.map((x) => [x.key, this.chatVectors.has(x.key) ? dot(nq, this.chatVectors.get(x.key).v) : 0]));
      } catch { sims = null; }
    }
    const minSim = ((this.embedder && this.embedder.minSimilarity) || 0.6) + (asksAboutPast ? 0 : 0.08);
    const scored = [];
    for (const x of all) {
      const xs = new Set(words(`${x.title} ${x.q} ${x.a}`)); // the chat's title names what it was about
      let shared = 0;
      for (const w of q) if (xs.has(w)) shared++;
      const sim = sims ? sims.get(x.key) || 0 : 0;
      const need = asksAboutPast ? 2 : 3;
      const rank = (sim >= minSim ? 10 * sim : 0) + (shared >= need ? shared : 0);
      if (rank > 0) scored.push({ ...x, rank });
    }
    scored.sort((a, b) => b.rank - a.rank || b.mtime - a.mtime);
    let budget = Math.round(lim.relevantChars * 0.6);
    const parts = [];
    for (const x of scored.slice(0, 3)) {
      const qa = `You: ${x.q.slice(0, 300)}\nAeva: ${x.a.slice(0, Math.max(200, Math.min(900, budget - 300)))}`;
      if (budget < 250) break;
      budget -= qa.length;
      parts.push(`### ${x.when || 'Earlier'}${x.title ? ` · ${x.title}` : ''}\n${qa}`);
    }
    return parts.length ? `[From earlier chats saved in the vault, with their dates; they may be relevant. Use them if they help, and say when something was said in an earlier chat.]\n${parts.join('\n\n')}` : '';
  }

  // The older part of the chat being held, which the model reads only as a summary: the
  // exchanges closest to the question, word for word, or ''. exchanges: [{ q, a }], oldest first.
  // Needs no vault: this is the chat itself.
  async earlierBlock(question, exchanges, tierId) {
    const all = (Array.isArray(exchanges) ? exchanges : []).slice(-MAX_EARLIER);
    const q = new Set(words(question));
    if (!all.length || !String(question || '').trim()) return '';
    let sims = null;
    if (this.embedder && this.embedder.ready()) {
      try {
        const textOf = (x) => `${this.embedder.documentPrefix}${x.q}\n${x.a.slice(0, 1500)}`;
        const todo = all.map(textOf).filter((t) => !this.earlierVectors.has(t)).slice(-48);
        for (let i = 0; i < todo.length; i += 8) {
          const batch = todo.slice(i, i + 8);
          const vs = await this.embedder.embed(batch);
          batch.forEach((t, k) => this.earlierVectors.set(t, normalise(vs[k])));
        }
        const live = new Set(all.map(textOf));
        for (const k of [...this.earlierVectors.keys()]) if (!live.has(k)) this.earlierVectors.delete(k);
        const [qv] = await this.embedder.embed([`${this.embedder.queryPrefix}${String(question).slice(0, 2000)}`]);
        const nq = normalise(qv);
        sims = all.map((x) => { const v = this.earlierVectors.get(textOf(x)); return v ? dot(nq, v) : 0; });
      } catch { sims = null; }
    }
    const minSim = (this.embedder && this.embedder.minSimilarity) || 0.6;
    const need = Math.min(2, q.size);
    const scored = [];
    all.forEach((x, i) => {
      const xs = new Set(words(`${x.q} ${x.a}`));
      let shared = 0;
      for (const w of q) if (xs.has(w)) shared++;
      const sim = sims ? sims[i] : 0;
      const rank = (sim >= minSim ? 10 * sim : 0) + (need && shared >= need ? shared : 0);
      if (rank > 0) scored.push({ ...x, i, rank });
    });
    scored.sort((a, b) => b.rank - a.rank || b.i - a.i);
    let budget = Math.round((LIMITS[tierId] || LIMITS.standard).relevantChars * 0.6);
    const picked = [];
    for (const x of scored.slice(0, 3)) {
      if (budget < 250) break;
      const text = `You: ${excerpt(x.q, 300, q)}\nAeva: ${excerpt(x.a, Math.max(200, Math.min(900, budget - 300)), q)}`;
      budget -= text.length;
      picked.push({ i: x.i, text });
    }
    picked.sort((a, b) => a.i - b.i); // in the order they were said
    return picked.length ? `[From the earlier part of this chat, word for word; exact details here count over your summary. Use them if they help.]\n${picked.map((x) => `### Earlier in this chat\n${x.text}`).join('\n\n')}` : '';
  }

  // The saved chats, newest first, to scroll back through: [{ title, when, messages }].
  async earlierChats(offset = 0, count = 5) {
    const list = this.listChats().sort((a, b) => (a.rel < b.rel ? 1 : -1));
    const chats = [];
    for (const c of list.slice(offset, offset + count)) {
      let text = '';
      try { text = (await this.vault.readText(c.rel)) || ''; } catch { /* unreadable: shown empty */ }
      const when = c.rel.match(/(\d{4}-\d{2}-\d{2}) (\d{2})-(\d{2})/) || [];
      chats.push({ rel: c.rel, title: (text.match(/^#\s+(.*)$/m) || [])[1] || '', when: when[1] ? `${when[1]} ${when[2]}:${when[3]}` : '', messages: Memory.messagesOf(text) });
    }
    return { chats, next: offset + chats.length, more: offset + chats.length < list.length };
  }

  // ---------- carrying out the model's actions ----------

  async apply(actions) {
    const counts = { remember: 0, forget: 0, save: 0 };
    const results = [];
    for (const a of actions) {
      if (!this.available) { results.push({ kind: a.kind, ok: false, error: 'locked' }); continue; }
      if (++counts[a.kind] > MAX_ACTIONS[a.kind]) { results.push({ kind: a.kind, ok: false, error: 'too many in one answer' }); continue; }
      try {
        if (a.kind === 'remember') results.push(await this.remember(a.section, a.text));
        else if (a.kind === 'forget') results.push(await this.forget(a.text));
        else results.push(await this.save(a.folder, a.title, a.text));
      } catch (e) {
        results.push({ kind: a.kind, ok: false, error: e.message });
      }
    }
    return results;
  }

  // ---------- chats ----------

  async archiveChat(history, render) {
    const turns = history.filter((m) => m && (m.role === 'user' || m.role === 'assistant'));
    if (!turns.some((m) => m.role === 'assistant')) return null;
    const now = this.now();
    const firstQ = turns.find((m) => m.role === 'user' && m.display && m.display.text);
    let title = safeName(firstQ ? firstQ.display.text : 'Chat', 200) || 'Chat';
    if (title.length > 50) title = `${title.slice(0, 50).replace(/\s+\S*$/, '')}…`;
    // Two chats that begin the same way in the same minute both stay.
    const base = `${CHATS}/${localDate(now).slice(0, 7)}/${localStamp(now)} ${title}`;
    let rel = `${base}.md`;
    for (let n = 2; this.vault.find(rel); n++) rel = `${base} (${n}).md`;
    const lines = [`# ${title}`, '', `_Chat with Aeva, saved ${humanDate(now)}._`, ''];
    for (const m of turns) {
      const d = m.display || {};
      if (m.role === 'user') {
        const extras = [...(d.chips || []), ...(d.thumbs && d.thumbs.length ? [`${d.thumbs.length} image${d.thumbs.length > 1 ? 's' : ''}`] : [])];
        lines.push(`**You:** ${d.text || ''}${extras.length ? ` _(attached: ${extras.join(', ')})_` : ''}`, '');
      } else {
        lines.push(`**Aeva:** ${render ? render(d.text || '') : d.text || ''}`, '');
      }
    }
    await this.vault.writeText(rel, lines.join('\n'));
    return rel;
  }

  // ---------- for the vault panel ----------

  async overview() {
    const about = (await this.readAbout()).map((s) => ({ name: s.name, facts: s.facts.map((f) => f.replace(SAVED_SUFFIX, '')) }));
    const notes = this.listNotes();
    const folders = this.folders().map((name) => ({
      name,
      notes: notes.filter((n) => n.folder === name).sort((a, b) => b.mtime - a.mtime).map((n) => ({ title: n.title, rel: n.rel })),
    }));
    const chats = this.vault.list(`${CHATS}/`).sort((a, b) => b.mtime - a.mtime)
      .map((c) => ({ rel: c.rel, title: c.rel.split('/').pop().replace(/\.md$/, '') }));
    const files = this.vault.list(`${FILES}/`).map((f) => ({ rel: f.rel, size: f.size, type: f.type, mtime: f.mtime }));
    return { about, folders, chats, files };
  }
}

module.exports = { Memory, normalise, dot, VECTORS, safeName, parseAbout, renderAbout, LIMITS, ABOUT, NOTES, CHATS, FILES };
