'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { cleanForSpeech, takeSentences, readableByKokoro, femaleVoices } = require('../app/renderer/speech');

test('cleans Markdown, code, links and emoji for speaking', () => {
  const md = '## Steps\n1. Open **Figma** and pick `Frame`.\n- Click [📍 Auto layout](#point-0)\n\n```js\nconst x = 1;\n```\nSee https://figma.com for more. 🎨\n| A | B |\n|---|---|\n| 1 | 2 |';
  assert.strictEqual(cleanForSpeech(md), 'Steps\n1. Open Figma and pick Frame.\nClick Auto layout\n(The code is on screen.)\nSee a link for more.\nA, B\n1, 2');
});

test('takes complete sentences from a stream and keeps the rest', () => {
  let r = takeSentences('Hello there, Arto. Today looks sunny with a high of 31 degrees. Tomor');
  assert.deepStrictEqual(r.sentences, ['Hello there, Arto.', 'Today looks sunny with a high of 31 degrees.']);
  assert.strictEqual('Hello there, Arto. Today looks sunny with a high of 31 degrees. Tomor'.slice(r.consumed).trim(), 'Tomor');
  r = takeSentences('It costs 3.50 dollars. Done', true);
  assert.deepStrictEqual(r.sentences, ['It costs 3.50 dollars.', 'Done']);
  r = takeSentences('1.\nOpen the layers panel on the left.\nThen select it.\n');
  assert.deepStrictEqual(r.sentences, ['1. Open the layers panel on the left.', 'Then select it.']);
});

test('chooses the voice by script, and lists the female voices in quality order', () => {
  assert.ok(readableByKokoro('Bonjour, ça va très bien!'));
  assert.ok(!readableByKokoro('வணக்கம், எப்படி இருக்கிறீர்கள்?'));
  assert.ok(!readableByKokoro('今日はいい天気ですね'));
  assert.deepStrictEqual(femaleVoices(['am_adam', 'bf_emma', 'af_bella', 'af_heart']).map((v) => v.label), ['Heart (American)', 'Bella (American)', 'Emma (British)']);
});

test('streaming an answer character by character speaks exactly the same words as reading it whole', () => {
  const { SentenceStream } = require('../app/renderer/speech');
  const MemTags = require('../app/renderer/memtags');
  const Points = require('../app/renderer/points');
  const prepare = (t) => Points.extract(MemTags.display(t, { linkable: false }).text, { linkable: false }).text;
  const answer = 'You said: **Tell me about the weather. Keep it short.** Thanks! See [the docs](https://example.com/a_b) for _more_.\n'
    + '1. Open **Figma**.\n2. Click <point x="905" y="180">Auto layout</point> on the right.\n'
    + '| Day | Temp |\n|---|---|\n| Mon | 31°C |\n```js\nconst x = 1;\n```\nGot it! <remember section="Personal">Name is Arto</remember> All done 🎉.';
  const whole = new SentenceStream(prepare).push(answer, true);
  const s = new SentenceStream(prepare);
  const streamed = [];
  for (let i = 1; i <= answer.length; i++) streamed.push(...s.push(answer.slice(0, i)));
  streamed.push(...s.push(answer, true));
  assert.strictEqual(streamed.join(' '), whole.join(' '));
  assert.match(whole.join(' '), /Keep it short\./);
  assert.match(whole.join(' '), /Click Auto layout on the right\./);
  assert.match(whole.join(' '), /Remembered: Name is Arto/);
});

test('the voice does not read out what was remembered or forgotten', () => {
  const { SentenceStream } = require('../app/renderer/speech');
  const MemTags = require('../app/renderer/memtags');
  const prepare = (t) => MemTags.display(t, { linkable: false, speech: true }).text;
  const answer = 'Got it, Arto! <remember section="Personal">Name is Arto</remember> '
    + '<forget>Lives in Paris</forget> I will keep that in mind. '
    + 'Saved your colours.\n<save folder="Figma" title="Brand colours">| Role | Colour |\n|---|---|\n| Primary | #5560E8 |</save>';
  // Streamed in small pieces, as the model writes it.
  const s = new SentenceStream(prepare);
  const spoken = [];
  for (let i = 1; i <= answer.length; i += 7) spoken.push(...s.push(answer.slice(0, i)));
  spoken.push(...s.push(answer, true));
  const all = spoken.join(' ');
  assert.ok(!/Name is Arto|Remembered|Paris|Forgot|#5560E8|Primary/.test(all), all);
  assert.ok(all.includes('Got it, Arto!'), all);
  assert.ok(all.includes('I will keep that in mind.'), all);
  assert.ok(all.includes('A note for Figma, Brand colours is below.'), all); // not "Saved": it waits for Keep
  // The chat itself still shows them.
  assert.ok(MemTags.display(answer).text.includes('Remembered: Name is Arto'));
});

test('recordings with no words in them are not sent as questions', () => {
  const { isNoiseTranscript } = require('../app/renderer/speech');
  for (const t of ['', '  ', 'you', ' You.', 'Hmm.', 'Uh', '[BLANK_AUDIO]', '(music)', '♪♪', '...', 'the the the the', 'Thanks for watching!', 'So.'])
    assert.strictEqual(isNoiseTranscript(t), true, JSON.stringify(t));
  for (const t of ['What time is it?', 'You know what, open Safari', 'Thank you.', 'Yes', 'Open Safari', 'no no no no wait'])
    assert.strictEqual(isNoiseTranscript(t), false, JSON.stringify(t));
});

test('"stop", "never mind" end it; "thanks, that\'s all" only after an answer', () => {
  const { stopPhrase } = require('../app/renderer/speech');
  for (const t of ['Stop.', 'stop listening', 'Never mind.', 'Cancel!', 'Aeva, stop.', 'Forget it'])
    assert.strictEqual(stopPhrase(t, false), true, t);
  for (const t of ['Thank you.', 'Okay, thanks Aeva.', "That's all.", 'Bye!', 'No thanks', "Great, that's it"]) {
    assert.strictEqual(stopPhrase(t, true), true, t);
    assert.strictEqual(stopPhrase(t, false), false, `${t} (a fresh question is answered)`);
  }
  for (const t of ['Stop the music', 'Cancel my 3 pm meeting', 'Thanks, and what about tomorrow?', 'Open Safari'])
    assert.strictEqual(stopPhrase(t, true), false, t);
});
