'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { convert } = require('../app/renderer/mathsymbols');

test('math notation for simple symbols becomes plain characters', () => {
  assert.strictEqual(convert('Use Image Texture $\\rightarrow$ Base Color'), 'Use Image Texture → Base Color');
  assert.strictEqual(convert('It is 25$^\\circ$C'), 'It is 25°C');
  assert.strictEqual(convert('$x^2 + y_1$, $\\text{CO}_2$'), 'x² + y₁, CO₂');
  assert.strictEqual(convert('A \\(\\times\\) B, $a \\le b$'), 'A × B, a ≤ b');
});

test('prices, real formulas and code are left as written', () => {
  assert.strictEqual(convert('It costs $5 and $10.'), 'It costs $5 and $10.');
  assert.strictEqual(convert('costs $20, about $\\approx$ 3 hours'), 'costs $20, about ≈ 3 hours');
  assert.strictEqual(convert('$\\frac{a}{b}$'), '$\\frac{a}{b}$');
  assert.strictEqual(convert('`$\\to$` and\n```\n$\\to$\n```'), '`$\\to$` and\n```\n$\\to$\n```');
  assert.strictEqual(convert(''), '');
});
