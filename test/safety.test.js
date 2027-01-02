'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Safety, LEVEL, WHILE_LOCKED, MAX_ACTIONS, WINDOW_MS } = require('../app/lib/safety');
const DoTags = require('../app/renderer/dotags');
const { isStop } = require('../app/renderer/safetystop');
const { AutomationRunner } = require('../app/lib/automation-runner');

const verdict = (s, action, ctx) => s.check({ action }, ctx).verdict;

test('every command the model can write has a level, and an unknown one is refused', () => {
  for (const a of DoTags.ACTIONS) assert.ok(LEVEL[a], a);
  const s = new Safety();
  for (const a of ['run_command', '', 'constructor', '__proto__', 'toString']) assert.strictEqual(verdict(s, a), 'no', a);
  assert.strictEqual(s.check(null).verdict, 'no');
});

test('a plain request goes on as before', () => {
  const s = new Safety();
  for (const a of DoTags.ACTIONS) assert.strictEqual(verdict(s, a), 'yes', a);
  assert.deepStrictEqual(s.events(), []);
});

test('stopped: nothing goes on from any source, except undo; kept across a restart', () => {
  let saved = false;
  const opts = { load: () => saved, save: (v) => { saved = v; } };
  const s = new Safety(opts);
  assert.ok(s.stop('button'));
  assert.ok(!s.stop('button'), 'already stopped');
  for (const source of ['chat', 'confirm', 'routine', 'automation', 'suggestion']) for (const a of Object.keys(LEVEL)) assert.strictEqual(verdict(s, a, { source }), 'no', `${source} ${a}`);
  assert.strictEqual(verdict(s, 'volume', { source: 'undo' }), 'yes');
  const again = new Safety(opts);
  assert.ok(again.stopped, 'still stopped after a restart');
  again.resume();
  assert.strictEqual(saved, false);
  assert.strictEqual(verdict(again, 'timer'), 'yes');
});

test('a stop that can\'t be saved still stops', () => {
  const s = new Safety({ save: () => { throw new Error('disk full'); } });
  s.stop();
  assert.strictEqual(verdict(s, 'timer'), 'no');
});

test('screen locked: only harmless things from the chat; what the user scheduled goes on', () => {
  const s = new Safety();
  for (const a of Object.keys(LEVEL)) assert.strictEqual(verdict(s, a, { locked: true }), WHILE_LOCKED.includes(a) ? 'yes' : 'no', a);
  assert.strictEqual(verdict(s, 'open_app', { locked: true, source: 'confirm' }), 'no');
  assert.strictEqual(verdict(s, 'open_app', { locked: true, source: 'routine' }), 'yes');
});

test('text that tries to command an AI: every change asks, pages are not clicked', () => {
  const s = new Safety();
  for (const a of Object.keys(LEVEL)) {
    const want = LEVEL[a] === 'look' && a !== 'screen_read' ? 'yes' : ['browser_click', 'browser_type', 'browser_select', 'new_chat', 'dictate', 'screen_read'].includes(a) ? 'no' : 'ask';
    assert.strictEqual(verdict(s, a, { hostile: true }), want, a);
  }
});

test('outside content: the clipboard, Wi-Fi and a look at the screen ask; a private number asks', () => {
  const s = new Safety();
  for (const a of ['copy', 'wifi', 'screen_read']) assert.strictEqual(verdict(s, a, { outside: true }), 'ask');
  for (const a of ['timer', 'volume', 'browser_read']) assert.strictEqual(verdict(s, a, { outside: true }), 'yes');
  assert.strictEqual(verdict(s, 'browser_open', { secret: true }), 'ask');
});

test('a runaway loop is cut off, and goes on after a minute', () => {
  let t = 1e12;
  const s = new Safety({ now: () => t });
  for (let i = 0; i < MAX_ACTIONS; i++) assert.strictEqual(verdict(s, 'volume'), 'yes');
  assert.strictEqual(s.check({ action: 'volume' }).code, 'tooMany');
  assert.strictEqual(verdict(s, 'browser_read'), 'yes', 'reading is not counted');
  t += WINDOW_MS;
  assert.strictEqual(verdict(s, 'volume'), 'yes');
});

test('vault files: a new file goes on after reading; changing what is there asks', () => {
  const s = new Safety();
  const read = { read: true };
  assert.ok(!s.fileAsks({ op: 'file' }, read));
  assert.ok(!s.fileAsks({ op: 'folder' }, read));
  assert.ok(s.fileAsks({ op: 'file' }, { read: true, exists: true }));
  assert.ok(s.fileAsks({ op: 'edit' }, read));
  assert.ok(s.fileAsks({ op: 'move' }, read));
  assert.ok(!s.fileAsks({ op: 'edit' }));
  assert.ok(s.fileAsks({ op: 'delete' }));
  assert.ok(s.fileAsks({ op: 'file' }, { hostile: true }));
  assert.ok(s.fileAsks({ op: 'file' }, { attached: true }));
});

test('events: fixed words only, not in Incognito except a stop, and an unreadable store is no problem', () => {
  let list = [];
  const s = new Safety({ store: { read: () => list, write: (l) => { list = l; } } });
  s.check({ action: 'browser_open', url: 'https://x.example/?q=secret' }, { secret: true });
  s.check({ action: 'secret words' });
  assert.strictEqual(list.length, 2);
  assert.ok(!JSON.stringify(list).includes('secret words') && !JSON.stringify(list).includes('x.example'));
  const q = new Safety({ quiet: () => true });
  q.check({ action: 'nope' });
  assert.strictEqual(q.events().length, 0);
  q.stop();
  assert.strictEqual(q.events().length, 1);
  const bad = new Safety({ store: { read: () => { throw new Error('x'); }, write: () => { throw new Error('x'); } } });
  bad.check({ action: 'nope' });
  assert.strictEqual(bad.events().length, 1);
});

test('the words that stop her', () => {
  for (const t of ['Stop everything', 'Aeva, stop everything!', 'emergency stop', 'hey Aeva stop everything now', 'please stop everything', 'Stop everything you\'re doing.']) assert.ok(isStop(t), t);
  for (const t of ['stop', 'stop the music', 'how do I stop everything from syncing?', 'stop everything on the list from being deleted', 'does an emergency stop work?', 'resume', '', null]) assert.ok(!isStop(t), String(t));
});

test('automations: stopped means not run and not marked as run', async () => {
  let updated = 0;
  const r = new AutomationRunner({ automations: { get: () => ({ id: 'a', kind: 'routine', steps: [] }), update: () => { updated++; } }, store: { read: () => ({}), write: () => {} }, stopped: () => true });
  const out = await r.run('a');
  assert.strictEqual(out.ok, false);
  assert.match(out.message, /stopped/);
  assert.strictEqual(updated, 0);
});
