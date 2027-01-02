'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { kindOf, pointsAtScreen, parse, hundredths } = require('../app/lib/screenanswer');

test('which questions get a step of their own', () => {
  for (const q of ['Reply to this message', 'Can you reply to her?', 'Please respond to this email', 'Write a reply to this mail saying I am busy', 'What should I reply?', 'Answer this message']) assert.strictEqual(kindOf(q), 'reply', q);
  for (const q of ['Is this total right?', 'is the total on my screen correct', 'Does this add up?', 'Check this invoice', 'Is the invoice total wrong?']) assert.strictEqual(kindOf(q), 'total', q);
  for (const q of ["What's on my screen?", 'Why did she not reply?', 'Answer the question', 'What is the total population of India?', 'Is this right?', 'How do I reply to all in Mail?', 'Write a letter']) assert.strictEqual(kindOf(q), '', q);
  assert.ok(pointsAtScreen('Reply to this message'));
  assert.ok(!pointsAtScreen('Reply to this message: "See you at 5"'), 'the message is given');
  assert.ok(!pointsAtScreen('What should I reply?'));
});

test('amounts as they are written', () => {
  for (const [t, n] of [['12,400', 1240000], ['1,24,000.50', 12400050], ['1.250,00', 125000], ['₹ 1,200', 120000], ['-3.50', -350], ['(300)', -30000], ['$0.99', 99], ['7', 700], ['1.250', 125000]]) assert.strictEqual(hundredths(t), n, t);
  for (const t of ['', 'free', '--']) assert.strictEqual(hundredths(t), null, t);
});

const total = (amounts, t) => parse('total', JSON.stringify({ items: amounts.map((a, i) => ({ label: `L${i}`, amount: a })), total: t }));
test('the app adds the amounts up and gives one verdict', () => {
  assert.match(total(['12,400', '1,850', '3,275'], '17,925'), /^No\. The amounts add up to 17,525, but the total shown is 17,925: 400 too much\./);
  assert.match(total(['12,400', '1,850', '3,275'], '17,525'), /^Yes, the total is right/);
  assert.match(total(['0.10', '0.20'], '0.30'), /^Yes, .* 0\.30\./);
  assert.match(total(['1,00,000', '20,000'], '1,19,000'), /1,20,000, but the total shown is 1,19,000: 1,000 too little/);
  assert.match(total(['100', '-10'], '90'), /^Yes/);
});

test('nothing said from half a reading', () => {
  for (const [a, t] of [[['5'], '5'], [['5', '?'], '9'], [['5', '4'], '']]) assert.strictEqual(total(a, t), '');
  assert.strictEqual(parse('reply', '{"sender":"","message":"","wants":"","reply":"Hi"}'), '', 'no message in the picture');
  for (const k of ['reply', 'total']) for (const x of ['', 'x', 'null', '[]']) assert.strictEqual(parse(k, x), '');
  assert.strictEqual(parse('reply', '{"sender":"Anu","message":"m","wants":"w","reply":"Yes."}'), "Here's a reply to Anu:\n\nYes.");
});
