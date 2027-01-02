'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Consent, needs, mode, afterLook, withoutScreenWords } = require('../app/lib/screenaccess');
const { Safety } = require('../app/lib/safety');
const { actionRules } = require('../app/lib/prompt');
const { chatOnly } = require('../app/lib/workintent');
const Decide = require('../app/lib/decide');

test('she asks unless the user chose otherwise; never looks when it is off', () => {
  for (const v of [undefined, null, '', 'yes', true, 'ask']) assert.strictEqual(needs(v), 'ask', String(v));
  assert.strictEqual(needs('allow'), 'look');
  for (const ctx of [{}, { online: true }, { gate: 'ask' }]) assert.strictEqual(needs('off', ctx), 'off');
  assert.strictEqual(mode('everything'), 'ask');
});

test('"always" still asks when the picture would go online, or after outside content', () => {
  assert.strictEqual(needs('allow', { online: true }), 'ask');
  assert.strictEqual(needs('allow', { gate: 'ask' }), 'ask');
});

test('the card: each answer once, "always" only where offered', async () => {
  const c = new Consent();
  let id;
  const ask = (o) => c.ask((x) => { id = x; }, o);
  let p = ask();
  assert.ok(c.answer(id, 'once'));
  assert.ok(!c.answer(id, 'once'), 'used up');
  assert.strictEqual(await p, 'once');
  p = ask(); c.answer(id, 'always');
  assert.strictEqual(await p, 'no', 'not offered, so it is not a yes');
  p = ask({ always: true }); c.answer(id, 'always');
  assert.strictEqual(await p, 'always');
  p = ask(); c.answer(id, 'anything');
  assert.strictEqual(await p, 'no');
  assert.ok(!c.answer('made-up', 'once'));
});

test('no press, or a stopped answer: not allowed', async () => {
  const quick = new Consent({ waitMs: 10 });
  assert.strictEqual(await quick.ask(() => {}), 'no');
  const c = new Consent();
  const a = new AbortController();
  const p = c.ask(() => {}, { signal: a.signal });
  a.abort();
  assert.strictEqual(await p, 'no');
  assert.strictEqual(await c.ask(() => assert.fail('no card'), { signal: a.signal }), 'no');
  assert.strictEqual(c.waiting.size, 0);
});

test('the safety gate: no look while stopped, locked or after text that commands an AI', () => {
  const s = new Safety();
  const v = (ctx) => s.check({ action: 'screen_read' }, ctx).verdict;
  assert.strictEqual(v(), 'yes');
  assert.strictEqual(v({ outside: true }), 'ask');
  assert.strictEqual(v({ hostile: true }), 'no');
  assert.strictEqual(v({ locked: true }), 'no');
  s.stop('button');
  assert.strictEqual(v(), 'no');
});

test('the model is offered the command only when she may look', () => {
  assert.match(actionRules('darwin', [], [], true, true), /action="screen_read"/);
  assert.doesNotMatch(actionRules('darwin', [], [], true), /screen_read/);
  const ctx = { canAct: true, canSearch: true };
  const choices = (o) => Decide.schema(o).properties.action.properties.action.enum;
  assert.ok(choices({ ...ctx, canLook: true }).includes('screen_read'));
  assert.ok(!choices(ctx).includes('screen_read'));
  assert.doesNotMatch(Decide.prompt('Hi', [], ctx)[0].content, /screen_read/);
  const json = '{"next":"action","action":{"action":"screen_read"}}';
  assert.deepStrictEqual(Decide.parse(json, { canLook: true }).action, { action: 'screen_read' });
  assert.strictEqual(Decide.parse(json).action, null);
});

test('with the picture: the question again, and how to answer a reply or a total', () => {
  const note = (q) => afterLook(q);
  assert.match(note('Reply to this message'), /"Reply to this message"[^]*Write only the text of that reply/);
  assert.match(note('Is this total right?'), /add them one at a time/);
  assert.doesNotMatch(note("What's on my screen?"), /text of that reply|one at a time/);
  for (const q of ['Reply to this message', "What's on my screen?"]) assert.doesNotMatch(note(q), /one short sentence/);
});

test('"my screen" is not a screen to design, and the question is answered in the chat', () => {
  assert.ok(chatOnly(withoutScreenWords("What's on my screen?")));
  assert.ok(!chatOnly(withoutScreenWords('What should I design for the login screen on my screen?')));
  assert.match(withoutScreenWords('Design a login screen'), /login screen/);
});
