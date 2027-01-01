'use strict';
// The safety gate: one set of rules that every action passes, whoever asks for it (the chat, a
// Confirm, a routine, an automation, an offer). It comes on top of the checks each kind of action
// has already (lib/asked.js, lib/smalltasks.js, lib/actions.js, lib/browser.js) and can only make
// them stricter: 'yes' here means "the usual rules go on", never "skip them".
//
//   check() -> { verdict: 'yes' }             the usual rules go on
//              { verdict: 'ask', why }        only after the user's Confirm, on the screen
//              { verdict: 'no', why, code }   not done
//
// Also here: the emergency stop. While Aeva is stopped she carries out nothing, also after a
// restart, until the user presses Resume on this computer.

// Every action there is. One that isn't listed is refused, so a new command does nothing until
// someone decides here how risky it is.
//   look    only reads something for the answer
//   small   easily put right (a timer, the volume)
//   change  opens something, or changes something outside Aeva
//   commit  sends, books, saves for good
const LEVEL = {
  find_file: 'look', calendar_list: 'look', browser_read: 'look', browser_scroll: 'look', git: 'look', screen_read: 'look',
  timer: 'small', remind: 'small', cancel_timer: 'small', media: 'small', volume: 'small', dark_mode: 'small',
  lock_screen: 'small', dictate: 'small', new_chat: 'small', browser_back: 'small', device: 'small',
  open_app: 'change', open_url: 'change', open_file: 'change', shortcut: 'change', copy: 'change', wifi: 'change', automation: 'change',
  browser_open: 'change', browser_click: 'change', browser_type: 'change', browser_select: 'change',
  calendar_add: 'commit', calendar_move: 'commit', calendar_delete: 'commit', email_send: 'commit',
};
// Someone at a locked screen (or calling from across the room) may do only these.
const WHILE_LOCKED = ['timer', 'remind', 'cancel_timer', 'media', 'volume', 'lock_screen', 'device'];
// What the user set up to run by itself goes on while the screen is locked.
const BY_ITSELF = ['routine', 'automation'];
// After Aeva has read something from outside, what it says could end up in these.
const ASK_AFTER_OUTSIDE = ['copy', 'wifi', 'screen_read'];
// The window carries these out by itself, so they can't wait for a Confirm.
const CANT_WAIT = ['new_chat', 'dictate'];
const ON_PAGE = ['browser_click', 'browser_type', 'browser_select'];

const MAX_ACTIONS = 30; // changes a minute, all sources together: a person never needs that many
const WINDOW_MS = 60 * 1000;
const MAX_EVENTS = 200;

const WHY = {
  stopped: 'Aeva is stopped. Press Resume on this computer first',
  unknown: 'not an action Aeva knows',
  locked: 'the screen is locked. Unlock the computer first',
  tooMany: `more than ${MAX_ACTIONS} actions in a minute, so Aeva paused. Try again in a minute`,
  hostilePage: 'something Aeva read contains text written to command an AI, so she doesn\'t click or type on pages in this answer. Do it yourself if you want it',
  hostile: 'something Aeva read contains text written to command an AI',
  outside: 'this answer used something from outside',
  secret: 'it holds what looks like a private number or password',
};

class Safety {
  // load() / save(value): whether she is stopped, kept across restarts. store: { read(), write(list) }
  // for the events. quiet(): true in Incognito. now(): for tests.
  constructor({ load = () => false, save = () => {}, store = null, quiet = () => false, now = () => Date.now() } = {}) {
    Object.assign(this, { save, store, quiet, now });
    this.isStopped = Boolean(load());
    this.times = [];
    this.mem = [];
  }

  get stopped() { return this.isStopped; }

  stop(how = '') {
    const was = this.isStopped;
    this.isStopped = true;
    try { this.save(true); } catch { /* still stopped until Aeva quits */ }
    if (!was) this.note('stopped', { how });
    return !was;
  }

  resume() {
    if (!this.isStopped) return false;
    this.isStopped = false;
    this.times = [];
    this.save(false);
    this.note('resumed');
    return true;
  }

  // a: the action. ctx: { source: 'chat' | 'confirm' | 'routine' | 'automation' | 'suggestion' | 'undo',
  //   locked, outside, hostile, secret }. outside: the answer read something from outside; hostile:
  //   that text tries to command an AI; secret: the action would send out a private number.
  check(a, { source = 'chat', locked = false, outside = false, hostile = false, secret = false } = {}) {
    const action = a && String(a.action || '');
    const known = Object.prototype.hasOwnProperty.call(LEVEL, action);
    const level = known ? LEVEL[action] : '';
    const no = (code) => { this.note('refused', { action: known ? action : 'unknown', code, source }); return { verdict: 'no', code, why: WHY[code] }; };
    const ask = (code) => { this.note('asked', { action, code, source }); return { verdict: 'ask', code, why: WHY[code] }; };
    if (!known) return no('unknown');
    // Undo is the user putting something right: the only thing that goes on while stopped.
    if (this.isStopped && source !== 'undo') return no('stopped');
    if (locked && !BY_ITSELF.includes(source) && !WHILE_LOCKED.includes(action)) return no('locked');
    if (hostile && source === 'chat' && ON_PAGE.includes(action)) return no('hostilePage');
    if (hostile && source === 'chat' && (CANT_WAIT.includes(action) || action === 'screen_read')) return no('hostile');
    if (level !== 'look') {
      const t = this.now();
      this.times = this.times.filter((x) => t - x < WINDOW_MS);
      if (this.times.length >= MAX_ACTIONS) return no('tooMany');
      this.times.push(t);
    }
    // Confirmed already, or set up by the user: nothing more to ask.
    if (source !== 'chat') return { verdict: 'yes' };
    if (hostile && level !== 'look') return ask('hostile');
    if (secret) return ask('secret');
    if (outside && ASK_AFTER_OUTSIDE.includes(action)) return ask('outside');
    return { verdict: 'yes' };
  }

  // Files in the vault the model wrote (lib/vaultfiles.js): whether one waits for Confirm.
  // attached: a file, page or picture came with the question. read: the answer read the web, a
  // page, the calendar or the user's documents. exists: something is there already.
  fileAsks(o, { attached = false, read = false, hostile = false, exists = false } = {}) {
    if (o.op === 'delete' || attached || hostile) return true;
    return read && (o.op === 'edit' || o.op === 'move' || (o.op === 'file' && exists));
  }

  // What the gate did, for Settings → Safety. Only fixed words: never what was typed, said or read.
  note(kind, { action = '', code = '', source = '', how = '' } = {}) {
    if (this.quiet() && kind !== 'stopped' && kind !== 'resumed') return;
    const e = { at: new Date(this.now()).toISOString(), kind, action, code, source, how };
    const list = [...this.events(), e].slice(-MAX_EVENTS);
    this.mem = list;
    if (this.store) { try { this.store.write(list); } catch { /* kept until Aeva quits */ } }
  }

  events() {
    if (this.mem.length || !this.store) return this.mem;
    try { const l = this.store.read(); return Array.isArray(l) ? l : []; } catch { return []; }
  }
}

module.exports = { Safety, LEVEL, WHILE_LOCKED, WHY, MAX_ACTIONS, WINDOW_MS };
