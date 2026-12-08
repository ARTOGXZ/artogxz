'use strict';
// Habits: what the user asks Aeva to do, and when, so she can serve them better ("the usual",
// "my music", the site they always open, the timer length they always set). Kept encrypted
// inside the vault (.app/habits.json), only while it is unlocked, never in Incognito mode,
// and only for these actions. Not file names, searches, calendar events, page contents or
// anything typed: only the action and its short target (an app name, a site's host, a timer
// length, a music command, a device command).
//
// Settings → Vault → "Learn from how I use Aeva" turns it off; "Forget what Aeva noticed"
// deletes the file. The patterns go into the system prompt (patternsBlock).

const FILE = '.app/habits.json';
const KEEP_DAYS = 90;
const MAX_EVENTS = 2000;
const WINDOW_DAYS = 30; // patterns are counted over the last 30 days
const MIN_TIMES = 3;    // seen at least this often to count as a habit
const MAX_PATTERNS = 8;

// The short target kept for each action, or '' (not kept).
function keyOf(a) {
  const s = (v, n = 40) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  switch (a.action) {
    case 'open_app': return s(a.name).toLowerCase() ? s(a.name) : '';
    case 'open_url':
    case 'browser_open': {
      try { return new URL(/^https?:/i.test(a.url) ? a.url : `https://${a.url}`).hostname.replace(/^www\./, ''); } catch { return ''; }
    }
    case 'timer': {
      const m = (Number(a.hours) || 0) * 60 + (Number(a.minutes) || 0) + Math.round((Number(a.seconds) || 0) / 60);
      return m > 0 ? `${m} min` : '';
    }
    case 'media': return s(a.command, 10);
    case 'volume': return a.level != null ? `${Math.round(Number(a.level) / 10) * 10}` : a.mute != null ? (String(a.mute) === 'true' ? 'mute' : 'unmute') : s(a.change, 5);
    case 'shortcut': return s(a.name);
    case 'device': return `${s(a.device, 30)}: ${s(a.command, 12)} ${s(a.value, 20)}`.trim();
    case 'dark_mode': return s(a.mode, 6);
    case 'wifi': return String(a.on) === 'true' ? 'on' : 'off';
    case 'lock_screen': return 'lock';
    default: return '';
  }
}

const pad = (n) => String(n).padStart(2, '0');

function describe(a, k) {
  switch (a) {
    case 'open_app': return `opens the app ${k}`;
    case 'open_url': case 'browser_open': return `opens ${k}`;
    case 'timer': return `sets a ${k} timer`;
    case 'media': return `${k === 'toggle' ? 'plays or pauses' : k === 'next' ? 'skips to the next song' : k === 'previous' ? 'goes back a song' : `${k}s`} music`;
    case 'volume': return /^\d+$/.test(k) ? `sets the volume to about ${k}` : k === 'mute' ? 'mutes the sound' : k === 'unmute' ? 'unmutes the sound' : `turns the volume ${k}`;
    case 'shortcut': return `runs the Shortcut "${k}"`;
    case 'device': return `uses ${k}`;
    case 'dark_mode': return `turns dark mode ${k}`;
    case 'wifi': return `turns Wi-Fi ${k}`;
    case 'lock_screen': return 'locks the screen';
    default: return `${a} ${k}`;
  }
}

// What Aeva may offer to do by herself at the usual time, and the action that does it. Only
// harmless things the user did themselves many times: no devices, Wi-Fi, locking or volume.
const OFFER_TIMES = 4;
const OFFERABLE = ['open_app', 'browser_open', 'shortcut', 'media', 'dark_mode'];
const OFFER_WORDS = {
  open_app: (k) => `open ${k}`,
  browser_open: (k) => `open ${k}`,
  shortcut: (k) => `run your Shortcut "${k}"`,
  media: (k) => (k === 'play' || k === 'toggle' ? 'put on some music' : k === 'pause' ? 'pause the music' : `${k} the music`),
  dark_mode: (k) => `turn dark mode ${k}`,
};
function actionFor(a, k) {
  switch (a) {
    case 'open_app': return { action: 'open_app', name: k };
    case 'browser_open': return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(k) ? { action: 'open_url', url: `https://${k}` } : null;
    case 'shortcut': return { action: 'shortcut', name: k };
    case 'media': return ['play', 'pause', 'toggle', 'next', 'previous'].includes(k) ? { action: 'media', command: k === 'toggle' ? 'play' : k } : null;
    case 'dark_mode': return ['on', 'off'].includes(k) ? { action: 'dark_mode', mode: k } : null;
    default: return null;
  }
}

class Habits {
  // vault: lib/vault.js. enabled(): the setting and not Incognito. now(): for tests.
  constructor({ vault, enabled = () => true, now = () => new Date() }) {
    Object.assign(this, { vault, enabled, now });
    this.cache = null;
  }

  get available() { return Boolean(this.vault && this.vault.unlocked); }

  async load() {
    if (!this.available) { this.cache = null; return []; } // locked: read it again after unlocking
    if (this.cache) return this.cache;
    let list = [];
    try { list = JSON.parse((await this.vault.readText(FILE)) || '[]'); } catch { list = []; }
    this.cache = Array.isArray(list) ? list : [];
    return this.cache;
  }

  // One action that was carried out. Returns true when it was kept.
  // One at a time: two actions at once (a routine's steps) would each read the list and the
  // second write would drop the first.
  record(a) {
    const job = (this.writing || Promise.resolve()).catch(() => {}).then(() => this.recordNow(a));
    this.writing = job;
    return job;
  }

