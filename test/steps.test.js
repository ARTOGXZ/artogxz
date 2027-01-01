'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { StepRunner, signature, MAX_STEPS } = require('../app/lib/steps');

const runner = (over = {}) => {
  const done = [];
  const r = new StepRunner({
    perform: async (a) => { done.push(a); if (a.fail) return { ok: false, message: 'it broke' }; if (a.action === 'calendar_add') return { ok: false, pending: true, confirmId: 'x', confirmText: 'Add', message: 'waiting for you to confirm' }; return { ok: true, message: '' }; },
    describe: (a) => `${a.action} ${a.n || ''}`.trim(),
    ...over,
  });
  return { r, done };
};

test('steps: each command is carried out once, and the model is told the result', async () => {
  const { r, done } = runner();
  const s1 = await r.step({ action: 'open_app', name: 'Safari' });
  assert.strictEqual(s1.result.ok, true);
  assert.match(s1.note, /\[Step 1 result, added by the app: open_app: done\.\]/);
  assert.match(s1.note, /at most 5 more/);
  // The same command again (attributes in another order, other case) is not carried out.
  const again = await r.step({ name: 'safari', action: 'open_app' });
  assert.strictEqual(again.result.ok, false);
  assert.match(again.result.message, /already done/);
  assert.strictEqual(done.length, 1);
  assert.strictEqual(signature({ a: 1, b: 'X' }), signature({ b: 'x ', a: '1' }));
});

test('steps: stop at the step limit; later commands are not carried out', async () => {
  const { r, done } = runner();
  for (let i = 0; i < MAX_STEPS; i++) await r.step({ action: 'timer', n: i });
  assert.strictEqual(done.length, MAX_STEPS);
  assert.ok(!r.canAct);
  assert.match(r.results[MAX_STEPS - 1] && r.note(r.results[MAX_STEPS - 1]), /task has stopped: the limit of 6 steps was reached\. Do not write any more commands/);
  const extra = await r.step({ action: 'timer', n: 99 });
  assert.match(extra.result.message, /^not done: the limit of 6 steps/);
  assert.strictEqual(done.length, MAX_STEPS);
  assert.deepStrictEqual(r.leftover([{ action: 'volume', n: 1 }, null]).map((x) => x.ok), [false, false]);
});

test('steps: stop after 3 failures, after asking for the same step again, or when stopped', async () => {
  let { r } = runner();
  await r.step({ action: 'a', fail: 1 });
  await r.step(null); // not understood
  assert.ok(r.canAct);
  const third = await r.step({ action: 'b', fail: 1 });
  assert.ok(!r.canAct);
  assert.match(third.note, /3 steps failed/);
  assert.match(third.note, /FAILED \(it broke\)\. It did not happen/);

  ({ r } = runner());
  await r.step({ action: 'timer', n: 1 });
  await r.step({ action: 'timer', n: 1 });
  assert.ok(r.canAct);
  await r.step({ action: 'timer', n: 1 });
  assert.ok(!r.canAct);
  assert.match(r.stopped, /same step was asked for again/);

  ({ r } = runner());
  const ac = new AbortController();
  ac.abort();
  const s = await r.step({ action: 'timer', n: 2 }, { signal: ac.signal });
  assert.match(s.result.message, /stopped by you/);
  assert.strictEqual(r.steps, 0);
});

