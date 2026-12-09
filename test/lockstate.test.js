'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { LockState } = require('../app/lib/lockstate');

test('lock: the password screen reporting "active" does not unlock it (the bug on the Mac)', () => {
  const l = new LockState();
  l.event('lock', 'Figma');
  l.system('active'); // typing the password
  l.system('idle');
  assert.strictEqual(l.isLocked, true);
  l.front('Figma'); // the same app as before the lock: no sign of anyone in
  assert.strictEqual(l.isLocked, true);
  l.event('unlock');
  assert.strictEqual(l.isLocked, false);
});

test('lock: the login window in front locks it; another app, or Aeva used, unlocks it', () => {
  const log = [];
  const l = new LockState({ log: (m) => log.push(m), isSelf: (n) => n === 'Aeva' });
  l.front('Figma');
  l.front('loginwindow');
  assert.strictEqual(l.isLocked, true);
  l.front('Aeva');
  assert.strictEqual(l.isLocked, true, 'Aeva in front proves nothing');
  l.front('Safari');
  assert.strictEqual(l.isLocked, false);
  assert.deepStrictEqual(log, ['[lock] locked (the login window is in front)', '[lock] unlocked (switched to another app)'], 'no app names in the log');
  l.system('locked');
  assert.strictEqual(l.isLocked, true);
  l.userActive();
  assert.strictEqual(l.isLocked, false);
});

test('lock: let go after 12 hours with no sign of an unlock', () => {
  let t = 0;
  const l = new LockState({ now: () => t });
  l.event('lock');
  t = 11 * 3600000;
  assert.strictEqual(l.isLocked, true);
  t = 13 * 3600000;
  assert.strictEqual(l.isLocked, false);
});
