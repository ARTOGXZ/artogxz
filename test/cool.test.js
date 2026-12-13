'use strict';
// Keep it cool (Settings → This device): engine settings, model choice and the summary's breaks.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { serverArgs, COOL } = require('../app/lib/engine');
const { loadCatalog, plan } = require('../app/lib/catalog');
const { MorningBrief } = require('../app/lib/brief');

const catalog = loadCatalog(path.join(__dirname, '..', 'app'));
const byId = (id) => catalog.models.find((m) => m.id === id);
const macMini = { accel: 'metal', budgetGB: 14.4, vramGB: 0, ramBudgetGB: 8.8, cpuThreads: 10 };

test('cool: fewer threads and smaller batches, only for the chat engine', () => {
  const base = { modelPath: 'm.gguf', contextTokens: 8192, port: 1 };
  const normal = serverArgs(base);
  assert.ok(!normal.includes('-t') && !normal.includes('-ub'));
  const cool = serverArgs({ ...base, cool: true, threads: 3 });
  const at = (f) => cool[cool.indexOf(f) + 1];
  assert.deepStrictEqual([at('-t'), at('-tb'), at('-b'), at('-ub')], ['3', '3', String(COOL.batch), String(COOL.ubatch)]);
  const embed = serverArgs({ ...base, embedding: true, cool: true, threads: 3 });
  assert.ok(!embed.includes('-t'));
  assert.strictEqual(embed[embed.indexOf('-ub') + 1], '8192'); // the embedding server keeps its whole-text batch
});

test('cool: the automatic choice skips the 12B; a model chosen in Settings is still used', () => {
  const installed = ['gemma4-12b', 'gemma4-e4b', 'gemma4-e2b', 'gemma4-12b-uncensored'].map(byId);
  assert.strictEqual(plan(catalog, installed, macMini).model.id, 'gemma4-12b');
  assert.strictEqual(plan(catalog, installed, macMini, null, { cool: true }).model.id, 'gemma4-e4b');
  assert.strictEqual(plan(catalog, installed, macMini, 'gemma4-12b', { cool: true }).model.id, 'gemma4-12b');
  assert.strictEqual(plan(catalog, installed, macMini, 'gemma4-12b-uncensored', { cool: true }).model.id, 'gemma4-12b-uncensored');
  // Only Full-mode models on the drive: they are still used.
  assert.strictEqual(plan(catalog, [byId('gemma4-12b')], macMini, null, { cool: true }).model.id, 'gemma4-12b');
});

test('cool: the morning summary pauses between model requests, not before the first', async () => {
  const pauses = [];
  const b = new MorningBrief({ accounts: { get: () => null }, store: { get: () => null, set() {} }, chat: async () => '{"items":[]}', batch: 2, pauseMs: () => 10000, sleep: async (ms) => { pauses.push(ms); } });
  const mail = (n) => ({ from: { address: `a${n}@x.y`, name: '' }, subject: `s${n}`, text: 't' });
  await b.ask('important', [1, 2, 3, 4, 5].map(mail));
  assert.deepStrictEqual(pauses, [10000, 10000]); // 3 requests, 2 breaks
  const quick = new MorningBrief({ accounts: { get: () => null }, store: { get: () => null, set() {} }, chat: async () => '{"items":[]}', batch: 2, sleep: async (ms) => { pauses.push(ms); } });
  await quick.ask('important', [1, 2, 3].map(mail));
  assert.strictEqual(pauses.length, 2); // off: no breaks
});

test('faster answers: the helper model and the type llama.cpp b12822 needs for it', () => {
  const { serverArgs: args } = require('../app/lib/engine');
  const base = { modelPath: '/m/12b.gguf', mmprojPath: '/m/mm.gguf', contextTokens: 8192, port: 9000 };
  assert.ok(!args(base).includes('--spec-draft-model'));
  const a = args({ ...base, draftPath: '/m/e2b.gguf' });
  assert.deepStrictEqual(a.slice(a.indexOf('--spec-draft-model'), a.indexOf('--spec-draft-model') + 4), ['--spec-draft-model', '/m/e2b.gguf', '--spec-type', 'draft-simple']);
  assert.ok(!a.includes('--draft-max'), 'removed in b12822');
  assert.ok(!args({ ...base, draftPath: '/m/e2b.gguf', embedding: true }).includes('--spec-draft-model'));
});

test('compact conversation memory: 8-bit cache with flash attention, not for the note-search model', () => {
  const { serverArgs: args, COMPACT, COMPACT_REFUSED } = require('../app/lib/engine');
  const base = { modelPath: 'm.gguf', contextTokens: 8192, port: 1 };
  const a = args({ ...base, compact: true });
  assert.ok(a.join(' ').includes('-fa on --cache-type-k q8_0 --cache-type-v q8_0'));
  assert.ok(!args(base).includes('--cache-type-k'));
  assert.ok(!args({ ...base, compact: true, embedding: true }).includes('--cache-type-k'));
  assert.deepStrictEqual(COMPACT.slice(0, 2), ['-fa', 'on']);
  assert.match('error while handling argument "--cache-type-v": unsupported cache type', COMPACT_REFUSED);
  assert.doesNotMatch('failed to allocate buffer: out of memory', COMPACT_REFUSED);
});

test('reuse words from the chat: ngram-mod lookup, with or without a helper model, not for the note-search model', () => {
  const { serverArgs: args, LOOKUP_REFUSED } = require('../app/lib/engine');
  const base = { modelPath: '/m/12b.gguf', mmprojPath: '/m/mm.gguf', contextTokens: 8192, port: 9000 };
  const typeOf = (a) => a[a.indexOf('--spec-type') + 1];
  assert.ok(!args(base).includes('--spec-type'));
  assert.strictEqual(typeOf(args({ ...base, lookup: true })), 'ngram-mod');
  assert.ok(!args({ ...base, lookup: true }).includes('--spec-draft-model'), 'no extra model');
  const both = args({ ...base, lookup: true, draftPath: '/m/e2b.gguf' });
  assert.strictEqual(typeOf(both), 'draft-simple,ngram-mod');
  assert.strictEqual(both.filter((x) => x === '--spec-type').length, 1);
  assert.ok(!args({ ...base, lookup: true, embedding: true }).includes('--spec-type'));
  assert.match('error while handling argument "--spec-type": unknown speculative decoding type: ngram-mod', LOOKUP_REFUSED);
  assert.doesNotMatch('failed to allocate buffer: out of memory', LOOKUP_REFUSED);
});
