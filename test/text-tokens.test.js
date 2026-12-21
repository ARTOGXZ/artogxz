const test = require('node:test');
const assert = require('node:assert');
const { textTokens, estimateTokens, messagesTokens, buildMessages, TOKEN_MARGIN } = require('../app/lib/prompt');

test('SVG and code are counted at more tokens per character than prose', () => {
  const prose = 'The quick brown fox jumps over the lazy dog, and then it rests in the warm sun. '.repeat(50);
  const tags = '<rect fill="none" stroke="red"/>\n'.repeat(60);
  assert.strictEqual(textTokens(prose), Math.ceil(prose.length / 3.6));
  assert.strictEqual(textTokens(tags), Math.ceil(tags.length / 2.6));
  assert.strictEqual(estimateTokens({ type: 'text', text: tags }), textTokens(tags));
  assert.strictEqual(textTokens(''), 0);
});

test('every digit and non-ASCII symbol counts as a token of its own (as Gemma reads them)', () => {
  assert.strictEqual(textTokens('0123456789'), 10);
  assert.strictEqual(textTokens('×÷φ√'), 4);
  // A drawing full of coordinates: 38 tokens for this line, measured with Gemma 4's tokenizer
  // (the estimate before digits counted on their own was 20).
  const line = 'x="120.5" y="340.25" fill="#1C1C1E" 0123456789\n';
  assert.ok(textTokens(line) >= 30 && textTokens(line) * TOKEN_MARGIN >= 35, `estimated ${textTokens(line)}`);
  // Long text is estimated from its start and end, scaled to its length.
  const long = '<circle cx="12" cy="34" r="5"/>\n'.repeat(2000);
  const short = '<circle cx="12" cy="34" r="5"/>\n'.repeat(100);
  assert.ok(Math.abs(textTokens(long) - 20 * textTokens(short)) <= 20);
});

test('built messages stay inside the room with the margin, and their size can be measured', () => {
  const history = [];
  for (let i = 0; i < 40; i++) history.push({ role: i % 2 ? 'assistant' : 'user', parts: [{ type: 'text', text: `Message ${i}: ` + 'some words here '.repeat(60) }] });
  const msgs = buildMessages({ system: 'You are Aeva.', history, contextTokens: 8192, maxAnswerTokens: 1500, liveNote: 'note' });
  assert.ok(messagesTokens(msgs) * TOKEN_MARGIN <= 8192 - 1500 + 200, `${messagesTokens(msgs)} tokens`);
  assert.ok(msgs.length < 41);
  assert.strictEqual(messagesTokens([{ role: 'user', content: [{ type: 'text', text: '12' }, { type: 'image_url', image_url: { url: 'x' } }] }]), 8 + 2 + 300);
});
