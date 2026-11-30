'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Notes, splitStop } = require('../app/lib/notes');
const DoTags = require('../app/renderer/dotags');
const { actionRules } = require('../app/lib/prompt');

test('dictation: "stop" alone or a clear ending phrase ends it; other uses of the word stay', () => {
  assert.deepStrictEqual(splitStop('Stop.'), { text: '', stop: true });
  assert.deepStrictEqual(splitStop("That's all"), { text: '', stop: true });
  assert.deepStrictEqual(splitStop('Buy milk and eggs. Stop dictation.'), { text: 'Buy milk and eggs.', stop: true });
  assert.deepStrictEqual(splitStop("Call the plumber, that's all."), { text: 'Call the plumber', stop: true });
  assert.deepStrictEqual(splitStop('Meet me at the bus stop'), { text: 'Meet me at the bus stop', stop: false });
  assert.deepStrictEqual(splitStop('Please stop the car here.'), { text: 'Please stop the car here.', stop: false });
  assert.deepStrictEqual(splitStop('  '), { text: '', stop: false });
  assert.strictEqual(splitStop('a\u0007b\n\nc').text, 'ab c');
});

test('dictation: words go into Documents/Aeva Notes/<date>.txt, added to, never replaced', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-notes-'));
  const opened = [];
  let now = new Date(2026, 10, 30, 9, 5);
  const n = new Notes({ home, openPath: async (p) => { opened.push(p); return ''; }, now: () => now });
  const a = n.start();
  assert.strictEqual(a.file, path.join(home, 'Documents', 'Aeva Notes', '2026-11-30.txt'));
  assert.strictEqual(fs.existsSync(a.file), false); // nothing written before something is said
  assert.deepStrictEqual(n.add(a.id, 'First idea for the logo.'), { ok: true, file: a.file, text: 'First idea for the logo.', stop: false });
  assert.strictEqual(n.add(a.id, 'Use the blue. Stop dictation.').stop, true);
  assert.deepStrictEqual(await n.finish(a.id), { ok: true, wrote: true, file: a.file });
  assert.deepStrictEqual(opened, [a.file]);
  assert.strictEqual(n.add(a.id, 'late').ok, false); // finished

  now = new Date(2026, 10, 30, 17, 40);
  const b = n.start();
  n.add(b.id, 'Second note.');
  await n.finish(b.id);
  assert.strictEqual(fs.readFileSync(a.file, 'utf8'), '— 09:05 —\nFirst idea for the logo.\nUse the blue.\n\n— 17:40 —\nSecond note.\n');

  const c = n.start(); // nothing said: no file change, nothing opened
  assert.deepStrictEqual(await n.finish(c.id), { ok: true, wrote: false });
  assert.strictEqual(opened.length, 2);
});

test('dictation: the model is offered the dictate action, shown as "Take a note"', () => {
  assert.match(actionRules('darwin'), /action="dictate"/);
  assert.deepStrictEqual(DoTags.parse('Go ahead. <do action="dictate"/>'), [{ action: 'dictate' }]);
  assert.strictEqual(DoTags.describe({ action: 'dictate' }), 'Take a note');
});
