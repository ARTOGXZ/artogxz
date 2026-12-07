'use strict';
// Activity: everything Aeva did on this computer, in one list (Settings → Activity), with Undo
// where the opposite is clear: a timer or reminder is cancelled, dark mode / Wi-Fi / mute / play
// switched back, a page in the browser goes back, an automation set up from the chat is removed,
// a device switched on is switched off. Opening an app or a file has no undo (closing it could
// lose work). Saying "undo that" undoes the newest one that can be undone.
//
// Kept encrypted with the computer's key store (main.js gives the store), the last 200 entries.
// Labels name what was done (an app, a site, a timer's label), so nothing is kept in Incognito.

const MAX = 200;

// The opposite of an action that worked, or null. extra: what main.js knew when it ran
// ({ timerId } for a new timer or reminder, { automationId } for a new automation).
function undoFor(a, extra = {}) {
  if (!a) return null;
  const flip = { on: 'off', off: 'on', toggle: 'toggle' };
  switch (a.action) {
    case 'timer':
    case 'remind':
      return extra.timerId != null ? { kind: 'cancel-timer', id: extra.timerId, label: `Cancel the ${a.action === 'timer' ? 'timer' : 'reminder'}` } : null;
    case 'dark_mode':
      return flip[a.mode] ? { kind: 'action', action: { action: 'dark_mode', mode: flip[a.mode] }, label: a.mode === 'toggle' ? 'Switch the appearance back' : `Dark mode ${flip[a.mode]}` } : null;
    case 'wifi':
      return { kind: 'action', action: { action: 'wifi', on: !(a.on === true || a.on === 'true') }, label: `Wi-Fi ${a.on === true || a.on === 'true' ? 'off' : 'on'}` };
    case 'media':
      if (a.command === 'play') return { kind: 'action', action: { action: 'media', command: 'pause' }, label: 'Pause' };
      if (a.command === 'pause') return { kind: 'action', action: { action: 'media', command: 'play' }, label: 'Play' };
      if (a.command === 'toggle') return { kind: 'action', action: { action: 'media', command: 'toggle' }, label: 'Play/pause again' };
      return null;
    case 'volume':
      if (a.mute != null && a.mute !== '') { const m = a.mute === true || a.mute === 'true'; return { kind: 'action', action: { action: 'volume', mute: !m }, label: m ? 'Unmute' : 'Mute' }; }
      if (a.change === 'up' || a.change === 'down') return { kind: 'action', action: { action: 'volume', change: a.change === 'up' ? 'down' : 'up' }, label: `Volume ${a.change === 'up' ? 'down' : 'up'}` };
      if (extra.previousLevel != null) return { kind: 'action', action: { action: 'volume', level: extra.previousLevel }, label: `Volume back to ${extra.previousLevel}` };
      return null;
    case 'browser_open':
    case 'browser_click':
    case 'browser_back':
      return a.action === 'browser_back' ? null : { kind: 'browser-back', label: 'Go back in the browser' };
    case 'open_url':
    case 'open_app': // an "app" that is a website, opened in Aeva's browser (main.js)
      return extra.inPane ? { kind: 'browser-back', label: 'Go back in the browser' } : null;
    case 'automation':
      return extra.automationId ? { kind: 'automation-remove', id: extra.automationId, label: 'Remove the automation' } : null;
    case 'device': {
      const v = String(a.value || '').toLowerCase();
      if (a.command === 'power' && (v === 'on' || v === 'off')) return { kind: 'action', action: { ...a, value: v === 'on' ? 'off' : 'on' }, label: `Switch ${a.device} ${v === 'on' ? 'off' : 'on'}` };
      return null;
    }
    default:
      return null;
  }
}

class Activity {
  // store: { read(), write(list) }. enabled(): false in Incognito. now(): for tests.
  constructor({ store, enabled = () => true, now = () => new Date() }) {
    Object.assign(this, { store, enabled, now });
    this.seq = 0;
  }

  list() {
    const l = this.store.read();
    return Array.isArray(l) ? l : [];
  }

  // a: the action as carried out; result: { ok, label, message }; source: chat, confirm, routine,
  // automation, link. Returns the entry, or null when not kept.
  record(a, result, source = 'chat', extra = {}) {
    if (!a || !this.enabled()) return null;
    const undo = result && result.ok ? undoFor(a, extra) : null;
    const e = {
      id: `${this.now().getTime().toString(36)}${(this.seq++).toString(36)}`,
      at: this.now().toISOString(),
      action: a.action,
      label: String((result && result.label) || a.action).slice(0, 160),
      ok: Boolean(result && result.ok),
      message: String((result && result.message) || '').slice(0, 160),
      source,
      undo,
      undone: false,
    };
    this.store.write([...this.list(), e].slice(-MAX));
    return e;
  }

  // The newest entry that can still be undone (for "undo that"), or null.
  lastUndoable() {
    return [...this.list()].reverse().find((e) => e.undo && !e.undone) || null;
  }

  // run(undo) carries it out: { ok, message }.
  async undo(id, run) {
    const l = this.list();
    const e = l.find((x) => x.id === id);
    if (!e) return { ok: false, message: 'That is no longer in the list.' };
    if (!e.undo) return { ok: false, message: 'This can\'t be undone.' };
    if (e.undone) return { ok: false, message: 'Already undone.' };
    let r;
    try { r = await run(e.undo); } catch (err) { r = { ok: false, message: err.message }; }
    if (r && r.ok) {
      e.undone = true;
      this.store.write(l);
    }
    return { ok: Boolean(r && r.ok), message: r && r.ok ? `Undone: ${e.undo.label}` : `Couldn't undo: ${(r && r.message) || 'no reason given'}` };
  }

  clear() { this.store.write([]); }
}

// "Undo that", "undo", "take that back", said or typed on its own.
const UNDO_PHRASE = /^(please )?(undo( that| it| the last( thing| one)?)?|take (that|it) back|reverse that|cancel that)( please)?$/;
function isUndoPhrase(text) {
  const t = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^(hey |ok |okay )?(aeva|eva|ava) /, '');
  return UNDO_PHRASE.test(t);
}

module.exports = { Activity, undoFor, isUndoPhrase, MAX };
