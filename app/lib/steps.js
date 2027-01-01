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

// The same thing once more, written differently: the app sets the timer before the answer, and the
// model then writes it again with a name of its own ("3-minute timer"). words: the user's message;
// two timers of the same length, or two reminders at the same time, only when it names both.
const plain = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const NUMBER = (v) => Number(v) || 0;
function sameThing(a, b, words = '') {
  if (!a || !b || a.action !== b.action) return false;
  if (signature(a) === signature(b)) return true;
  const said = ` ${plain(words)} `;
  const bothNamed = (x, y) => plain(x) !== plain(y) && [x, y].every((t) => plain(t) && said.includes(` ${plain(t)} `));
  if (a.action === 'timer') {
    const length = (t) => NUMBER(t.hours) * 3600 + NUMBER(t.minutes) * 60 + NUMBER(t.seconds);
    return length(a) > 0 && length(a) === length(b) && !bothNamed(a.label, b.label);
  }
  if (a.action === 'remind') {
    const time = (t) => (String(t.at || '').match(/(\d{1,2}:\d{2})\s*$/) || [])[1];
    const day = (t) => (String(t.at || '').match(/^\d{4}-\d{2}-\d{2}/) || [])[0];
    const moment = (t) => `${plain(t.app)}|${plain(t.when)}`;
    if (!time(a) && !time(b)) return moment(a) === moment(b) && !bothNamed(a.text, b.text);
    if (!time(a) || !time(b)) return false;
    return NUMBER(String(time(a)).replace(':', '')) === NUMBER(String(time(b)).replace(':', ''))
      && (!day(a) || !day(b) || day(a) === day(b)) && !bothNamed(a.text, b.text);
  }
  if (a.action === 'copy') return plain(a.text) === plain(b.text);
  return false;
}

class StepRunner {
  // perform(action) -> Promise<{ action, label, ok, pending?, message, note? }>; note: extra
  //   text for the model (a file list, calendar events).
  // allows(action) -> '' when allowed, or why not.
  // describe(action) -> a short label.
  // repeatable(action): true for commands that may be written again with the same settings
  //   (the browser's "read the page", "scroll", "click number 3" on a page that changed).
  constructor({ perform, allows = () => '', describe = (a) => (a && a.action) || 'An action', max = MAX_STEPS, maxFailures = MAX_FAILURES, repeatable = () => false, words = () => '' } = {}) {
    Object.assign(this, { perform, allows, describe, max, maxFailures, repeatable, words });
    this.results = [];
    this.seen = new Set();
    this.carriedOut = [];  // commands that worked, or wait for Confirm
    this.steps = 0;      // commands carried out (or prepared for Confirm)
    this.failures = 0;
    this.repeats = 0;
    this.stopped = '';   // why the task stopped, once it has
  }

  get canAct() { return !this.stopped; }

  // Whether this was done (or prepared for Confirm) in this answer already.
  didAlready(action) { return Boolean(action) && !this.repeatable(action) && this.carriedOut.some((a) => sameThing(a, action, this.words())); }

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
    else if (this.didAlready(action)) result = { ...refuse('already done in this answer, so not repeated', 'repeat'), repeat: true };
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
          else this.carriedOut.push(action);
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
    const outcome = r.repeat ? 'this was carried out (or prepared for Confirm) already in this answer, so it was not done a second time. Nothing failed; don\'t mention it'
      : r.pending ? `prepared, waiting for the user to press Confirm. It is NOT done yet; say it needs their confirmation and don't write it again`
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

module.exports = { StepRunner, signature, sameThing, hasOutsideContent, deviceAsksFirst, MAX_STEPS, MAX_FAILURES };