test('steps: refused commands, calendar changes waiting for Confirm, and errors', async () => {
  const { r, done } = runner({ allows: (a) => (a.action === 'lock_screen' ? 'not allowed in the skill “Notes”' : '') });
  const refused = await r.step({ action: 'lock_screen' });
  assert.strictEqual(refused.result.ok, false);
  assert.match(refused.result.message, /not allowed in the skill/);
  assert.strictEqual(done.length, 0);
  const cal = await r.step({ action: 'calendar_add', n: 1 });
  assert.strictEqual(cal.result.pending, true);
  assert.strictEqual(cal.result.confirmId, 'x');
  assert.match(cal.note, /waiting for the user to press Confirm\. It is NOT done yet/);
  assert.strictEqual(r.failures, 1); // waiting is not a failure; the refusal was
  const boom = new StepRunner({ perform: async () => { throw new Error('crashed'); } });
  const b = await boom.step({ action: 'x' });
  assert.match(b.result.message, /crashed/);
  // A file list or calendar events come after the result line.
  const withList = new StepRunner({ perform: async () => ({ ok: true, message: '2 found', note: '[File search added by the app]\n1. /a\n2. /b' }) });
  assert.match((await withList.step({ action: 'find_file', query: 'a' })).note, /2 found\)\.\]\n\[File search added by the app\]/);
});

test('the model is told to run commands one at a time, and to check facts by searching when unsure', () => {
  const { systemPrompt } = require('../app/lib/prompt');
  const base = { hw: { identity: { name: 'Mac mini' }, osName: 'macOS', totalRamGB: 16 }, plan: { tier: { label: 'Full' }, model: { name: 'Gemma 4 12B' }, tierId: 'full' }, inputs: ['text'] };
  const acting = systemPrompt({ ...base, canAct: true, platform: 'darwin' });
  assert.match(acting, /carries out each one as soon as you write it/);
  assert.match(acting, /at most 6 per answer/);
  const searching = systemPrompt({ ...base, canSearch: true });
  assert.match(searching, /if you are not completely sure a fact is right and current, search before you state it/);
  assert.match(searching, /never fill the gap with a guess/);
  assert.match(searching, /at most 3 times per answer/);
  assert.match(systemPrompt(base), /When you are not sure a fact is right or current, say so plainly instead of guessing/);
});

const { sameThing } = require('../app/lib/steps');
test('steps: the same timer, reminder or copy written differently is done once, and nothing is reported as failed', async () => {
  const { r, done } = runner({ words: () => 'Set a timer for 3 minutes' });
  await r.step({ action: 'timer', minutes: 3 });
  const again = await r.step({ action: 'timer', seconds: '180', label: '3-minute timer' });
  assert.strictEqual(done.length, 1);
  assert.strictEqual(again.result.repeat, true);
  assert.match(again.note, /already in this answer/);
  assert.doesNotMatch(again.note, /FAILED/);
  assert.ok(r.didAlready({ action: 'timer', minutes: '3' }));
  assert.ok(!r.didAlready({ action: 'timer', minutes: 5 }));
  // One that failed was not done.
  await r.step({ action: 'copy', text: 'x', fail: 1 });
  assert.ok(!r.didAlready({ action: 'copy', text: 'X.' }));
});

test('steps: what the user did ask for twice is two things', () => {
  const t = (label, minutes) => ({ action: 'timer', label, minutes });
  assert.ok(!sameThing(t('Eggs', 5), t('tea', 5), 'two 5 minute timers, eggs and tea'));
  assert.ok(sameThing(t('Eggs', 5), t('Egg timer', 5), 'a 5 minute timer called eggs'));
  assert.ok(!sameThing(t('', 3), t('', 5), 'timers for 3 and 5 minutes'));
  const m = (at, text) => ({ action: 'remind', at, text });
  assert.ok(sameThing(m('18:00', 'Call Mom'), m('2027-01-01 18:00', 'Call your mom'), 'Remind me to call Mom at 6 pm'));
  assert.ok(!sameThing(m('18:00', 'Call Mom'), m('18:00', 'buy milk'), 'At 6 remind me to call Mom and to buy milk'));
  assert.ok(!sameThing(m('2027-01-01 09:00', 'x'), m('2027-01-02 09:00', 'x'), ''));
  assert.ok(!sameThing({ action: 'remind', when: 'back', text: 'x' }, m('00:00', 'x'), ''));
  assert.ok(!sameThing({ action: 'volume', level: 20 }, { action: 'volume', level: 30 }, ''));
});
