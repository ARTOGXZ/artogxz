'use strict';
// Runs automations (lib/automations.js): digests, scheduled mails and routines. main.js gives it
// what it needs; everything here can be tested with stand-ins.
//
// deps:
//   automations     the store (lib/automations.js)
//   store           a SecretFile for what they produce: { digests: [...], pending: [...] }
//   lookup(query, first)    a web search like the chat's: { sources: [{ n, title, url }], note }
//   papers(topic)   new arXiv papers: [{ title, summary, url, published }]
//   write(messages, maxTokens)  the local model's text answer
//   maxTokens()     how many tokens the model can read and write together (0: no limit that matters)
//   gmail()         { user, password } or null
//   send({ to, subject, text })  sends a mail (lib/smtp.js)
//   stopped()       true after the emergency stop: nothing runs
//   perform(action) carries out one routine step: { ok, label, message }
//   notify(title, body, open)   a notification (open: what clicking it shows)
//   log(text), now()

const A = require('./automations');

const pad = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const KEEP = 30;
const DIGEST_TOKENS = 1100; // the longest digest
const RETRIES = 2;
const RETRY_MS = 10 * 60 * 1000;

class AutomationRunner {
  constructor(deps) {
    Object.assign(this, { stopped: () => false, log: () => {}, maxTokens: () => 0, now: () => new Date(), notify: () => {} }, deps);
    this.queue = Promise.resolve();
    this.running = null;
    this.refused = new Set(); // ids whose start couldn't be saved, already logged
    this.retries = new Map(); // id -> { n, at }: a scheduled run that failed, tried again later
  }

  results() {
    const r = this.store.read() || {};
    return { digests: Array.isArray(r.digests) ? r.digests : [], pending: Array.isArray(r.pending) ? r.pending : [] };
  }

  keep(patch) {
    const r = { ...this.results(), ...patch };
    r.digests = r.digests.slice(-KEEP);
    r.pending = r.pending.slice(-KEEP);
    this.store.write(r);
  }

  // One at a time, in order. Returns what it did: { ok, message, digestId?, pendingId? }.
  run(id, reason = 'asked') {
    const job = this.queue.then(() => this.runOne(id, reason));
    this.queue = job.catch(() => {});
    return job;
  }

