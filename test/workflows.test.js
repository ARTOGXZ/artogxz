'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { limits, chunk, readLongDocument, notesText, MAX_DOC_CHARS } = require('../app/lib/workflows');

test('part sizes and how much can be read depend on the mode', () => {
  const full = limits({ contextTokens: 16384, maxAnswerTokens: 3000 });
  const std = limits({ contextTokens: 8192, maxAnswerTokens: 1200 });
  assert.ok(full.chunkChars > std.chunkChars);
  // Each part plus its prompt and notes fits the context window.
  for (const [l, ctx] of [[full, 16384], [std, 8192]]) assert.ok(l.chunkChars / 3.0 + 700 + 250 <= ctx, JSON.stringify(l));
  // All the notes, the question and the answer fit the final request.
  for (const [l, ctx, ans] of [[full, 16384, 3000], [std, 8192, 1200]]) assert.ok(l.maxParts * 265 + ans + 2000 <= ctx);
  assert.ok(full.maxChars <= MAX_DOC_CHARS && std.maxChars <= MAX_DOC_CHARS);
});

test('splits at paragraph or sentence ends and loses nothing', () => {
  const text = Array.from({ length: 200 }, (_, i) => `Paragraph ${i}. It has two sentences.`).join('\n\n');
  const parts = chunk(text, 1000);
  assert.strictEqual(parts.join(''), text);
  assert.ok(parts.every((p) => p.length <= 1000));
  assert.ok(parts.slice(0, -1).every((p) => /\n$|\. $|\.$/.test(p)), 'cut at a boundary');
  assert.deepStrictEqual(chunk('x'.repeat(2500), 1000).map((p) => p.length), [1000, 1000, 500]); // no boundary: hard cut
});

test('reads a long document part by part and keeps only useful notes', async () => {
  const plan = { tier: { contextTokens: 8192, maxAnswerTokens: 1200 } };
  const { chunkChars } = limits({ contextTokens: 8192, maxAnswerTokens: 1200 });
  const doc = { name: 'report.txt', text: `${'a'.repeat(chunkChars)}\n${'NOTHING '.repeat(chunkChars / 8)}\n${'c'.repeat(100)}` };
  const seen = [];
  const progress = [];
  const out = await readLongDocument({
    doc, question: 'What are the totals?', plan,
    progress: (i, n) => progress.push(`${i}/${n}`),
    chat: async (messages, maxTokens) => {
      seen.push({ system: messages[0].content, user: messages[1].content, maxTokens });
      return messages[1].content.includes('NOTHING') && !messages[1].content.includes('ccc') ? 'Nothing relevant.' : `- total from ${messages[1].content.slice(0, 60).match(/Part \d+/)[0]}`;
    },
  });
  assert.ok(seen.length >= 2);
  assert.deepStrictEqual(progress, seen.map((_, i) => `${i + 1}/${seen.length}`));
  assert.ok(seen.every((x) => x.user.startsWith("The user's request: What are the totals?") && x.maxTokens === 250));
  assert.ok(out.includes(`read in ${seen.length} parts`));
  assert.ok(!out.includes('Nothing relevant'));
  assert.match(out, /\[Part 1\]\n- total from Part 1/);
});

test('says how much of a very long document was read', () => {
  const t = notesText({ name: 'big.txt', chars: 500000, notes: ['- a', 'Nothing relevant.'], cut: 300000 });
  assert.ok(t.includes('500,000 characters, of which the first 300,000 were read'));
  assert.ok(t.includes('[Part 1]') && !t.includes('[Part 2]'));
  assert.ok(notesText({ name: 'x', chars: 10, notes: ['Nothing relevant'] }).includes('None of the parts had anything relevant'));
});
