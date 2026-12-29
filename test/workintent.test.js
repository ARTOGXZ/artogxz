'use strict';
const test = require('node:test');
const assert = require('node:assert');
const W = require('../app/lib/workintent');

test('work intent: plain questions are answered in the chat, without the Work instructions', () => {
  for (const q of [
    'Which room did we book in Oslo, and what is the booking code?',
    'Thanks. In one sentence, what is a good first chess opening?',
    'In an earlier chat I told you the booking code for the Oslo hotel. What was it?',
    'What is the name of our hotel in Oslo and the booking code? Short answer.',
    'Is 91 a prime number?', 'What is 17 times 6?', 'How does a heart pump blood?',
    'Is March a cold month in Oslo?', 'ok, how old is she?', 'Tell me why the sky is blue.', 'Hey Aeva, do you remember my dentist?',
  ]) assert.ok(W.chatOnly(q), q);
});

test('work intent: anything that may want something written keeps the instructions', () => {
  for (const q of [
    'Write a packing checklist for the Oslo trip.', 'Plan a three-day itinerary for Oslo.', 'Can you make it shorter?', 'What about a version for kids?',
    'How do I write a cover letter?', 'What should the script say next?', 'Could you give me a poem about rain?', 'Which documents do I have?', 'yes please',
    'What is wrong with my code?', 'Can I see a diagram of the heart?', 'What would a picture of that look like?', 'Is there a drawing of it?', 'What does the flag of Norway look like?', 'Do you know the town? Give me three days there.', 'ഓസ്ലോയിൽ തണുപ്പാണോ?', '', `What is this? ${'x '.repeat(200)}`,
  ]) assert.ok(!W.chatOnly(q), q);
  assert.ok(!W.chatOnly('Is it too long?', ['[Wrote "Speech.md" in the Work tab.] Here you go.']), 'just after a document');
  assert.ok(W.chatOnly('Is it too long?', ['The film is three hours.']));
});

test('work intent: a plain question is not one to draw for either', () => {
  assert.match(W.NOTE, /no document/);
  assert.match(W.NOTE, /no picture, SVG or diagram/);
});
