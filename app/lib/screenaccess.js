'use strict';
// Whether Aeva may look at the screen (Settings → Answers → "Look at my screen"):
//   'ask'    she asks each time, on a card in the chat (the default)
//   'allow'  she looks when a question needs it, without asking
//   'off'    she never looks by herself
// The card comes back even with 'allow' when the picture would go to an online AI, or when the
// answer holds something from outside (a page could have put the idea in her head).
// This is about Aeva looking by herself. The user pressing the screen button, its keys or a
// template that takes a screenshot is the user doing it. Stopped and locked are lib/safety.js.

const MODES = ['ask', 'allow', 'off'];
const mode = (v) => (MODES.includes(v) ? v : 'ask');
const WAIT_MS = 2 * 60 * 1000; // no press on the card for this long: not allowed

const WHY = {
  off: 'the user has turned off looking at the screen (Settings → Answers → Look at my screen)',
  denied: 'the user did not allow it this time',
};

// gate: the safety gate's verdict ('yes' | 'ask'). -> 'look' | 'ask' | 'off'
function needs(setting, { online = false, gate = 'yes' } = {}) {
  const m = mode(setting);
  if (m === 'off') return 'off';
  return m === 'allow' && !online && gate === 'yes' ? 'look' : 'ask';
}

// The cards waiting for a press. Each can be answered once.
class Consent {
  constructor({ waitMs = WAIT_MS } = {}) {
    this.waitMs = waitMs;
    this.waiting = new Map(); // id -> { done, always }
    this.n = 0;
  }

  // show(id): puts the card up. always: whether "Always allow" is offered.
  // -> 'once' | 'always' | 'no' (also when the answer was stopped or nobody pressed)
  ask(show, { always = false, signal = null } = {}) {
    return new Promise((resolve) => {
      if (signal && signal.aborted) { resolve('no'); return; }
      const id = `screen-${Date.now()}-${++this.n}`;
      const done = (how) => {
        if (!this.waiting.delete(id)) return;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', stopped);
        resolve(how);
      };
      const stopped = () => done('no');
      const timer = setTimeout(stopped, this.waitMs);
      if (signal) signal.addEventListener('abort', stopped, { once: true });
      this.waiting.set(id, { done, always });
      show(id);
    });
  }

  // A press on the card. "Always" counts only where it was offered.
  answer(id, how) {
    const w = this.waiting.get(String(id));
    if (!w) return false;
    w.done(how === 'always' && w.always ? 'always' : how === 'once' ? 'once' : 'no');
    return true;
  }
}

module.exports = { Consent, needs, mode, MODES, WHY, WAIT_MS };
