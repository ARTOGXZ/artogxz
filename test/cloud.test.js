'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { CloudAI, toClaude, closeSchema, costOf, cloudRequest } = require('../app/lib/cloud');
const mock = require('./fixtures/mock-claude-server');

const drain = async (it) => { let text = ''; let last = null; for await (const d of it) { text += d.content || ''; if (d.usage) last = d; } return { text, last }; };

test('cloud: Claude through the official SDK, streaming, with fallbacks on and no settings it rejects', async () => {
  const { server, port, requests } = await mock.start();
  try {
    const ai = new CloudAI({ getConfig: () => ({ provider: 'claude', apiKey: 'test-key', model: 'claude-opus-5-5' }), claudeBaseUrl: `http://127.0.0.1:${port}` });
    assert.ok(ai.configured);
    const { text, last } = await drain(ai.chat({ messages: [{ role: 'system', content: 'You are Aeva.' }, { role: 'user', content: 'hello there' }], maxTokens: 1200 }));
    assert.strictEqual(text, 'Claude says: hello there');
    assert.deepStrictEqual([last.usage.input, last.usage.output, last.usage.name], [1000, 50, 'Claude Opus 5.5']);
    assert.ok(Math.abs(last.usage.cost - (1000 * 4 + 50 * 20) / 1e6) < 1e-9);
    const r = requests[0];
    assert.strictEqual(r.body.model, 'claude-opus-5-5');
    assert.strictEqual(r.body.system, 'You are Aeva.');
    assert.deepStrictEqual(r.body.thinking, { type: 'adaptive' });
    assert.strictEqual(r.body.output_config.effort, 'medium');
    assert.strictEqual(r.body.fallbacks, 'default');
    assert.match(String(r.headers['anthropic-beta']), /server-side-fallback-2026-07-01/);
    assert.ok(!('temperature' in r.body) && !('budget_tokens' in r.body.thinking), 'nothing the model rejects');
    assert.ok(r.body.max_tokens >= 1200 + 8000, 'room for thinking');
  } finally { server.close(); }
});

test('cloud: a wrong key is explained; JSON answers use structured outputs with closed objects', async () => {
  const { server, port, requests } = await mock.start();
  try {
    const bad = new CloudAI({ getConfig: () => ({ provider: 'claude', apiKey: 'nope', model: 'claude-haiku-5-5' }), claudeBaseUrl: `http://127.0.0.1:${port}` });
    await assert.rejects(drain(bad.chat({ messages: [{ role: 'user', content: 'hi' }] })), /refused the API key.*Settings → Online AI/);
    const ai = new CloudAI({ getConfig: () => ({ provider: 'claude', apiKey: 'test-key', model: 'claude-haiku-5-5' }), claudeBaseUrl: `http://127.0.0.1:${port}` });
    const { text } = await drain(ai.chat({ messages: [{ role: 'user', content: 'plan' }], responseFormat: { type: 'json_schema', json_schema: { name: 'x', schema: { type: 'object', properties: { queries: { type: 'array', items: { type: 'string' } } } } } } }));
    assert.deepStrictEqual(JSON.parse(text), { queries: ['claude query'] });
    const r = requests[requests.length - 1].body;
    assert.strictEqual(r.output_config.effort, 'low');
    assert.strictEqual(r.output_config.format.schema.additionalProperties, false);
    assert.ok(!('fallbacks' in r), 'Haiku has no server-side fallback');
    const check = await ai.check();
    assert.strictEqual(check.ok, true);
  } finally { server.close(); }
});

test('cloud: any OpenAI-compatible service (Gemini, OpenAI, OpenRouter …)', async () => {
  const { server, port, requests } = await mock.start();
  try {
    const ai = new CloudAI({ getConfig: () => ({ provider: 'openai', apiKey: 'test-key', model: 'gemini-x', baseUrl: `http://127.0.0.1:${port}/openai/` }) });
    const { text, last } = await drain(ai.chat({ messages: [{ role: 'user', content: [{ type: 'text', text: 'ciao' }, { type: 'input_audio', input_audio: { data: 'x', format: 'wav' } }] }] }));
    assert.strictEqual(text, 'Other AI says: ciao');
    assert.deepStrictEqual([last.usage.input, last.usage.output, last.usage.cost], [300, 20, null]);
    const sent = requests[0].body.messages[0].content;
    assert.ok(!sent.some((p) => p.type === 'input_audio'), 'recordings are not sent');
    assert.strictEqual(requests[0].headers.authorization, 'Bearer test-key');
  } finally { server.close(); }
});

