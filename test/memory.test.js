'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Vault } = require('../app/lib/vault');
const { Memory, safeName } = require('../app/lib/memory');
const MemTags = require('../app/renderer/memtags');

async function makeMemory() {
  const vault = new Vault({ dir: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-mem-')), 'AI Vault'), kdf: { N: 2 ** 10, r: 8, p: 1 } });
  await vault.create('correct horse battery');
  let t = new Date(2026, 10, 28, 14, 5);
  const mem = new Memory({ vault, now: () => t });
  return { mem, vault, setTime: (d) => { t = d; } };
}

test('remembers facts by section, skips duplicates, and forgets', async () => {
  const { mem, vault } = await makeMemory();
  const r = await mem.apply([
    { kind: 'remember', section: 'preferences', text: 'Likes minimal designs with lots of white space' },
    { kind: 'remember', section: 'Personal', text: 'Lives in Chennai' },
    { kind: 'remember', section: 'Preferences', text: 'likes minimal designs, with lots of white space.' },
    { kind: 'remember', section: 'Hobbies', text: 'Plays the guitar' },
  ]);
  assert.strictEqual(r[2].duplicate, true);
  const about = await vault.readText('About me.md');
  assert.ok(about.indexOf('## Personal') < about.indexOf('## Preferences'), 'standard sections in a fixed order');
  assert.match(about, /## Personal\n- Lives in Chennai \(saved 2026-11-28\)/);
  assert.match(about, /## Hobbies\n- Plays the guitar/);
  const f = await mem.apply([{ kind: 'forget', text: 'Lives in Chennai' }]);
  assert.strictEqual(f[0].removed, 1);
  assert.doesNotMatch(await vault.readText('About me.md'), /Chennai/);
  assert.strictEqual((await mem.apply([{ kind: 'forget', text: 'Has a cat' }]))[0].ok, false);
});

test('saves notes into topic folders, reusing folders and keeping old versions', async () => {
  const { mem, vault, setTime } = await makeMemory();
  await mem.apply([{ kind: 'save', folder: 'Recipes', title: 'Lemon pasta', text: '# Lemon pasta\n\n- 200 g spaghetti\n- 1 lemon' }]);
  const note = await vault.readText('Notes/Recipes/Lemon pasta.md');
  assert.match(note, /^# Lemon pasta\n\n_Saved by Aeva on 28 November 2026/);
  assert.strictEqual(note.match(/# Lemon pasta/g).length, 1, 'no repeated heading');
  setTime(new Date(2026, 10, 29, 9, 30));
  const r = await mem.apply([{ kind: 'save', folder: 'recipes', title: 'Lemon pasta', text: '- 250 g spaghetti' }]);
  assert.strictEqual(r[0].replaced, true);
  assert.strictEqual(r[0].rel, 'Notes/Recipes/Lemon pasta.md');
  assert.match(await vault.readText('Notes/Recipes/Lemon pasta.md'), /250 g/);
  assert.match(await vault.readText('.versions/Recipes/Lemon pasta 2026-11-29 09-30.md'), /200 g/);
});

test('cleans names and limits how much one answer can write', async () => {
  const { mem } = await makeMemory();
  const r = await mem.apply([
    { kind: 'save', folder: '../../etc', title: '../passwd', text: 'x' },
    { kind: 'save', folder: '/tmp', title: 'C:\\Windows\\evil', text: 'x' },
    { kind: 'save', folder: '.hidden', title: 'con', text: 'x' },
  ]);
  assert.deepStrictEqual(r.map((x) => x.rel), ['Notes/Etc/passwd.md', 'Notes/Tmp/C Windows evil.md', 'Notes/Hidden/_con.md']);
  const many = await mem.apply(Array.from({ length: 7 }, (_, i) => ({ kind: 'save', folder: 'Notes', title: `n${i}`, text: 'x' })));
  assert.strictEqual(many.filter((x) => x.ok).length, 5);
  assert.strictEqual(many[6].error, 'too many in one answer');
  assert.strictEqual(safeName('  a:b*c?  ', 60), 'a b c');
});

test('gives the model its memories, the note list, and notes related to the question', async () => {
  const { mem } = await makeMemory();
  await mem.apply([
    { kind: 'remember', section: 'Personal', text: 'Name is Arto' },
    { kind: 'save', folder: 'Recipes', title: 'Lemon pasta', text: 'Boil spaghetti. Zest one lemon.' },
    { kind: 'save', folder: 'Figma', title: 'Brand colours', text: 'Primary #5560E8, accent #4FD1C5.' },
  ]);
  const block = await mem.promptBlock('full');
  assert.match(block, /- \[Personal\] Name is Arto\n/);
  assert.doesNotMatch(block, /saved 2026/);
  assert.match(block, /- Recipes › Lemon pasta/);
  assert.match(block, /Existing note folders: Figma, Recipes/);
  const rel = await mem.relevantBlock('What were my brand colours for the Figma file?', 'full');
  assert.match(rel, /### Figma › Brand colours\nPrimary #5560E8/);
  assert.doesNotMatch(rel, /Lemon/);
  assert.strictEqual(await mem.relevantBlock('hello there', 'full'), '');
});

test('while the vault is locked the AI cannot read or write memories', async () => {
  const { mem, vault } = await makeMemory();
  await mem.apply([{ kind: 'remember', section: 'Personal', text: 'Name is Arto' }]);
  vault.lock();
  const block = await mem.promptBlock('full');
  assert.match(block, /vault .* is locked/);
  assert.doesNotMatch(block, /Arto/);
  assert.strictEqual(await mem.relevantBlock('Arto', 'full'), '');
  assert.deepStrictEqual(await mem.apply([{ kind: 'remember', section: 'Personal', text: 'x' }]), [{ kind: 'remember', ok: false, error: 'locked' }]);
});

test('keeps a readable copy of a finished chat inside the vault', async () => {
  const { mem, vault } = await makeMemory();
  const history = [
    { role: 'user', parts: [], display: { text: 'Remember that my name is Arto and I like minimal designs', thumbs: ['data:x'], chips: [] } },
    { role: 'assistant', parts: [], display: { text: 'Click <point x="1" y="2">Auto layout</point>' } },
  ];
  const rel = await mem.archiveChat(history, (t) => t.replace(/<point[^>]*>(.*?)<\/point>/g, '📍 $1'));
  assert.strictEqual(rel, 'Chats/2026-11/2026-11-28 14-05 Remember that my name is Arto and I like minimal….md');
  const md = await vault.readText(rel);
  assert.match(md, /\*\*You:\*\* Remember that .* _\(attached: 1 image\)_/);
  assert.match(md, /\*\*Aeva:\*\* Click 📍 Auto layout/);
  assert.strictEqual(await mem.archiveChat([{ role: 'user', display: { text: 'hi' } }]), null);
  const o = await mem.overview();
  assert.strictEqual(o.chats.length, 1);
});

test('memory tags: parsed for the app and shown readably in the chat', () => {
  const answer = 'Nice to meet you, Arto! <remember section="Personal">Name is Arto</remember>\n'
    + 'Here it is:\n<save folder="Recipes" title="Lemon pasta">- spaghetti\n- lemon</save>\nAnd <forget>Lives in Delhi</forget>';
  assert.deepStrictEqual(MemTags.parse(answer), [
    { kind: 'remember', section: 'Personal', text: 'Name is Arto' },
    { kind: 'save', folder: 'Recipes', title: 'Lemon pasta', text: '- spaghetti\n- lemon' },
    { kind: 'forget', text: 'Lives in Delhi' },
  ]);
  const shown = MemTags.display(answer).text;
  assert.match(shown, /\[🧠 Remembered: Name is Arto\]\(#mem-0\)/);
  assert.match(shown, /\[💾 Saved to Recipes › Lemon pasta\]\(#mem-1\)\n\n- spaghetti\n- lemon/);
  assert.match(shown, /\[🗑️ Forgot: Lives in Delhi\]\(#mem-2\)/);
  assert.doesNotMatch(shown, /</);
});

test('memory tags while streaming: no half tags on screen', () => {
  assert.strictEqual(MemTags.display('Sure! <remem').text, 'Sure! ');
  assert.strictEqual(MemTags.display('Sure! <remember section="Personal">Name is').text, 'Sure! 🧠 …');
  assert.strictEqual(MemTags.display('Saved:\n<save folder="Ideas" title="App">- one\n- tw').text, 'Saved:\n\n\n💾 Saving to Ideas › App…\n\n- one\n- tw');
});

// A stand-in embedding model: words become fixed vectors; a few words share one (synonyms).
function fakeEmbedder() {
  const SAME = { citrus: 'lemon', spaghetti: 'pasta', italy: 'rome', flight: 'rome' };
  const dims = 64;
  const calls = [];
  const vec = (text) => {
    const v = new Array(dims).fill(0);
    for (let w of String(text).toLowerCase().replace(/^search_(query|document): /, '').match(/[a-z]+/g) || []) {
      w = SAME[w] || w;
      let h = 0;
      for (const c of w) h = (h * 31 + c.charCodeAt(0)) % dims;
      v[h] += 1;
    }
    return v;
  };
  return {
    calls,
    model: 'fake',
    ready: () => true,
    embed: async (texts) => { calls.push(texts.length); return texts.map(vec); },
    queryPrefix: 'search_query: ',
    documentPrefix: 'search_document: ',
    minSimilarity: 0.4, // this stand-in scores lower than the real model
  };
}

test('finds notes by meaning when they share no words with the question', async () => {
  const { mem, vault } = await makeMemory();
  await mem.apply([
    { kind: 'save', folder: 'Recipes', title: 'Lemon pasta', text: 'Lemon pasta with parmesan and butter.' },
    { kind: 'save', folder: 'Travel', title: 'Rome trip', text: 'Rome: hotel near Piazza Navona, booking XK29.' },
    { kind: 'save', folder: 'Car', title: 'Service', text: 'Oil change at 45,000 km.' },
  ]);
  const words = await mem.relevantBlock('how do I make citrus spaghetti', 'full');
  assert.strictEqual(words, ''); // shared words only: nothing
  const e = fakeEmbedder();
  mem.setEmbedder(e);
  const block = await mem.relevantBlock('how do I make citrus spaghetti', 'full');
  assert.match(block, /### Recipes › Lemon pasta/);
  assert.ok(!block.includes('Car › Service'));
  // The vectors are kept in the vault, encrypted, and only changed notes are embedded again.
  assert.ok(await vault.readText('.app/note-vectors.json'));
  const before = e.calls.length;
  await mem.indexNotes();
  assert.strictEqual(e.calls.length, before);
  // Locking wipes them from memory.
  assert.ok(mem.vectors);
  vault.lock();
  assert.strictEqual(mem.vectors, null);
});

test('without the embedding model, or when it fails, notes are still found by words', async () => {
  const { mem } = await makeMemory();
  await mem.apply([{ kind: 'save', folder: 'Recipes', title: 'Lemon pasta', text: 'Lemon pasta with parmesan.' }]);
  mem.setEmbedder({ ...fakeEmbedder(), embed: async () => { throw new Error('engine stopped'); } });
  assert.match(await mem.relevantBlock('lemon pasta recipe', 'full'), /Lemon pasta/);
  mem.setEmbedder({ ...fakeEmbedder(), ready: () => false });
  assert.match(await mem.relevantBlock('lemon pasta recipe', 'full'), /Lemon pasta/);
});