  async recordNow(a) {
    if (!a || !this.enabled() || !this.available) return false;
    const k = keyOf(a);
    if (!k) return false;
    const list = await this.load();
    const d = this.now();
    const cut = d.getTime() - KEEP_DAYS * 86400000;
    const kept = list.filter((e) => Date.parse(e.t) >= cut).slice(-(MAX_EVENTS - 1));
    kept.push({ t: d.toISOString(), h: d.getHours(), w: d.getDay(), a: a.action === 'open_url' ? 'browser_open' : a.action, k });
    this.cache = kept;
    await this.vault.writeText(FILE, JSON.stringify(kept), 'application/json');
    return true;
  }

  // The habits: [{ text, times, hour }], most frequent first.
  async patterns() {
    if (!this.available) return [];
    const list = await this.load();
    const since = this.now().getTime() - WINDOW_DAYS * 86400000;
    const groups = new Map();
    for (const e of list) {
      if (Date.parse(e.t) < since) continue;
      const id = `${e.a}\u0000${String(e.k).toLowerCase()}`;
      if (!groups.has(id)) groups.set(id, { a: e.a, k: e.k, hours: [], days: [] });
      const g = groups.get(id);
      g.hours.push(e.h);
      g.days.push(e.w);
    }
    const out = [];
    for (const g of groups.values()) {
      const n = g.hours.length;
      if (n < MIN_TIMES) continue;
      // A usual time when most of them fall within two hours of the middle one.
      const sorted = [...g.hours].sort((x, y) => x - y);
      const mid = sorted[Math.floor(n / 2)];
      const near = g.hours.filter((h) => Math.abs(h - mid) <= 1).length;
      const when = near / n >= 0.6 ? `, usually around ${pad(mid)}:00` : '';
      const weekdays = g.days.filter((d) => d >= 1 && d <= 5).length;
      const days = weekdays === n && n >= 4 ? ' on weekdays' : weekdays === 0 && n >= 3 ? ' at weekends' : '';
      out.push({ text: `${describe(g.a, g.k)} (${n} times in the last ${WINDOW_DAYS} days${when}${days})`, times: n, hour: when ? mid : null });
    }
    return out.sort((x, y) => y.times - x.times).slice(0, MAX_PATTERNS);
  }

  // Habits Aeva can offer to do at their usual time (main.js asks every few minutes): one that
  // happened at least OFFER_TIMES times, mostly in this hour, on this kind of day, and hasn't
  // been done yet today. [{ a, k, times, action, said }], the most frequent first.
  async offers() {
    if (!this.enabled() || !this.available) return [];
    const list = await this.load();
    const d = this.now();
    const since = d.getTime() - WINDOW_DAYS * 86400000;
    const today = new Date(d); today.setHours(0, 0, 0, 0);
    const weekday = d.getDay() >= 1 && d.getDay() <= 5;
    const groups = new Map();
    for (const e of list) {
      if (Date.parse(e.t) < since || !OFFERABLE.includes(e.a)) continue;
      const id = `${e.a}\u0000${String(e.k).toLowerCase()}`;
      if (!groups.has(id)) groups.set(id, { a: e.a, k: e.k, hours: [], days: [], today: false });
      const g = groups.get(id);
      g.hours.push(e.h);
      g.days.push(e.w);
      if (Date.parse(e.t) >= today.getTime()) g.today = true;
    }
    const out = [];
    for (const g of groups.values()) {
      const n = g.hours.length;
      if (n < OFFER_TIMES || g.today) continue;
      const sorted = [...g.hours].sort((x, y) => x - y);
      const mid = sorted[Math.floor(n / 2)];
      if (g.hours.filter((h) => Math.abs(h - mid) <= 1).length / n < 0.6) continue; // no usual time
      if (d.getHours() !== mid) continue;
      const weekdays = g.days.filter((x) => x >= 1 && x <= 5).length;
      if (weekdays === n && !weekday) continue; // a weekday habit, and it's the weekend
      if (weekdays === 0 && weekday) continue; // a weekend habit
      const action = actionFor(g.a, g.k);
      if (!action) continue;
      out.push({ a: g.a, k: g.k, times: n, action, said: `It's about ${pad(mid)}:00. You usually ${OFFER_WORDS[g.a](g.k)} now. Want me to?` });
    }
    return out.sort((x, y) => y.times - x.times);
  }

  // For the system prompt; '' when there is nothing to say.
  async patternsBlock() {
    if (!this.enabled()) return '';
    const p = await this.patterns();
    if (!p.length) return '';
    return [
      'Habits you have noticed (from what the user asked you to do on this computer):',
      ...p.map((x) => `- The user ${x.text}.`),
      'Use them to understand short requests ("the usual", "my music", "open my site", "a timer") and to pick sensible defaults. You may suggest the usual next step once when it clearly fits the time and the request; never list these habits unless the user asks what you have noticed.',
    ].join('\n');
  }

  async forgetAll() {
    this.cache = [];
    if (!this.available) return false;
    try { await this.vault.writeText(FILE, '[]', 'application/json'); } catch { return false; }
    return true;
  }

  // The vault was locked or changed: read it again next time.
  reset() { this.cache = null; }
}

module.exports = { Habits, keyOf, describe, actionFor, FILE, MIN_TIMES, OFFER_TIMES };
