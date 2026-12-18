'use strict';
// What of the chat reaches the model: a follow-up must never arrive without the chat before it.
const test = require('node:test');
const assert = require('node:assert');
const { buildMessages } = require('../app/lib/prompt');
const Decide = require('../app/lib/decide');
const catalog = require('../app/catalog.json');

const t = (role, text) => ({ role, parts: [{ type: 'text', text }] });
const textOf = (m) => (typeof m.content === 'string' ? m.content : m.content.map((p) => p.text || '').join(' '));

test('context: with long instructions the last exchanges still reach the model, shortened', () => {
  // As on a 16 GB Mac: 8,192 tokens, 3,000 kept for the answer, about 4,500 of instructions.
  const system = 'x'.repeat(4500 * 3.5);
  const history = [t('user', 'My cat is called Miso.'), t('assistant', `Nice name. ${'b'.repeat(4000)} The vet is on Monday.`), t('user', 'And the dog is Pepper.'), t('assistant', 'Noted.'), t('user', 'What are their names?')];
  const m = buildMessages({ system, history, contextTokens: 8192, maxAnswerTokens: 3000, liveNote: 'n'.repeat(3000) });
  assert.deepStrictEqual(m.map((x) => x.role), ['system', 'user', 'assistant', 'user', 'assistant', 'user']);
  const all = m.slice(1).map(textOf).join(' ');
  assert.match(all, /Miso/);
  assert.match(all, /Pepper/);
  assert.match(all, /The vet is on Monday/, 'the end of a long answer too');
  assert.ok(textOf(m[2]).length < 700);
});

test('context: a chat that fits is sent as it is', () => {
  const history = [t('user', 'a'), t('assistant', 'b'.repeat(3000)), t('user', 'c')];
  const m = buildMessages({ system: 's', history, contextTokens: 16384, maxAnswerTokens: 3000 });
  assert.strictEqual(m.length, 4);
  assert.strictEqual(textOf(m[2]).length, 3000);
});

test('context: the decision sees the start and end of the newest answer, and names who is meant', () => {
  const p = Decide.prompt('how old is he?', [{ role: 'user', text: 'CEO?' }, { role: 'assistant', text: `Jensen Huang. ${'x '.repeat(600)}Also Lisa Su.` }], { canSearch: true });
  assert.match(p[1].content, /Jensen Huang/);
  assert.match(p[1].content, /Also Lisa Su/);
  assert.match(p[0].content, /take who or what is meant from the earlier conversation/);
});

test('context: Qwen keeps the long conversation room on a 16 GB computer', () => {
  assert.strictEqual(catalog.models.find((m) => m.id === 'qwen35-9b').lightContext, true);
  assert.ok(!catalog.models.find((m) => m.id === 'gemma4-12b').lightContext);
});
