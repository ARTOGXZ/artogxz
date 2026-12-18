'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildMessages, keepFrom } = require('../app/lib/prompt');

test('a long chat keeps the same start between questions, so the engine can reuse its work', () => {
  const history = [];
  let lastFirst = null;
  let changes = 0;
  let asked = 0;
  for (let turn = 0; turn < 60; turn++) {
    history.push({ role: 'user', parts: [{ type: 'text', text: `question ${turn} ${'q'.repeat(300)}` }] });
    const msgs = buildMessages({ system: 'sys', history, contextTokens: 4096, maxAnswerTokens: 600, liveNote: 'note' });
    const first = msgs[1].content;
    assert.strictEqual(msgs[1].role, 'user');
    if (lastFirst !== null && first !== lastFirst) changes++;
    lastFirst = first;
    asked++;
    history.push({ role: 'assistant', parts: [{ type: 'text', text: `answer ${turn} ${'a'.repeat(900)}` }] });
  }
  // Here the chat fills up after about 8 questions. Before, the start then changed on
  // every question (51 times); now old messages go a third of the room at a time.
  assert.ok(changes <= 20, `start changed ${changes} times in ${asked} questions`);
});

test('what is sent always fits, and the newest question is always included', () => {
  const costs = [500, 500, 500, 500, 500, 500, 500];
  const start = keepFrom(costs, 1800);
  assert.ok(costs.slice(start).reduce((a, b) => a + b, 0) <= 1800);
  assert.strictEqual(keepFrom([100, 200], 1000), 0);
  assert.strictEqual(keepFrom([100, 5000], 1000), 1);
  const big = buildMessages({ system: 's', history: [{ role: 'user', parts: [{ type: 'text', text: 'x'.repeat(40000) }] }], contextTokens: 4096, maxAnswerTokens: 600 });
  assert.strictEqual(big.length, 2);
});

test('the engine keeps only a small prompt cache in RAM (the 8 GB default made new chats slow after a long one)', () => {
  const { serverArgs, PROMPT_CACHE_MB, promptCacheMB } = require('../app/lib/engine');
  const args = serverArgs({ modelPath: 'm.gguf', mmprojPath: 'p.gguf', contextTokens: 16384, port: 1234 });
  const val = (name) => args[args.indexOf(name) + 1];
  // Small enough for a 16 GB Mac, big enough for the decision and the chat to both be resumed.
  assert.strictEqual(val('--cache-ram'), String(PROMPT_CACHE_MB));
  assert.ok(PROMPT_CACHE_MB > 0 && PROMPT_CACHE_MB <= 1024);
  assert.strictEqual(val('--ctx-checkpoints'), '4');
  // Qwen3.5: the decision's and the answer's prompt (about 520 MB with their snapshots) both fit
  // on a 16 GB computer, which may report a little less; a snapshot is kept every few hundred tokens.
  assert.deepStrictEqual([promptCacheMB(16), promptCacheMB(15.6), promptCacheMB(8)], [1024, 1024, PROMPT_CACHE_MB]);
  const big = serverArgs({ modelPath: 'm', contextTokens: 8192, port: 1, cacheMB: 1024 });
  assert.strictEqual(big[big.indexOf('--cache-ram') + 1], '1024');
  assert.strictEqual(val('--checkpoint-min-step'), '512');
  assert.strictEqual(val('-np'), '1');
  assert.strictEqual(val('--mmproj'), 'p.gguf');
  assert.ok(!serverArgs({ modelPath: 'm', contextTokens: 2048, port: 1 }).includes('--mmproj'));
});

test('the note search engine runs as an embedding server, one batch per text', () => {
  const { serverArgs } = require('../app/lib/engine');
  const args = serverArgs({ modelPath: 'e.gguf', contextTokens: 2048, port: 1, embedding: true });
  assert.ok(args.includes('--embedding'));
  assert.strictEqual(args[args.indexOf('-ub') + 1], '2048');
  assert.ok(!args.includes('--jinja'));
  assert.ok(serverArgs({ modelPath: 'm', contextTokens: 2048, port: 1 }).includes('--jinja'));
});
