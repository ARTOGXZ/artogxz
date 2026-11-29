'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { systemPrompt, DEFAULT_PREFERENCES, MAX_PREFERENCES } = require('../app/lib/prompt');

const args = { hw: { osName: 'macOS', totalRamGB: 16 }, plan: { tier: { label: 'Full' }, tierId: 'full', model: { name: 'Gemma' } }, inputs: ['text'] };

test('the default preferences ask for straight, factual answers without guesswork', () => {
  assert.match(DEFAULT_PREFERENCES, /straight and factual/);
  assert.match(DEFAULT_PREFERENCES, /No fluff/);
  assert.match(DEFAULT_PREFERENCES, /No guesswork: never make up facts/);
});

test('preferences go into the system prompt, before memories, and are capped', () => {
  const p = systemPrompt({ ...args, preferences: 'Answer in bullet points.', memoryBlock: 'Memory: none' });
  assert.match(p, /The user's preferences for how you answer\. Follow them in every answer[^\n]*\nAnswer in bullet points\./);
  assert.ok(p.indexOf('Answer in bullet points.') < p.indexOf('Memory: none'));
  assert.doesNotMatch(systemPrompt({ ...args, preferences: '   ' }), /user's preferences/);
  const long = systemPrompt({ ...args, preferences: 'x'.repeat(5000) });
  assert.strictEqual((long.match(/x+/g) || []).sort((a, b) => b.length - a.length)[0].length, MAX_PREFERENCES);
});

test('the sources rule is in the default and is added once to preferences saved earlier', () => {
  const { withSourcesRule, SOURCES_RULE } = require('../app/lib/prompt');
  assert.ok(DEFAULT_PREFERENCES.includes(SOURCES_RULE));
  const oldDefault = DEFAULT_PREFERENCES.split('\n').filter((l) => l !== SOURCES_RULE).join('\n');
  assert.strictEqual(withSourcesRule(oldDefault), DEFAULT_PREFERENCES);
  assert.strictEqual(withSourcesRule(DEFAULT_PREFERENCES), DEFAULT_PREFERENCES);
  assert.strictEqual(withSourcesRule('Answer in Dutch.'), `Answer in Dutch.\n${SOURCES_RULE}`);
  assert.strictEqual(withSourcesRule(''), SOURCES_RULE);
});