test('cloud: Gemini has its own key and model, lists Google\'s chat models, and "ask Gemini" picks it', async () => {
  const { server, port, requests } = await mock.start();
  try {
    const base = `http://127.0.0.1:${port}/openai`;
    const cfg = {
      claude: { provider: 'claude', apiKey: 'test-key', model: 'claude-opus-5-5' },
      gemini: { provider: 'gemini', apiKey: 'test-key', model: '', baseUrl: base },
      openai: { provider: 'openai', apiKey: '', model: '', baseUrl: '' },
    };
    const ai = new CloudAI({ getConfig: (p) => cfg[p || 'claude'], claudeBaseUrl: `http://127.0.0.1:${port}` });
    assert.strictEqual(ai.pick('gemini'), 'claude', 'no Gemini model yet: the chosen service answers');
    await assert.rejects(drain(ai.chat({ messages: [{ role: 'user', content: 'hi' }], provider: 'gemini' })), /Choose a Gemini model/);
    const models = await ai.listModels('gemini');
    assert.deepStrictEqual(models.map((m) => m.id), ['gemini-test-flash', 'gemini-test-pro'], 'only chat models, without "models/"');
    cfg.gemini.model = 'gemini-test-flash';
    assert.strictEqual(ai.pick('gemini'), 'gemini');
    assert.strictEqual(ai.pick('gpt'), 'claude', 'not set up: the chosen one');
    assert.strictEqual(ai.label('gemini'), 'Gemini (gemini-test-flash)');
    const { text, last } = await drain(ai.chat({ messages: [{ role: 'user', content: 'ciao' }], provider: 'gemini', thinking: true }));
    assert.strictEqual(text, 'Other AI says: ciao');
    assert.strictEqual(last.usage.name, 'Gemini (gemini-test-flash)');
    const sent = requests.filter((r) => r.url === '/openai/chat/completions').pop().body;
    assert.strictEqual(sent.model, 'gemini-test-flash');
    assert.strictEqual(sent.reasoning_effort, 'high', 'Thinking mode asks Gemini to think more');
    cfg.gemini.apiKey = 'wrong';
    await assert.rejects(drain(ai.chat({ messages: [{ role: 'user', content: 'hi' }], provider: 'gemini' })), /^Error: Gemini refused the API key/);
  } finally { server.close(); }
});

test('cloud: messages turned into Claude\'s format', () => {
  const r = toClaude([
    { role: 'system', content: 'S' },
    { role: 'assistant', content: 'dropped: before any question' },
    { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }, { type: 'input_audio', input_audio: { data: 'x' } }] },
    { role: 'assistant', content: 'partial answer' },
  ]);
  assert.strictEqual(r.system, 'S');
  assert.deepStrictEqual(r.messages[0].content[1], { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } });
  assert.strictEqual(r.messages[0].content.length, 2, 'the recording is left out when the words are there');
  assert.deepStrictEqual(r.messages[r.messages.length - 1], { role: 'user', content: [{ type: 'text', text: 'Continue.' }] }, 'no prefill');
  assert.deepStrictEqual(closeSchema({ type: 'object', properties: { a: { type: 'object', properties: {} } } }), { type: 'object', properties: { a: { type: 'object', properties: {}, additionalProperties: false } }, additionalProperties: false });
  assert.strictEqual(costOf('unknown-model', { input_tokens: 5 }), null);
});

test('cloud: "ask Claude: …" and similar', () => {
  assert.deepStrictEqual(cloudRequest('Ask Claude: what is a monad?'), { who: 'claude', question: 'what is a monad?' });
  assert.deepStrictEqual(cloudRequest('Aeva, use Gemini to summarise this article'), { who: 'gemini', question: 'summarise this article' });
  assert.deepStrictEqual(cloudRequest('Claude, write a haiku'), { who: 'claude', question: 'write a haiku' });
  assert.deepStrictEqual(cloudRequest('Ask Gemini: plan my week'), { who: 'gemini', question: 'plan my week' });
  for (const q of ['what is Claude?', 'ask me later', 'tell Claude hi']) assert.strictEqual(cloudRequest(q), null, q);
});
