'use strict';
// Multi-step tasks: the app carries out each computer command as soon as the model writes
// it, tells the model what happened, and the model goes on with the next step. These are
// the rules that keep that safe, whatever the model writes:
//   - at most MAX_STEPS commands per answer; then the model is told to stop and sum up
//   - the same command (same settings) is never carried out twice in one answer
//   - after MAX_FAILURES failed steps the task stops
//   - commands the settings or a chosen skill don't allow are refused (allows())
//   - a stopped task (limit, failures, the user's Stop) carries out nothing more
// Calendar changes are never done here: perform() only prepares them for the user's
// Confirm (main.js), and the model is told they are not done yet.

const MAX_STEPS = 6;
const MAX_FAILURES = 3;
const MAX_REPEATS = 2;

// The same command with the same settings, in any attribute order.
function signature(a) {
  if (!a) return '';
  return JSON.stringify(Object.keys(a).sort().map((k) => [k, String(a[k]).trim().toLowerCase()]));
}

class StepRunner {
  // perform(action) -> Promise<{ action, label, ok, pending?, message, note? }>; note: extra
  //   text for the model (a file list, calendar events).
  // allows(action) -> '' when allowed, or why not.
  // describe(action) -> a short label.
  // repeatable(action): true for commands that may be written again with the same settings
  //   (the browser's "read the page", "scroll", "click number 3" on a page that changed).
  constructor({ perform, allows = () => '', describe = (a) => (a && a.action) || 'An action', max = MAX_STEPS, maxFailures = MAX_FAILURES, repeatable = () => false } = {}) {
    Object.assign(this, { perform, allows, describe, max, maxFailures, repeatable });
    this.results = [];
    this.seen = new Set();
    this.steps = 0;      // commands carried out (or prepared for Confirm)
    this.failures = 0;
    this.repeats = 0;
    this.stopped = '';   // why the task stopped, once it has
  }

  get canAct() { return !this.stopped; }

  stop(why) { if (!this.stopped) this.stopped = why; }

  // One command the model wrote. action is null when it couldn't be understood.
  // Returns { result, note } where note is what the model is told before it goes on.
  async step(action, { signal } = {}) {
    const label = action ? this.describe(action) : 'An action';
    const refuse = (message, counts = 'failure') => {
      if (counts === 'failure') this.failures++;
      if (counts === 'repeat') this.repeats++;
      return { action: action ? action.action : '', label, ok: false, message };
    };
    let result;
    let extra = '';
    if (this.stopped) result = refuse(`not done: ${this.stopped}`, 'none');
    else if (signal && signal.aborted) { this.stop('stopped by you'); result = refuse('not done: stopped by you', 'none'); }
    else if (!action) result = refuse('the request was not understood');
    else if (this.seen.has(signature(action)) && !this.repeatable(action)) result = refuse('already done in this answer, so not repeated', 'repeat');
    else if (this.steps >= this.max) { this.stop(`the limit of ${this.max} steps was reached`); result = refuse(`not done: ${this.stopped}`, 'none'); }
    else {
      const why = this.allows(action);
      if (why) result = refuse(why);
      else {
        this.seen.add(signature(action));
        this.steps++;
        try {
          const r = await this.perform(action);
          extra = r.note || '';
          result = { action: action.action, label: r.label || label, ok: Boolean(r.ok), message: r.message || '' };
          for (const k of ['pending', 'confirmId', 'confirmText', 'unasked']) if (r[k] != null) result[k] = r[k];
          if (!result.ok && !result.pending) this.failures++;
        } catch (err) {
          result = refuse(err.message || 'it failed');
        }
      }
    }
    this.results.push(result);
    if (this.failures >= this.maxFailures) this.stop(`${this.failures} steps failed`);
    if (this.repeats >= MAX_REPEATS) this.stop('the same step was asked for again');
    if (this.steps >= this.max) this.stop(`the limit of ${this.max} steps was reached`);
    return { result, note: this.note(result, extra) };
  }

  // What the model reads after a step.
  note(r, extra = '') {
    const n = this.results.length;
    const outcome = r.pending ? `prepared, waiting for the user to press Confirm. It is NOT done yet; say it needs their confirmation and don't write it again`
      : r.ok ? `done${r.message ? ` (${r.message})` : ''}`
        : `FAILED (${r.message || 'no reason given'}). It did not happen`;
    const lines = [`[Step ${n} result, added by the app: ${r.label}: ${outcome}.]`];
    if (extra) lines.push(extra);
    if (this.stopped) {
      lines.push(`[The task has stopped: ${this.stopped}. Do not write any more commands. In one or two sentences, tell the user what was done and what was not.]`);
    } else {
      lines.push(`[Continue: write the next command if the task needs one (at most ${this.max - this.steps} more in this answer), `
        + 'one at a time. If everything asked for is done, finish in one short sentence. Never say a step worked unless the app reported it done.]');
    }
    return lines.join('\n');
  }

  // Commands written after the task stopped, which were not carried out.
  leftover(actions) {
    return actions.map((a) => ({ action: a ? a.action : '', label: a ? this.describe(a) : 'An action', ok: false, message: `not done: ${this.stopped || 'the task had ended'}` }));
  }
}

// Whether a user message carries outside content: an attached file, document, image or audio
// clip (any of them could hide an instruction for Aeva).
function hasOutsideContent(parts) {
  return (parts || []).some((p) => p && (p.type !== 'text' || /^File "/.test(p.text || '')));
}

// A smart-home command runs at once for a plain request. When the answer holds outside content
// (a web search, a page, the calendar, an attached file) it waits for the user's Confirm.
function deviceAsksFirst({ privateData, searches, outsideInQuestion }) {
  return Boolean(privateData || searches > 0 || outsideInQuestion);
}

module.exports = { StepRunner, signature, hasOutsideContent, deviceAsksFirst, MAX_STEPS, MAX_FAILURES };
