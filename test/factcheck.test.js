'use strict';
const test = require('node:test');
const assert = require('node:assert');
const FC = require('../app/lib/factcheck');
const VC = require('../app/renderer/voiceconfirm');

test('check first: not asked for small talk, commands or attached files', () => {
  for (const q of ['hi', 'Thanks Aeva!', 'ok', 'good morning', 'yes']) assert.strictEqual(FC.worthAsking(q), false, q);
  assert.strictEqual(FC.worthAsking('open Safari', { isCommand: true }), false);
  assert.strictEqual(FC.worthAsking('what is in this picture?', { outside: true }), false);
  assert.strictEqual(FC.worthAsking('Who is the CEO of OpenAI?'), true);
  assert.strictEqual(FC.worthAsking('How much does an iPhone 17 cost?'), true);
});

test('check first: the prompt carries the date, the recent turns and the privacy rule', () => {
  const m = FC.decidePrompt('and how much does it cost?', [{ role: 'user', text: 'tell me about the Akira jacket' }, { role: 'assistant', text: 'It is a leather jacket.' }], '2026-12-06');
  assert.match(m[0].content, /Today is 2026-12-06/);
  assert.match(m[0].content, /When in doubt, true/);
  assert.match(m[0].content, /Never put the user's own name/);
  assert.match(m[1].content, /User: tell me about the Akira jacket\nAssistant: It is a leather jacket\./);
  assert.match(m[1].content, /The user now asks: and how much does it cost\?/);
});

test('check first: the decision is read strictly', () => {
  assert.strictEqual(FC.parseDecision('{"search":true,"query":"OpenAI CEO 2026"}'), 'OpenAI CEO 2026');
  assert.strictEqual(FC.parseDecision('{"search":false,"query":""}'), '');
  assert.strictEqual(FC.parseDecision('{"search":"yes","query":"x y"}'), '');
  assert.strictEqual(FC.parseDecision('not json'), '');
  assert.strictEqual(FC.parseDecision('{"search":true,"query":"<b>x</b> y"}'), 'b x /b y'); // no tags into the answer
});

test('voice confirm: yes and no in the ways people say them; anything else is a question', () => {
  for (const t of ['Yes.', 'yeah', 'Aeva, yes please', 'Okay, go ahead.', 'Do it', 'sure']) assert.strictEqual(VC.answer(t), 'yes', t);
  for (const t of ['No.', 'nope', 'Cancel', 'no thanks', 'never mind']) assert.strictEqual(VC.answer(t), 'no', t);
  for (const t of ['yes and also set a timer', 'what is the weather', 'open Safari', '']) assert.strictEqual(VC.answer(t), '', t);
});

test('voice confirm: what she asks, and which actions a spoken yes may confirm', () => {
  assert.strictEqual(VC.spoken('Open https://store.crunchyroll.com/products/akira-jacket.html in the browser'), 'Open store.crunchyroll.com in the browser? Say yes or no.');
  assert.strictEqual(VC.spoken('Open the app “Safari”'), 'Open the app Safari? Say yes or no.');
  for (const a of ['open_app', 'browser_open', 'calendar_add']) assert.ok(VC.BY_VOICE.includes(a), a);
  for (const a of ['browser_click', 'browser_type', 'calendar_delete']) assert.ok(!VC.BY_VOICE.includes(a), a);
});

test('voice: speech far quieter than the user\'s own question counts as far away', () => {
  const tone = (amp, secs = 1) => Float32Array.from({ length: 16000 * secs }, (_, i) => Math.sin(i / 8) * amp);
  const near = VC.speechLevel(tone(0.3));
  const far = VC.speechLevel(tone(0.05));
  assert.ok(Math.abs(near - 0.3 / Math.SQRT2) < 0.01, `near ${near}`);
  assert.strictEqual(VC.dbBelow(far, near), 16);
  assert.ok(VC.tooFar(far, near), 'another room / TV: 16 dB down');
  assert.ok(!VC.tooFar(VC.speechLevel(tone(0.18)), near), 'the user a little further away: 4 dB down is fine');
  assert.ok(!VC.tooFar(far, 0), 'no reference yet: not judged');
  assert.strictEqual(VC.speechLevel(new Float32Array(0)), 0);
});
