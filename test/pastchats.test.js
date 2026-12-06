'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Memory } = require('../app/lib/memory');

function fakeVault(files) {
  const map = new Map(Object.entries(files));
  return {
    files: map,
    unlocked: true,
    list: (prefix) => [...map.keys()].filter((k) => k.startsWith(prefix)).map((rel, i) => ({ rel, mtime: 1000 + i })),
    readText: async (rel) => (map.has(rel) ? map.get(rel) : null),
    writeText: async (rel, t) => { map.set(rel, t); },
  };
}
const chat = (title, pairs) => [`# ${title}`, '', '_Chat with Aeva, saved 1 December 2026._', '', ...pairs.flatMap(([q, a]) => [`**You:** ${q}`, '', `**Aeva:** ${a}`, ''])].join('\n');

const files = {
  'Chats/2026-12/2026-12-01 19-31 ARN Residency.md': chat('ARN Residency', [
    ['Find me ARN Residency in Bangalore', 'ARN Residency is a hotel in Frazer Town, Bangalore, on MM Road.'],
    ['Should I book it for the 14th?', 'Yes: the 14th to the 16th is free; we decided on the deluxe room at 3,200 rupees a night.'],
  ]),
  'Chats/2026-12/2026-12-03 09-10 Jobs.md': chat('Jobs', [['What jobs are there in 3D design?', 'Technical artist and 3D generalist roles are common in Bengaluru.']]),
};

test('earlier chats: split into question and answer', () => {
  const x = Memory.exchanges(files['Chats/2026-12/2026-12-01 19-31 ARN Residency.md']);
  assert.strictEqual(x.length, 2);
  assert.match(x[1].a, /deluxe room/);
});

test('earlier chats: a question about one brings back that exchange, with its date', async () => {
  const m = new Memory({ vault: fakeVault(files) });
  const b = await m.pastChatsBlock('What did we decide about the ARN Residency booking last time?', 'standard');
  assert.match(b, /From earlier chats saved in the vault/);
  assert.match(b, /### 2026-12-01 19:31 · ARN Residency/);
  assert.match(b, /deluxe room at 3,200 rupees/);
  assert.doesNotMatch(b, /technical artist/i);
});

test('earlier chats: nothing for an unrelated question, a locked vault, or no chats', async () => {
  assert.strictEqual(await new Memory({ vault: fakeVault(files) }).pastChatsBlock('Tell me a joke about cats', 'standard'), '');
  const locked = fakeVault(files);
  locked.unlocked = false;
  assert.strictEqual(await new Memory({ vault: locked }).pastChatsBlock('ARN Residency booking', 'standard'), '');
  assert.strictEqual(await new Memory({ vault: fakeVault({}) }).pastChatsBlock('ARN Residency booking', 'standard'), '');
});

test('earlier chats: with the embedding model, a match in meaning counts', async () => {
  const v = fakeVault(files);
  const m = new Memory({ vault: v });
  // A stand-in embedder: "hotel"/"booking"/"room" words make the same direction.
  const vec = (t) => [/(ARN|hotel|book|room|stay)/i.test(t) ? 1 : 0, /(job|role|3D)/i.test(t) ? 1 : 0, 0.1];
  m.setEmbedder({ ready: () => true, embed: async (ts) => ts.map(vec), queryPrefix: 'q: ', documentPrefix: 'd: ', model: 'stand-in', minSimilarity: 0.6 });
  const b = await m.pastChatsBlock('Where am I staying, which room?', 'standard');
  assert.match(b, /ARN Residency/);
  assert.ok(v.files.has('.app/note-vectors.json'), 'vectors kept in the vault');
  assert.match(v.files.get('.app/note-vectors.json'), /"chats":\{"Chats\/2026-12/);
});
