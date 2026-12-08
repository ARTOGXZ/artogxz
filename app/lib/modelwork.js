'use strict';
// How long the model worked in the last hour, and for what. The model's work is what heats the
// computer, so Settings → This device shows this next to the temperature, and aeva.log gets a
// line each hour Aeva was busy. Only times and purposes are kept, never what was asked.

const PURPOSES = {
  answer: 'answering you',
  planning: 'deciding how to answer',
  listening: 'checking sounds the wake word picked up',
  background: 'background work (digests, research, the morning summary)',
  learning: 'learning from corrections',
  reading: 'reading long documents',
  dictation: 'writing down dictation',
  check: 'Check everything',
  other: 'other',
};
const HOUR = 60 * 60 * 1000;

function mins(ms) {
  const m = ms / 60000;
  if (m < 1) return `${Math.max(1, Math.round(ms / 1000))} s`;
  return `${m < 10 ? m.toFixed(1) : Math.round(m)} min`;
}

class ModelWork {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now;
    this.items = []; // { at, purpose, ms }
  }

  add(purpose, ms) {
    if (!(ms > 0)) return;
    this.items.push({ at: this.now(), purpose: PURPOSES[purpose] ? purpose : 'other', ms });
    const cut = this.now() - 2 * HOUR;
    while (this.items.length && this.items[0].at < cut) this.items.shift();
  }

  // { totalMs, calls, by: [{ purpose, label, ms, calls }] } for the last `windowMs`, largest first.
  summary(windowMs = HOUR) {
    const cut = this.now() - windowMs;
    const by = new Map();
    let totalMs = 0;
    let calls = 0;
    for (const x of this.items) {
      if (x.at < cut) continue;
      totalMs += x.ms;
      calls++;
      const b = by.get(x.purpose) || { purpose: x.purpose, label: PURPOSES[x.purpose], ms: 0, calls: 0 };
      b.ms += x.ms;
      b.calls++;
      by.set(x.purpose, b);
    }
    return { totalMs, calls, by: [...by.values()].sort((a, b) => b.ms - a.ms) };
  }

  // "In the last hour the model worked 6.5 min: answering you 4.0 min (12 times); …"
  text(windowMs = HOUR) {
    const s = this.summary(windowMs);
    if (!s.calls) return 'The model has not worked in the last hour.';
    return `In the last hour the model worked ${mins(s.totalMs)}: ${s.by.map((b) => `${b.label} ${mins(b.ms)} (${b.calls} time${b.calls > 1 ? 's' : ''})`).join('; ')}.`;
  }

  // How many wake-word sounds were checked by the model in the window.
  count(purpose, windowMs = HOUR) {
    const cut = this.now() - windowMs;
    return this.items.filter((x) => x.at >= cut && x.purpose === purpose).length;
  }
}

module.exports = { ModelWork, PURPOSES, mins };
