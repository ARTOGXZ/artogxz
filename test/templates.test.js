'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Templates, DEFAULTS, noteFor, maxTokensFor, clean } = require('../app/lib/templates');

test('starts with the starter templates, and saves, edits and removes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-tpl-'));
  const t = new Templates(dir);
  assert.deepStrictEqual(t.list().map((x) => x.id), DEFAULTS.map((x) => x.id));
  t.save({ name: 'Meeting notes', instructions: 'Turn my notes into decisions and action items.', length: 'short' });
  const mine = t.list().find((x) => x.name === 'Meeting notes');
  assert.ok(mine && /^[0-9a-f]{12}$/.test(mine.id));
  t.save({ ...mine, name: 'Meeting summary' });
  assert.strictEqual(t.get(mine.id).name, 'Meeting summary');
  assert.strictEqual(t.list().length, DEFAULTS.length + 1);
  t.remove('rewrite');
  assert.strictEqual(t.get('rewrite'), null);
  t.reset();
  assert.strictEqual(t.list().length, DEFAULTS.length);
  fs.writeFileSync(path.join(dir, 'templates.json'), 'not json');
  assert.strictEqual(t.list().length, DEFAULTS.length); // unreadable file: the starters
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a template needs a name and instructions; values are limited', () => {
  assert.throws(() => clean({ name: '', instructions: 'x' }), /name/);
  assert.throws(() => clean({ name: 'x', instructions: ' ' }), /instructions/);
  const c = clean({ id: '../../evil', name: 'n'.repeat(80), instructions: 'i', length: 'huge', screen: 'yes' });
  assert.notStrictEqual(c.id, '../../evil');
  assert.strictEqual(c.name.length, 40);
  assert.strictEqual(c.length, 'normal');
  assert.strictEqual(c.screen, true);
});

test('the note carries the instructions, the example only when complete, and the length', () => {
  const rewrite = DEFAULTS.find((x) => x.id === 'rewrite');
  const n = noteFor(rewrite);
  assert.ok(n.startsWith('[Template "Rewrite clearly", chosen by the user'));
  assert.ok(n.includes('Input: hey so i was wondering') && n.includes('Output: Could we move'));
  assert.ok(!noteFor({ ...rewrite, exampleOut: '' }).includes('Example'));
  assert.ok(noteFor({ ...rewrite, length: 'short' }).includes('Keep the answer short.'));
  assert.strictEqual(maxTokensFor({ length: 'short' }, 3000), 400);
  assert.strictEqual(maxTokensFor({ length: 'short' }, 300), 300);
  assert.strictEqual(maxTokensFor({ length: 'long' }, 3000), 3000);
  assert.strictEqual(maxTokensFor(null, 1200), 1200);
});
