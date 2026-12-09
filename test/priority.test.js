'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Priority } = require('../app/lib/priority');

// A fake engine: each call streams `words` pieces, one per tick, and stops when its signal fires.
function fakeEngine(log) {
  return async function* chat(opts) {
    log.push(`start ${opts.purpose}`);
    for (let i = 0; i < (opts.words || 5); i++) {
      if (opts.signal && opts.signal.aborted) { log.push(`stopped ${opts.purpose}`); throw new Error('aborted'); }
      await new Promise((r) => setTimeout(r, 5));
      yield { content: `${opts.purpose[0]}` };
    }
    log.push(`end ${opts.purpose}`);
  };
}
const drain = async (it) => { let t = ''; for await (const d of it) t += d.content; return t; };

test('priority: a question stops a background call, which is done again after it', async () => {
  const log = [];
  const p = new Priority({ chat: fakeEngine(log), waitMs: 2 });
  const bg = p.run({ purpose: 'background', words: 20 });
  await new Promise((r) => setTimeout(r, 20)); // the background call is under way
  const q = await drain(p.forQuestion({ purpose: 'answer', words: 3 }));
  assert.strictEqual(q, 'aaa');
  assert.strictEqual(await bg, 'b'.repeat(20), 'the background text is whole (the stopped try is not mixed in)');
  assert.deepStrictEqual(log.filter((l) => /answer/.test(l)), ['start answer', 'end answer']);
  assert.ok(log.indexOf('stopped background') < log.indexOf('end answer'), log.join(', '));
  assert.ok(log.lastIndexOf('start background') > log.indexOf('end answer'), 'redone after the question');
});

test('priority: background work waits while a question is being answered', async () => {
  const log = [];
  const p = new Priority({ chat: fakeEngine(log), waitMs: 2 });
  const q = drain(p.forQuestion({ purpose: 'answer', words: 6 }));
  await new Promise((r) => setTimeout(r, 5));
  const bg = p.run({ purpose: 'background', words: 2 });
  await q;
  await bg;
  assert.ok(log.indexOf('start background') > log.indexOf('end answer'), log.join(', '));
});

test('priority: a question that waits for its own background step is not stuck', async () => {
  const log = [];
  const p = new Priority({ chat: fakeEngine(log), waitMs: 2 });
  // A routine's digest step: the question has no model call running while it waits.
  const done = await Promise.race([p.run({ purpose: 'background', words: 2 }), new Promise((r) => setTimeout(() => r('stuck'), 500))]);
  assert.strictEqual(done, 'bb');
});

test('priority: the caller can stop background work, and "not ready" is reported', async () => {
  const p = new Priority({ chat: fakeEngine([]), waitMs: 2 });
  const c = new AbortController();
  const bg = p.run({ purpose: 'background', words: 50 }, c.signal);
  setTimeout(() => c.abort(), 15);
  await assert.rejects(bg);
  const notReady = new Priority({ chat: fakeEngine([]), check: () => { throw new Error('the model is not ready'); } });
  await assert.rejects(notReady.run({ purpose: 'background' }), /not ready/);
});
