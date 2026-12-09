'use strict';
// Heads-ups: Aeva speaks up by herself, without being asked, when something needs the
// user's attention soon. Each one is said once.
//   - a calendar event starts in 10 minutes or less (with its place, if it has one)
//   - the battery is at 20% or less and not charging, and again at 10%
// main.js shows each one as a notification and a toast, and says it out loud when the
// user is at the computer (Settings → Answers → "Heads-ups").

const LEAD_MS = 10 * 60 * 1000;
const BATTERY_STEPS = [20, 10];

function clock(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function minutesWord(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  return `${m} minute${m === 1 ? '' : 's'}`;
}

// Calendar titles are written by whoever made the event: keep them short and plain.
function plainTitle(s) {
  return String(s || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'An event';
}

class HeadsUp {
  constructor({ now = () => Date.now(), leadMs = LEAD_MS } = {}) {
    Object.assign(this, { now, leadMs });
    this.told = new Map(); // key -> when it was said
  }

  // events: upcoming calendar events; battery: { percent, charging } or null.
  // Returns the heads-ups due now: [{ key, kind, title, body, said }].
  check({ events = [], battery = null } = {}) {
    const t = this.now();
    const out = [];
    for (const e of Array.isArray(events) ? events : []) {
      if (!e || e.allDay || !e.start) continue;
      const start = Date.parse(e.start);
      if (!(start > t && start - t <= this.leadMs)) continue;
      const key = `cal:${e.id}:${e.start}`;
      if (this.told.has(key)) continue;
      const title = plainTitle(e.title);
      const where = plainTitle(e.location || '');
      const place = e.location ? ` at ${where}` : '';
      out.push({
        key, kind: 'calendar', startsAt: start,
        title: `${title} at ${clock(start)}`,
        body: `Starts in ${minutesWord(start - t)}${place}.`,
        said: `Heads up: ${title} starts in ${minutesWord(start - t)}${place}.`,
      });
    }
    if (battery && Number.isFinite(battery.percent)) {
      if (battery.charging) {
        for (const k of [...this.told.keys()]) if (k.startsWith('battery:')) this.told.delete(k);
      } else {
        const step = BATTERY_STEPS.filter((s) => battery.percent <= s).pop();
        const key = step != null ? `battery:${step}` : '';
        if (key && !this.told.has(key)) {
          // At 10%, the 20% one counts as said too (no double heads-up after a jump).
          for (const s of BATTERY_STEPS) if (s >= step) this.told.set(`battery:${s}`, t);
          out.push({
            key, kind: 'battery',
            title: `Battery at ${battery.percent}%`,
            body: 'Not charging. Plug in the computer soon.',
            said: `Heads up: the battery is at ${battery.percent} percent. You may want to plug in.`,
          });
        }
      }
    }
    for (const n of out) this.told.set(n.key, t);
    // Forget calendar heads-ups after a day.
    for (const [k, at] of this.told) if (k.startsWith('cal:') && t - at > 24 * 60 * 60 * 1000) this.told.delete(k);
    return out;
  }
}

// The welcome-back briefing: said when the user comes back after an hour or more away. Made
// by the app from what it knows (no model, so nothing is made up): a greeting, the weather,
// what is left on the calendar today, and today's reminders. Returns the heads-up, or null.
//   now: ms; awayMs: how long they were away; weather: live.snapshot().weather.card or null;
//   events: upcoming events (null when the calendar isn't connected); reminders: [{ text, due }].
const WELCOME_AWAY_MS = 60 * 60 * 1000;
function welcome({ now, awayMs, weather = null, events = null, reminders = [], ready = [] }) {
  if (!(awayMs >= WELCOME_AWAY_MS)) return null;
  const d = new Date(now);
  const h = d.getHours();
  const overnight = awayMs >= 5 * 60 * 60 * 1000 && h >= 4 && h < 12;
  const greeting = overnight ? 'Good morning.' : h >= 5 && h < 12 ? 'Welcome back. Good morning.'
    : h >= 12 && h < 17 ? 'Welcome back. Good afternoon.' : h >= 17 && h < 23 ? 'Welcome back. Good evening.' : 'Welcome back.';
  const parts = [greeting];
  const end = new Date(d); end.setHours(23, 59, 59, 999);
  if (weather && Number.isFinite(weather.temp)) {
    const u = weather.unit === 'F' ? 'F' : 'C';
    const today = (weather.days || [])[0];
    let w = `It's ${weather.temp} degrees and ${weather.cond || 'unknown conditions'}`;
    if (today && h < 17 && Number.isFinite(today.hi)) w += `, up to ${today.hi} today`;
    if (today && today.rain != null && today.rain >= 40) w += `, with a ${today.rain}% chance of rain`;
    parts.push(`${w}.`.replace(' degrees', `°${u}`));
  }
  if (Array.isArray(events)) {
    const left = events.filter((e) => e && !e.allDay && Date.parse(e.start) > now && Date.parse(e.start) <= end.getTime())
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    if (left.length) {
      const first = left[0];
      parts.push(left.length === 1
        ? `You have one more event today: ${plainTitle(first.title)} at ${clock(Date.parse(first.start))}.`
        : `You have ${left.length} more events today. The next is ${plainTitle(first.title)} at ${clock(Date.parse(first.start))}.`);
    } else if (h < 20) {
      parts.push('Nothing else on your calendar today.');
    }
  }
  const rem = (reminders || []).filter((r) => r && r.due > now && r.due <= end.getTime()).sort((a, b) => a.due - b.due);
  if (rem.length) parts.push(`Reminder${rem.length > 1 ? 's' : ''} later: ${rem.slice(0, 2).map((r) => `${plainTitle(r.text)} at ${clock(r.due)}`).join('; ')}.`);
  // What Aeva finished while the user was away (background research).
  const done = (ready || []).filter(Boolean).slice(0, 2).map(plainTitle);
  if (done.length) parts.push(`While you were away I finished looking into ${done.join(' and ')}. Say "show me what you found".`);
  if (parts.length === 1) return null; // nothing to tell beyond hello
  const said = parts.join(' ');
  return { key: `welcome:${now}`, kind: 'welcome', title: overnight ? 'Good morning' : 'Welcome back', body: parts.slice(1).join(' '), said };
}

// "Yes" to an offer ("It's about 9:00. You usually open Spotify now. Want me to?").
function isYes(text) {
  const t = String(text || '').toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^(hey |ok |okay )?(aeva|eva|ava) /, '');
  return /^(yes|yeah|yep|yup|sure|ok|okay|do it|go ahead|please|please do|yes please|sure go ahead|ok do it|okay do it|yes do it|go for it)( please| thanks| thank you)?$/.test(t);
}

module.exports = { HeadsUp, LEAD_MS, plainTitle, welcome, WELCOME_AWAY_MS, isYes };
