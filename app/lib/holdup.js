'use strict';
// When Aeva's main process was held up (the window can't redraw then), for aeva.log. The clock
// also jumps while the computer sleeps, which isn't a freeze: macOS wakes briefly now and then
// with the screen off, and each of those looked like a freeze of minutes in the log. So a jump is
// reported only if the computer wasn't asleep: main.js passes on powerMonitor's suspend and resume.
// "resume" can arrive a moment after the jump is seen, so a jump is judged a little later.

class HoldUp {
  // report(ms): a real hold-up. every: the tick; min: shorter ones aren't reported.
  constructor({ report, now = () => Date.now(), every = 500, min = 1000, settle = 3000 }) {
    Object.assign(this, { report, now, every, min, settle });
    this.last = now();
    this.asleep = false;
    this.changed = -Infinity; // when the computer last went to sleep or woke
    this.waiting = []; // jumps not judged yet: { from, ms, at }
  }

  suspend() { this.asleep = true; this.changed = this.now(); }

  resume() { this.asleep = false; this.changed = this.now(); }

  tick() {
    const t = this.now();
    const ms = t - this.last - this.every;
    if (ms > this.min) this.waiting.push({ from: this.last, ms, at: t, asleep: this.asleep });
    this.last = t;
    this.waiting = this.waiting.filter((w) => {
      if (w.asleep || this.asleep || this.changed >= w.from) return false; // it slept
      if (t - w.at < this.settle) return true;
      this.report(w.ms);
      return false;
    });
  }
}

module.exports = { HoldUp };
