'use strict';
// What Aeva (the dumpling in the orb) shows, from what she is doing (app/renderer/mood.js).
const test = require('node:test');
const assert = require('node:assert');
const M = require('../app/renderer/mood');

test('mood: the tag being written says what she is doing', () => {
  const a = (text, more = {}) => M.activity({ text, ...more });
  assert.strictEqual(a('Let me look that up <search>weather Kochi'), 'search');
  assert.strictEqual(a('Here it is <work_doc name="plan.md" lang="markdown">## Plan'), 'write');
  assert.strictEqual(a('<work_doc name="app.js" lang="js">const x'), 'code');
  assert.strictEqual(a('<work_doc name="logo.svg" lang="svg"><svg'), 'draw');
  assert.strictEqual(a('<svg viewBox="0 0 10 10"><rect'), 'draw');
  assert.strictEqual(a('Sure:\n```svg\n<svg viewBox="0 0 10 10">'), 'draw');
  assert.strictEqual(a('<message_draft kind="email" to="sam@example.com">Hi Sam'), 'mail');
  assert.strictEqual(a('Done <do action="timer" minutes="10" label="Tea"/>'), 'remind', 'a quick self-closing tag still shows');
  assert.strictEqual(a('<do action="open_app" name="Safari"/>'), 'act');
  assert.strictEqual(a('<vault_file path="Notes/a.md">text'), 'files');
  assert.strictEqual(a('<remember section="Preferences">likes tea'), 'memory');
  assert.strictEqual(a('The button is <point x="400" y="300">here'), 'look');
  assert.strictEqual(a('<search>x</search>' + ' and then a long answer'.repeat(10)), null, 'a tag finished long ago no longer counts');
  assert.strictEqual(a('<search>a</search> then <message_draft kind="email">Hi'), 'mail', 'the latest tag wins');
  assert.strictEqual(a('Just talking about tea.'), null);
});

test('mood: without a tag, the status line, the web check or the skill decide', () => {
  assert.strictEqual(M.activity({ text: '', status: 'Looking at your screen…' }), 'look');
  assert.strictEqual(M.activity({ text: '', status: 'Reading "Report.pdf": part 1 of 3…' }), 'read');
  assert.strictEqual(M.activity({ text: '', status: 'Summarizing the earlier part of this chat…' }), 'read');
  assert.strictEqual(M.activity({ text: '', status: 'Letting the computer cool down for 20 s…' }), 'cool');
  assert.strictEqual(M.activity({ text: '', status: 'Loading Gemma 4 12B again (it was unloaded to free memory)…' }), 'wake');
  assert.strictEqual(M.activity({ text: '', status: 'Still looking into solar panels.' }), 'search');
  assert.strictEqual(M.activity({ text: '', checking: true }), 'search');
  assert.strictEqual(M.activity({ text: '', skill: { id: 'design' } }), 'draw');
  assert.strictEqual(M.activity({ text: '', skill: { id: 'script-writing' } }), 'write');
  assert.strictEqual(M.activity({ text: 'Once upon a time', skill: { id: 'script-writing' } }), null, 'once she is just talking, the skill alone does not decide');
});

test('mood: while idle she picks by the time of day, how long she waited and the heat', () => {
  assert.strictEqual(M.idle({ hour: 14, idleMin: 20 }), 'nap', 'a nap after 15 minutes alone');
  assert.strictEqual(M.idle({ hour: 8, rand: 0.1 }), 'coffee', 'coffee in the morning');
  assert.strictEqual(M.idle({ hour: 2, rand: 0.1 }), 'yawn', 'yawns late at night');
  assert.strictEqual(M.idle({ hour: 14, thermal: 'hot', rand: 0.1 }), 'fan', 'fans herself when the computer is hot');
  const afternoon = new Set(Array.from({ length: 100 }, (_, i) => M.idle({ hour: 15, idleMin: 1, rand: i / 100 })));
  assert.deepStrictEqual([...afternoon].sort(), ['hum', 'look', 'roll', 'side', 'stretch', 'wink'], 'some sass in the afternoon, never a yawn when just used');
  for (let i = 0; i < 100; i++) assert.ok(M.IDLE.includes(M.idle({ hour: i % 24, idleMin: i % 20, rand: i / 100 })));
});

test('mood: waking up while the AI model loads', () => {
  assert.deepStrictEqual(['starting', 'detecting', 'loading', 'cooling', 'ready', 'error'].map(M.waking), ['asleep', 'scan', 'coffee', 'fan', null, null]);
});
