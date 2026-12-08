'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isRetry, retryOf, NOTE } = require('../app/lib/retry');

const u = (text, extra = []) => ({ role: 'user', parts: [...extra, { type: 'text', text }] });
const a = (text) => ({ role: 'assistant', parts: [{ type: 'text', text }] });

test('retry: which phrases ask for the previous question again', () => {
  for (const t of ['Try again.', 'Try again. You know.', 'Aeva, try that again', 'again', 'one more time', 'redo that please', 'Hey Aeva, retry'])
    assert.ok(isRetry(t), t);
  for (const t of ['try again tomorrow', 'open Figma again', 'what is again in French', 'try the other one']) assert.ok(!isRetry(t), t);
});

test('retry: the previous question is asked again, with its screenshot, with a note', () => {
  const img = { type: 'image', url: 'data:image/jpeg;base64,x' };
  const h = [u("What's on my screen?", [img]), a('You are on the Figma home screen.'), u('Try again. You know.')];
  const r = retryOf(h);
  assert.strictEqual(r.length, 3);
  assert.deepStrictEqual(r[2].parts, [{ type: 'text', text: NOTE }, img, { type: 'text', text: "What's on my screen?" }]);
  assert.strictEqual(r[2].parts[r[2].parts.length - 1].text, "What's on my screen?", 'the question is the last text, as for the first time');
  assert.strictEqual(retryOf([u('hello'), a('hi'), u('open Notes')]), null);
  assert.strictEqual(retryOf([u('try again')]), null, 'nothing before it');
});

test('retry: a spoken question the model heard (no transcript) goes again with its recording', () => {
  const audio = { type: 'audio', data: 'AAAA' };
  const h = [u('Answer the question in this voice message.', [audio]), a('…'), u('try again')];
  const r = retryOf(h);
  assert.ok(r[2].parts.some((p) => p.type === 'audio'));
  const typed = retryOf([u('What is 2+2?', [audio]), a('5'), u('try again')]);
  assert.ok(!typed[2].parts.some((p) => p.type === 'audio'), 'with a transcript, the old recording is not sent again');
});

test('smaller model: says why the best model for this computer is not running', () => {
  const { smallerWhy } = require('../app/lib/catalog');
  const m12 = { id: 'g12', name: 'Gemma 4 12B', needGB: 9, tier: 'full' };
  const e4 = { id: 'e4b', name: 'Gemma 4 E4B', needGB: 4, tier: 'standard' };
  const unc = { id: 'unc', name: 'Uncensored', needGB: 9, tier: 'full', manual: true };
  const installed = [m12, e4, unc];
  const budget = { accel: 'metal', budgetGB: 14 };
  assert.strictEqual(smallerWhy({ installed, budget, loadedId: 'g12' }), null, 'the best is running');
  assert.strictEqual(smallerWhy({ installed, budget, loadedId: 'e4b', cool: true }).reason, 'cool');
  assert.strictEqual(smallerWhy({ installed, budget, loadedId: 'e4b', heat: true, cool: true }).reason, 'heat');
  assert.strictEqual(smallerWhy({ installed, budget, loadedId: 'e4b', overrideId: 'e4b' }).reason, 'chosen');
  const f = smallerWhy({ installed, budget, loadedId: 'e4b', failed: 'out of memory\nmore' });
  assert.deepStrictEqual([f.reason, f.detail, f.best.name, f.running.name], ['failed', 'out of memory', 'Gemma 4 12B', 'Gemma 4 E4B']);
  assert.strictEqual(smallerWhy({ installed, budget: { accel: 'metal', budgetGB: 6 }, loadedId: 'e4b' }), null, 'the 12B does not fit: E4B is the best');
  assert.strictEqual(smallerWhy({ installed, budget, loadedId: 'unc' }), null, 'a model the user picked that is as big');
});
