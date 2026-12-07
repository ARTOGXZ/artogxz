'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Activity, undoFor, isUndoPhrase } = require('../app/lib/activity');

const memStore = () => { let l = []; return { read: () => l, write: (x) => { l = x; } }; };

test('undo: the opposite of each action that has a clear one', () => {
  assert.deepStrictEqual(undoFor({ action: 'timer', minutes: 5 }, { timerId: 7 }), { kind: 'cancel-timer', id: 7, label: 'Cancel the timer' });
  assert.deepStrictEqual(undoFor({ action: 'dark_mode', mode: 'on' }).action, { action: 'dark_mode', mode: 'off' });
  assert.deepStrictEqual(undoFor({ action: 'wifi', on: true }).action, { action: 'wifi', on: false });
  assert.deepStrictEqual(undoFor({ action: 'media', command: 'play' }).action, { action: 'media', command: 'pause' });
  assert.strictEqual(undoFor({ action: 'open_app', name: 'YouTube' }, { inPane: true }).kind, 'browser-back');
  assert.strictEqual(undoFor({ action: 'open_app', name: 'Spotify' }), null);
  assert.strictEqual(undoFor({ action: 'open_url', url: 'https://x.com', app: 'Safari' }, { inPane: false }), null);
  assert.deepStrictEqual(undoFor({ action: 'volume', mute: true }).action, { action: 'volume', mute: false });
  assert.deepStrictEqual(undoFor({ action: 'volume', change: 'up' }).action, { action: 'volume', change: 'down' });
  assert.deepStrictEqual(undoFor({ action: 'device', device: 'Lamp', command: 'power', value: 'on' }).action, { action: 'device', device: 'Lamp', command: 'power', value: 'off' });
  assert.strictEqual(undoFor({ action: 'browser_open', url: 'https://x.org' }).kind, 'browser-back');
  assert.strictEqual(undoFor({ action: 'automation', kind: 'digest' }, { automationId: 'abc' }).kind, 'automation-remove');
  for (const a of [{ action: 'open_app', name: 'Notes' }, { action: 'open_file', path: '/x' }, { action: 'volume', level: 30 }, { action: 'media', command: 'next' }, { action: 'lock_screen' }])
    assert.strictEqual(undoFor(a), null, a.action);
});

test('activity: kept newest last, undone once, nothing in Incognito', async () => {
  let incognito = false;
  const act = new Activity({ store: memStore(), enabled: () => !incognito });
  act.record({ action: 'open_app', name: 'Notes' }, { ok: true, label: 'Open Notes' }, 'chat');
  const t = act.record({ action: 'timer', minutes: 5 }, { ok: true, label: 'Timer 5 min' }, 'chat', { timerId: 3 });
  act.record({ action: 'media', command: 'play' }, { ok: false, label: 'Play', message: 'no player' }, 'chat');
  assert.strictEqual(act.list().length, 3);
  assert.strictEqual(act.list()[2].undo, null, 'a failed action has no undo');
  assert.strictEqual(act.lastUndoable().id, t.id);
  const ran = [];
  const r = await act.undo(t.id, async (u) => { ran.push(u); return { ok: true }; });
  assert.deepStrictEqual(r, { ok: true, message: 'Undone: Cancel the timer' });
  assert.deepStrictEqual(ran, [{ kind: 'cancel-timer', id: 3, label: 'Cancel the timer' }]);
  assert.strictEqual((await act.undo(t.id, async () => ({ ok: true }))).message, 'Already undone.');
  assert.strictEqual(act.lastUndoable(), null);
  incognito = true;
  assert.strictEqual(act.record({ action: 'wifi', on: false }, { ok: true }, 'chat'), null);
  assert.strictEqual(act.list().length, 3);
});

test('"undo that" and the ways it is said', () => {
  for (const t of ['undo', 'Undo that.', 'Aeva, undo that', 'take that back', 'undo the last thing please', 'reverse that']) assert.ok(isUndoPhrase(t), t);
  for (const t of ['how do I undo in Figma?', 'undo my last commit', 'cancel my subscription']) assert.ok(!isUndoPhrase(t), t);
});
