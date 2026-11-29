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
