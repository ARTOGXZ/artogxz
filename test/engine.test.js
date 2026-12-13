'use strict';
// Runs the real engine-control code against the stand-in llama-server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Engine } = require('../app/lib/engine');
const { detect } = require('../app/lib/hardware');

const skip = process.platform === 'win32' ? 'the stand-in engine is a shell-executable script' : false;

function mockEngineDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-engine-'));
  const bin = path.join(dir, 'llama-server');
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'mock-llama-server.js'), bin);
  fs.chmodSync(bin, 0o755);
  return dir;
}

test('detects GPUs through the engine and falls back to the next engine build', { skip }, async () => {
  const broken = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-broken-'));
  const good = mockEngineDir();
  process.env.MOCK_DEVICES = 'Vulkan0: NVIDIA GeForce RTX 3060 (12288 MiB, 11034 MiB free)';
  try {
    const hw = await detect([broken, good]);
    assert.strictEqual(hw.engineDir, good);
    assert.strictEqual(hw.engineErrors.length, 1);
    assert.strictEqual(hw.gpus[0].kind, 'discrete');
    assert.strictEqual(hw.budget.accel, 'gpu');
    assert.ok(hw.totalRamGB > 0 && hw.cpuThreads > 0);
  } finally {
    delete process.env.MOCK_DEVICES;
  }
});

test('starts, waits for the model to load, streams a reply, and stops', { skip }, async () => {
  const dir = mockEngineDir();
  const engine = new Engine(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-logs-')));
  let loadingEvents = 0;
  engine.on('loading', () => loadingEvents++);
  const { inputs } = await engine.start({ engineDir: dir, modelPath: '/drive/models/m.gguf', mmprojPath: '/drive/models/mm.gguf', contextTokens: 8192 });
  assert.deepStrictEqual(inputs, ['text', 'image', 'audio']);
  assert.ok(loadingEvents > 0, 'reports loading progress while /health is 503');

  let text = '';
  let tps;
  for await (const d of engine.chat({ messages: [{ role: 'user', content: 'hello there' }], maxTokens: 50 })) {
    text += d.content;
    if (d.tokensPerSecond) tps = d.tokensPerSecond;
  }
  assert.match(text, /You said: \*\*hello there\*\*/);
  assert.match(text, /max_tokens: 50/);
  assert.strictEqual(tps, 42.5);

  const ac = new AbortController();
  let got = '';
  await assert.rejects(async () => {
    for await (const d of engine.chat({ messages: [{ role: 'user', content: 'a b c d e f g h' }], maxTokens: 50, signal: ac.signal })) {
      got += d.content;
      ac.abort();
    }
  });
  assert.ok(got.length > 0 && !got.includes('max_tokens'), 'stops mid-answer');

  await engine.stop();
  assert.strictEqual(engine.running, false);
});

test('the engine needs a random API key: other programs are refused, and the key is not on the command line or in the log', { skip }, async () => {
  const dir = mockEngineDir();
  const logs = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-logs-'));
  const engine = new Engine(logs);
  await engine.start({ engineDir: dir, modelPath: '/drive/models/m.gguf', mmprojPath: '/drive/models/mm.gguf', contextTokens: 8192 });
  try {
    assert.ok(engine.apiKey.length >= 30, 'a long random key');
    const base = `http://127.0.0.1:${engine.port}`;
    // Another program (or a web page) without the key:
    for (const [method, url] of [['GET', '/slots'], ['GET', '/v1/models'], ['GET', '/props'], ['POST', '/v1/chat/completions']]) {
      const r = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{"messages":[{"role":"user","content":"hi"}]}' } : {}) });
      assert.strictEqual(r.status, 401, `${method} ${url} without the key`);
    }
    assert.strictEqual((await fetch(`${base}/v1/models`, { headers: { Authorization: 'Bearer wrong' } })).status, 401);
    assert.strictEqual((await fetch(`${base}/health`)).status, 200, '/health stays open, as in llama-server');
    // The app's own requests carry it.
    let text = '';
    for await (const d of engine.chat({ messages: [{ role: 'user', content: 'hello' }], maxTokens: 20 })) text += d.content;
    assert.match(text, /You said/);
    const log = fs.readFileSync(path.join(logs, 'engine.log'), 'utf8');
    assert.ok(!log.includes(engine.apiKey), 'not in engine.log');
    assert.match(log, /--cors-origins localhost/, 'other web origins are refused too');
    assert.ok(!engine.proc.spawnargs.join(' ').includes(engine.apiKey), 'not on the command line');
  } finally {
    await engine.stop();
  }
  const key1 = engine.apiKey;
  await engine.start({ engineDir: dir, modelPath: '/drive/models/m.gguf', contextTokens: 4096 });
  assert.notStrictEqual(engine.apiKey, key1, 'a new key each start');
  await engine.stop();
});

test('reports the engine log when it fails to start', { skip }, async () => {
  const dir = mockEngineDir();
  const engine = new Engine(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-logs-')));
  process.env.MOCK_FAIL = 'error: unknown model architecture';
  try {
    await assert.rejects(engine.start({ engineDir: dir, modelPath: 'x.gguf', contextTokens: 4096 }), /unknown model architecture/);
  } finally {
    delete process.env.MOCK_FAIL;
  }
});

test('reads which device the engine put the model on, from its log; --device picks one', () => {
  const { readPlacement, serverArgs } = require('../app/lib/engine');
  const p = readPlacement([
    'llama_model_load_from_file_impl: using device Vulkan1 (NVIDIA GeForce RTX 3060) (0000:01:00.0) - 11034 MiB free',
    'llama_model_load_from_file_impl: using device Vulkan1 (NVIDIA GeForce RTX 3060) (0000:01:00.0) - 11034 MiB free',
    'load_tensors: offloaded 49/49 layers to GPU',
    'load_tensors: offloaded 7/7 layers to GPU', // a helper model loaded after: not the main one
  ]);
  assert.deepStrictEqual(p.devices, [{ id: 'Vulkan1', name: 'NVIDIA GeForce RTX 3060', freeMiB: 11034 }]);
  assert.deepStrictEqual(p.layers, { onGpu: 49, total: 49 });
  assert.deepStrictEqual(readPlacement(['load_tensors: offloaded 0/49 layers to GPU']), { devices: [], layers: { onGpu: 0, total: 49 } });
  const args = serverArgs({ modelPath: 'm', contextTokens: 2048, port: 1, devices: ['Vulkan1'] });
  assert.strictEqual(args[args.indexOf('--device') + 1], 'Vulkan1');
  assert.ok(!serverArgs({ modelPath: 'm', contextTokens: 2048, port: 1 }).includes('--device'));
  assert.ok(!serverArgs({ modelPath: 'e', contextTokens: 2048, port: 1, embedding: true, devices: ['Vulkan1'] }).includes('--device'));
});