  async runOne(id, reason) {
    const a = this.automations.get(id);
    if (!a) return { ok: false, message: 'That automation no longer exists.' };
    // The emergency stop (lib/safety.js): not run and not marked as run.
    if (this.stopped()) return { ok: false, message: 'Aeva is stopped. Press Resume first.' };
    this.running = a.id;
    const started = Date.now();
    let out;
    try {
      if (a.kind === 'digest') out = await this.digest(a);
      else if (a.kind === 'mail') out = await this.mail(a);
      else out = await this.routine(a);
    } catch (err) {
      out = { ok: false, message: err.message || String(err) };
    } finally {
      this.running = null;
    }
    // Saved even when it failed, so a failing automation doesn't run again every minute today.
    try { this.automations.update(a.id, { lastRun: this.now().toISOString(), lastResult: out.ok ? 'ok' : out.message }); } catch { /* removed meanwhile */ }
    // A scheduled run that failed (often the network isn't back yet after the computer woke):
    // tried again 10 minutes later, twice at most. Not a mail waiting for approval.
    if (reason === 'scheduled' || reason === 'retry') {
      const r = this.retries.get(a.id) || { n: 0 };
      if (!out.ok && r.n < RETRIES) this.retries.set(a.id, { n: r.n + 1, at: this.now().getTime() + RETRY_MS });
      else this.retries.delete(a.id);
    }
    this.log(`[automations] ${a.kind} (${reason}): ${out.ok ? 'done' : `didn't work: ${out.message}`} in ${Math.round((Date.now() - started) / 1000)} s`);
    return out;
  }

  // ---------- digest ----------
  async digest(a) {
    const notes = {};
    const sources = [];
    const papers = {};
    const problems = [];
    for (const topic of a.topics) {
      try {
        const r = await this.lookup(`${topic} latest news ${this.now().getFullYear()}`, sources.length + 1);
        notes[topic] = r.note;
        sources.push(...r.sources.map(({ n, title, url }) => ({ n, title, url, topic })));
      } catch (err) {
        problems.push(`${topic}: ${err.message}`);
      }
      if (a.papers) {
        try {
          const ps = (await this.papers(topic)).slice(0, 3).map((p) => ({ ...p }));
          for (const p of ps) { p.n = sources.length + 1; sources.push({ n: p.n, title: p.title, url: p.url, topic, paper: true }); }
          if (ps.length) papers[topic] = ps;
        } catch (err) {
          problems.push(`${topic} papers: ${err.message}`);
        }
      }
    }
    if (!sources.length) throw new Error(problems[0] || 'nothing was found');
    const total = this.maxTokens();
    const ask = (part) => this.write(A.digestPrompt({ topics: a.topics, notes, papers, today: day(this.now()), maxTokens: total ? Math.floor((total - DIGEST_TOKENS - 64) * part) : 0 }), DIGEST_TOKENS);
    let md;
    try { md = await ask(1); } catch (err) {
      // Text that takes more tokens than expected (other scripts, code): once more with less of it.
      if (!total || !/exceeds the available context/i.test(err.message)) throw err;
      md = await ask(0.5);
    }
    md = String(md || '').trim();
    if (!md) throw new Error('the model wrote nothing');
    const d = { id: `${a.id}-${Date.now().toString(36)}`, autoId: a.id, name: a.name, at: this.now().toISOString(), markdown: md, sources, problems };
    this.keep({ digests: [...this.results().digests, d] });
    let mailed = '';
    if (a.mailMe) {
      const g = this.gmail();
      if (!g) mailed = ' (not mailed: Gmail is not connected)';
      else {
        try {
          await this.send({ to: [g.user], subject: `${a.name} · ${day(this.now())}`, text: `${A.plain(md)}\n\nSources:\n${sources.map((s) => `[${s.n}] ${s.title} ${s.url}`).join('\n')}\n\n— Aeva` });
          mailed = ' and mailed to you';
        } catch (err) { mailed = ` (not mailed: ${err.message})`; }
      }
    }
    this.notify(`${a.name} is ready`, `${a.topics.length} topic${a.topics.length > 1 ? 's' : ''}, ${sources.length} sources${mailed}`, { digest: d.id });
    return { ok: true, message: `Digest made${mailed}`, digestId: d.id };
  }

  // ---------- mail ----------
  async mail(a) {
    const g = this.gmail();
    if (!g) throw new Error('Gmail is not connected (Settings → Accounts).');
    const body = String(await this.write(A.mailPrompt({ instruction: a.instruction, to: a.to, subject: a.subject, today: day(this.now()), sender: g.user }), 700) || '').trim();
    if (!body) throw new Error('the model wrote nothing');
    const toSelf = a.to.every((t) => t === String(g.user).toLowerCase());
    if (toSelf || a.approved) {
      await this.send({ to: a.to, subject: a.subject, text: body });
      this.notify(`Sent: ${a.subject}`, `To ${a.to.join(', ')}`, { automations: true });
      return { ok: true, message: `Sent to ${a.to.join(', ')}` };
    }
    // The first mail to other people waits for the user to read it and press Send.
    const p = { id: `${a.id}-${Date.now().toString(36)}`, autoId: a.id, to: a.to, subject: a.subject, body, at: this.now().toISOString() };
    this.keep({ pending: [...this.results().pending.filter((x) => x.autoId !== a.id), p] });
    this.notify('A scheduled mail is ready for you to check', `To ${a.to.join(', ')}: ${a.subject}. Open Automations to send it.`, { automations: true });
    return { ok: true, message: 'Written; waiting for you to check it and press Send', pendingId: p.id };
  }

  // The user's answer to a mail waiting for approval. always: send the next ones by themselves.
  async decide(pendingId, send, { always = false, body = null } = {}) {
    const r = this.results();
    const p = r.pending.find((x) => x.id === pendingId);
    if (!p) return { ok: false, message: 'That mail is no longer waiting.' };
    const drop = () => this.keep({ pending: this.results().pending.filter((x) => x.id !== pendingId) });
    if (!send) { drop(); return { ok: true, message: 'Not sent' }; }
    const text = body != null ? String(body).slice(0, 20000) : p.body;
    // Sent first, then taken off the list: if sending fails, the mail (with the user's edits)
    // stays there to try again.
    try {
      await this.send({ to: p.to, subject: p.subject, text });
    } catch (err) {
      if (body != null) this.keep({ pending: this.results().pending.map((x) => (x.id === pendingId ? { ...x, body: text } : x)) });
      return { ok: false, message: err.message || String(err) };
    }
    drop();
    if (always) { try { this.automations.update(p.autoId, { approved: true }); } catch { /* removed */ } }
    this.log(`[automations] a checked mail was sent${always ? '; later ones will be sent by themselves' : ''}`);
    return { ok: true, message: `Sent to ${p.to.join(', ')}` };
  }

  // ---------- routine ----------
  async routine(a) {
    const done = [];
    let failed = 0;
    for (const s of a.steps) {
      let r;
      try {
        r = s.action.action === 'digest' ? await this.runOne(s.action.id, 'routine') : await this.perform(s.action);
      } catch (err) {
        r = { ok: false, message: err.message };
      }
      if (!r.ok) failed++;
      done.push(`${r.ok ? '✓' : '✗'} ${s.say}${r.ok ? '' : ` (${r.message})`}`);
    }
    return { ok: failed < a.steps.length, message: done.join(' · '), steps: done };
  }

  // A digest of today that failed, or was cut short because Aeva was closed: made again once she
  // starts (tries still to come are forgotten when she closes). Digests only: a mail must not go twice.
  resumeToday() {
    const now = this.now();
    for (const a of this.automations.list()) {
      if (a.kind !== 'digest' || !a.lastRun || !a.lastResult || a.lastResult === 'ok' || this.retries.has(a.id)) continue;
      // Due if it hadn't run: its time today has passed; and the run that failed was today's.
      if (!A.isDue({ ...a, lastRun: null }, now) || A.isDue(a, now)) continue;
      this.retries.set(a.id, { n: 0, at: now.getTime() });
    }
  }

  // Everything due now; called every 30 s by main.js.
  checkDue() {
    if (!this.resumed) { this.resumed = true; this.resumeToday(); }
    for (const [id, r] of this.retries) {
      if (r.at > this.now().getTime() || this.running === id) continue;
      r.at = Infinity; // not started twice before it ends
      if (!this.automations.get(id)) { this.retries.delete(id); continue; }
      this.run(id, 'retry');
    }
    for (const a of this.automations.due(this.now())) {
      if (this.running === a.id) continue;
      // Marked at once so the next check doesn't start it again while it runs.
      try { this.automations.update(a.id, { lastRun: this.now().toISOString(), lastResult: 'running' }); } catch (err) {
        if (!this.refused.has(a.id)) this.log(`[automations] ${a.kind} could not start: ${err.message}`); // once, not every 30 s
        this.refused.add(a.id);
        continue;
      }
      this.refused.delete(a.id);
      this.run(a.id, 'scheduled');
    }
  }
}

module.exports = { AutomationRunner };
