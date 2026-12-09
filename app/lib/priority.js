'use strict';
// Your questions first. The engine answers one request at a time, so:
//  - background work (the morning summary, digests, research, scheduled mails) waits while a
//    model call for a question is running, on this computer or a phone;
//  - a model call for a question that starts while background work is using the model stops
//    that background call, which is done again once the question's calls are over.
// Counted per model call, not per question: a question that itself waits for background work
// (a routine's digest step, "give me my digest" made now) must not wait for itself.
//
// chat(opts) is the engine's streaming call ({ content } pieces); opts.signal stops it.

class Priority {
  constructor({ chat, check = () => {}, log = () => {}, waitMs = 1000, maxRetries = 20 }) {
    Object.assign(this, { chat, check, log, waitMs, maxRetries });
    this.foreground = 0;
    this.background = new Set(); // AbortControllers of background calls running now
  }

  // A model call for a question (or anything that isn't background work).
  async *forQuestion(opts) {
    this.foreground++;
    for (const c of this.background) c.abort();
    try { yield* this.chat(opts); } finally { this.foreground--; }
  }

  // A background model call; returns its whole text. signal: the caller's own stop.
  async run(opts, signal = null) {
    for (let attempt = 0; ; attempt++) {
      while (this.foreground > 0) {
        if (signal && signal.aborted) throw new Error('stopped');
        await new Promise((r) => setTimeout(r, this.waitMs));
      }
      this.check(); // throws when the model can't be used now (not ready, too hot)
      if (signal && signal.aborted) throw new Error('stopped');
      const c = new AbortController();
      const stop = () => c.abort();
      if (signal) signal.addEventListener('abort', stop, { once: true });
      this.background.add(c);
      let text = '';
      try {
        for await (const d of this.chat({ ...opts, signal: c.signal })) text += d.content || '';
        return text;
      } catch (err) {
        if (c.signal.aborted && !(signal && signal.aborted) && attempt < this.maxRetries) {
          this.log('[engine] background work paused for a question');
          continue;
        }
        throw err;
      } finally {
        this.background.delete(c);
        if (signal) signal.removeEventListener('abort', stop);
      }
    }
  }
}

module.exports = { Priority };
