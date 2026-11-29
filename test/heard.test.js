'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { HeardFilter } = require('../app/lib/heard');
const DoTags = require('../app/renderer/dotags');
const { systemPrompt } = require('../app/lib/prompt');

// Feeds the answer in pieces, as the engine streams it; returns what was shown and heard.
function run(pieces) {
  const f = new HeardFilter();
  let shown = '';
  for (const p of pieces) shown += f.push(p);
  shown += f.end();
  return { shown, heard: f.heard };
}

test('heard: the tag is taken out, even when split across pieces', () => {
  const r = run(['<he', 'ard>What is the', ' weather in Bengaluru?</hea', 'rd>\n', 'It is 26 °C and clear.']);
  assert.strictEqual(r.heard, 'What is the weather in Bengaluru?');
  assert.strictEqual(r.shown, 'It is 26 °C and clear.');
});

test('heard: leading space and capitals are accepted', () => {
  const r = run(['  <HEARD> set a timer  for ten minutes </HEARD> Setting a 10-minute timer.']);
  assert.strictEqual(r.heard, 'set a timer for ten minutes');
  assert.strictEqual(r.shown, 'Setting a 10-minute timer.');
});

test('heard: an answer without the tag passes through unchanged', () => {
  assert.deepStrictEqual(run(['Sure', ', here it is.']), { shown: 'Sure, here it is.', heard: null });
  assert.deepStrictEqual(run(['<', 'ignore/>']), { shown: '<ignore/>', heard: null });
  assert.deepStrictEqual(run(['<h']), { shown: '<h', heard: null });
});

test('heard: a tag that never closes is shown as the answer', () => {
  assert.deepStrictEqual(run(['<heard>Hello there']), { shown: 'Hello there', heard: null });
  const long = 'word '.repeat(400);
  const r = run(['<heard>', long, 'more']);
  assert.strictEqual(r.heard, null);
  assert.ok(r.shown.startsWith('word word'));
  assert.ok(r.shown.endsWith('more'));
});

test('heard: an empty tag gives no transcript; the wake word reply still starts the answer', () => {
  assert.deepStrictEqual(run(['<heard></heard>Yes?']), { shown: 'Yes?', heard: null });
  assert.deepStrictEqual(run(['<heard>Aeva, what time is it</heard><ignore/>']), { shown: '<ignore/>', heard: 'Aeva, what time is it' });
});

test('action outcomes: a failed action is reported to the model in the next question', () => {
  const history = [
    { role: 'user', parts: [{ type: 'text', text: 'open it' }] },
    { role: 'assistant', parts: [{ type: 'text', text: 'Opening the email.' }], actions: [
      { action: 'open_file', label: 'Open ticket.eml', ok: false, message: 'only files in your home folder can be opened' },
      { action: 'timer', label: 'Timer 10 min', ok: true, message: '' },
      { action: 'calendar_add', label: 'Add Dentist', pending: true },
    ] },
    { role: 'user', parts: [{ type: 'text', text: '?' }] },
  ];
  const sent = DoTags.forModel(history);
  assert.deepStrictEqual(sent[0], { role: 'user', parts: history[0].parts });
  assert.deepStrictEqual(Object.keys(sent[1]), ['role', 'parts']);
  const note = sent[2].parts[0].text;
  assert.match(note, /Open ticket\.eml: FAILED \(only files in your home folder can be opened\)/);
  assert.match(note, /Timer 10 min: done/);
  assert.match(note, /Add Dentist: waiting for the user to confirm/);
  assert.match(note, /never say it worked/);
  assert.strictEqual(sent[2].parts[1].text, '?');
  // The stored chat is not changed, and the same chat gives the same request.
  assert.strictEqual(history[2].parts.length, 1);
  assert.deepStrictEqual(DoTags.forModel(history), sent);
});

test('action outcomes: no note without actions', () => {
  const history = [
    { role: 'user', parts: [{ type: 'text', text: 'hi' }] },
    { role: 'assistant', parts: [{ type: 'text', text: 'Hello.' }], actions: [] },
    { role: 'user', parts: [{ type: 'text', text: 'thanks' }] },
  ];
  assert.deepStrictEqual(DoTags.forModel(history).map((m) => m.parts.length), [1, 1, 1]);
  assert.strictEqual(DoTags.outcomeNote(undefined), '');
});

test('system prompt: the model is told it cannot read mail', () => {
  const p = systemPrompt({
    hw: { osName: 'macOS', totalRamGB: 16, identity: {} },
    plan: { tierId: 'standard', tier: { label: 'Standard' }, model: { name: 'Gemma 4 E4B' } },
    inputs: ['text', 'image', 'audio'],
  });
  assert.match(p, /cannot read the user's email/);
  assert.match(p, /Never say you found, read or opened an email/);
});
