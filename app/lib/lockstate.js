'use strict';
// Whether the screen is locked, from several signals, so Aeva says nothing at the password
// screen (main.js holds the welcome, "when I'm back" reminders and heads-ups until unlock).
//
// Locked by: the system's lock event (Electron's 'lock-screen'), the system reporting 'locked'
// (getSystemIdleState, where it can), or macOS's login window being the app in front.
// Unlocked only by evidence that the user is in: the unlock event, a switch to another app after
// the lock, or the user using Aeva's own window. Not by the system's idle state: at the password
// screen a Mac can report 'active' while the password is typed, and trusting that played the
// welcome before sign-in. A lock with no sign of an unlock for 12 hours is let go.

const LOGIN = /^loginwindow$/i;
const MAX_LOCK_MS = 12 * 60 * 60 * 1000;

class LockState {
  constructor({ now = () => Date.now(), log = () => {}, isSelf = () => false } = {}) {
    Object.assign(this, { now, log, isSelf });
    this.locked = false;
    this.since = 0;
    this.frontAtLock = '';
  }

  lock(why, front = '') {
    if (this.locked) return;
    this.locked = true;
    this.since = this.now();
    this.frontAtLock = front;
    this.log(`[lock] locked (${why})`);
  }

  unlock(why) {
    if (!this.locked) return;
    this.locked = false;
    this.log(`[lock] unlocked (${why})`);
  }

  // Electron's lock-screen / unlock-screen events.
  event(type, front = '') {
    if (type === 'lock') this.lock('the system locked the screen', front);
    else if (type === 'unlock') this.unlock('the system unlocked the screen');
  }

  // What the system reports now ('locked', 'active', 'idle', 'unknown'): only 'locked' counts.
  system(state, front = '') {
    if (state === 'locked') this.lock('the system reports the screen locked', front);
  }

  // The app in front (Mac, lsappinfo), checked every few seconds.
  front(name) {
    const n = String(name || '');
    if (!n) return;
    if (LOGIN.test(n)) { this.lock('the login window is in front'); return; }
    // After a lock, a different app in front means someone is using the computer.
    if (this.locked && !this.isSelf(n) && n !== this.frontAtLock) this.unlock('switched to another app'); // no app names in the log
    if (!this.locked) this.frontAtLock = n;
  }

  // The user typed or clicked in Aeva's window.
  userActive() { this.unlock('Aeva\'s window was used'); }

  get isLocked() {
    if (this.locked && this.now() - this.since > MAX_LOCK_MS) this.unlock('no unlock seen for 12 hours');
    return this.locked;
  }
}

module.exports = { LockState, MAX_LOCK_MS };
