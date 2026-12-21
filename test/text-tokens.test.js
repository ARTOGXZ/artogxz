const test = require('node:test');
const assert = require('node:assert');
const { textTokens, estimateTokens } = require('../app/lib/prompt');

test('SVG and code are counted at more tokens per character than prose', () => {
  const prose = 'The quick brown fox jumps over the lazy dog, and then it rests in the warm sun. '.repeat(50);
  const svg = '<rect x="10" y="20" width="120" height="40" rx="8" fill="#f2f2f7"/>\n'.repeat(60);
  assert.strictEqual(textTokens(prose), Math.ceil(prose.length / 3.5));
  assert.strictEqual(textTokens(svg), Math.ceil(svg.length / 2.4));
  assert.strictEqual(estimateTokens({ type: 'text', text: svg }), textTokens(svg));
  assert.strictEqual(textTokens(''), 0);
});
