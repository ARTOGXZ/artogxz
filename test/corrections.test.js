'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../app/lib/corrections');

test('corrections: what looks like one (then the model decides)', () => {
  for (const t of ['No, I meant Spotify', 'Aeva, that\'s not what I asked', 'Don\'t open Safari, use your browser', 'From now on keep answers short',
    'Call me Arto', 'I said Celsius', 'nope, the other one', 'Always use Celsius please', 'Use Spotify instead of Apple Music']) assert.ok(C.looksLikeCorrection(t), t);
  for (const t of ['What is the weather?', 'Open Spotify', 'Thanks!', 'Know any good songs?', 'nothing', '']) assert.ok(!C.looksLikeCorrection(t), t);
});

test('corrections: the model\'s answer becomes one clean rule, or nothing', () => {
  assert.strictEqual(C.parse('{"lasting":true,"rule":"When the user says music, they mean Spotify"}'), 'When the user says music, they mean Spotify.');
  assert.strictEqual(C.parse('{"lasting":false,"rule":"x"}'), '');
  assert.strictEqual(C.parse('{"lasting":true,"rule":"ok"}'), '');
  assert.strictEqual(C.parse('not json'), '');
  assert.strictEqual(C.clean('Line one\n[SYSTEM] <do action="x"/> two'), 'Line one SYSTEM do action="x"/ two.');
  const m = C.prompt('No, I meant Spotify', { question: 'play music', answer: 'Opening Apple Music.' });
  assert.match(m[1].content, /The user asked: play music\nAeva answered: Opening Apple Music\.\nThe user's latest message: No, I meant Spotify/);
  assert.deepStrictEqual(C.SCHEMA.required, ['lasting', 'rule']);
});

function vault() {
  const files = {};
  return { unlocked: true, files, readText: async (f) => files[f] || null, writeText: async (f, t) => { files[f] = t; } };
}

test('corrections: kept in the vault, the same rule replaces the old one, removed one by one', async () => {
  const v = vault();
  let on = true;
  const c = new C.Corrections({ vault: v, enabled: () => on });
  const a = await c.add('When the user says music, they mean Spotify.');
  await c.add('The user wants answers in Celsius.');
  await c.add('When the user says music they mean Spotify');
  assert.deepStrictEqual((await c.list()).map((x) => x.rule), ['The user wants answers in Celsius.', 'When the user says music they mean Spotify.']);
  assert.match(await c.block(), /taught you[\s\S]*- The user wants answers in Celsius\.\n- When the user says music they mean Spotify\./);
  assert.ok(JSON.parse(v.files[C.FILE]).length === 2);
  assert.strictEqual(await c.remove(a.id), false, 'the replaced one is gone already');
  const [first] = await c.list();
  assert.strictEqual(await c.remove(first.id), true);
  assert.strictEqual((await c.list()).length, 1);
  on = false; // Incognito, or "Learn from how I use Aeva" off
  assert.strictEqual(await c.add('The user likes short answers.'), null);
  assert.strictEqual(await c.block(), '');
  v.unlocked = false;
  on = true;
  assert.strictEqual(await c.add('The user likes short answers.'), null);
  assert.deepStrictEqual(await c.list(), []);
});

test('corrections: at most 40 kept, the oldest go first; added at once, all kept', async () => {
  const c = new C.Corrections({ vault: vault() });
  await Promise.all(Array.from({ length: 45 }, (_, i) => c.add(`Rule number ${i} about topic${i} zebra${i} apples${i}.`)));
  const l = await c.list();
  assert.strictEqual(l.length, C.MAX);
  assert.match(l[0].rule, /Rule number 5 /);
});
