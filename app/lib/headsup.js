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
        key, kind: 'calendar',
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

module.exports = { HeadsUp, LEAD_MS, plainTitle };
