'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../app/lib/compact');
const R = require('../app/renderer/compact');

const msg = (role, chars, extra = '') => ({ role, parts: [{ type: 'text', text: extra + 'x'.repeat(chars) }] });
const chat = (n, chars) => Array.from({ length: n }, (_, i) => msg(i % 2 ? 'assistant' : 'user', chars, `#${i} `));

test('compact: nothing to do while the chat fits; the cut depends on the room the AI has', () => {
  const h = chat(20, 700); // about 4,000 tokens
  assert.strictEqual(C.cutPoint(h, 100000), 0, 'an online AI\'s big context: no need');
  const k = C.cutPoint(h, 4000); // a small local context
  assert.ok(k >= 4 && k < 18, `cut at ${k}`);
  assert.strictEqual(h[k].role, 'user', 'the kept part starts at a question');
  const keptTokens = h.slice(k).reduce((n, m) => n + m.parts[0].text.length / 3.5, 0);
  assert.ok(keptTokens <= 4000 * C.KEEP + 400, `kept ${keptTokens}`);
  assert.strictEqual(C.cutPoint(chat(5, 5000), 1000), 0, 'too few messages to be worth it');
});

test('compact: the summary request holds the transcript and the previous summary; the note for the model', () => {
  const p = C.prompt({ messages: [msg('user', 0, 'the secret word is KIWI'), msg('assistant', 0, 'noted')], previous: 'Topic: fruit', words: 300 });
  assert.match(p[0].content, /at most 300 words/);
  assert.match(p[1].content, /Summary of the part before this \(merge it in\):\nTopic: fruit/);
  assert.match(p[1].content, /User: the secret word is KIWI\n\nAeva: noted/);
  const long = C.transcript(chat(5, 5000), 10000);
  assert.ok(long.length < 10100 && /part of the chat left out/.test(long));
  assert.match(C.note('S', 12), /^\[Summary of the earlier part of this chat \(12 older messages\)[\s\S]*\nS\]$/);
  assert.strictEqual(C.note('', 3), '');
});

test('compact (renderer): only what follows the newest marker is sent, with its summary', () => {
  const h = [msg('user', 1), msg('assistant', 1), { role: 'compact', text: 'old', count: 2 }, msg('user', 1), msg('assistant', 1), { role: 'compact', text: 'newer', count: 4 }, msg('user', 1)];
  const r = R.forModel(h);
  assert.strictEqual(r.summary, 'newer');
  assert.strictEqual(r.history.length, 1);
  assert.strictEqual(r.count, 4, 'messages before the newest marker, markers not counted');
  const plain = R.forModel([msg('user', 1)]);
  assert.deepStrictEqual([plain.summary, plain.history.length], ['', 1]);
  const ins = R.insert([msg('user', 1), msg('assistant', 1), msg('user', 1)], 0, 2, { text: 's' });
  assert.deepStrictEqual(ins.map((m) => m.role), ['user', 'assistant', 'compact', 'user']);
});

test('compact: the outline of what has no summary yet: the questions in order, the first and the latest when there are too many', () => {
  const C = require('../app/lib/compact');
  const u = (t) => ({ role: 'user', parts: [{ type: 'text', text: 'File "x.txt": secret' }, { type: 'text', text: t }] });
  const a = { role: 'assistant', parts: [{ type: 'text', text: 'an answer' }] };
  const few = C.outline([u('first?'), a, u('second?'), a]);
  assert.match(few, /4 older messages are left out/);
  assert.match(few, /- first\?\n- second\?/);
  assert.doesNotMatch(few, /an answer|secret/);
  const many = C.outline(Array.from({ length: 200 }, (_, i) => u(`question ${i} ${'long '.repeat(40)}`)));
  assert.match(many, /- question 0 [\s\S]*- question 2 [\s\S]*- …[\s\S]*- question 199 /);
  assert.ok(many.length < 2000, String(many.length));
  assert.strictEqual(C.outline([a]), '');
});
