'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { parseDevices, classifyDevice, computeBudget, fits } = require('../app/lib/hardware');
const { plan } = require('../app/lib/catalog');
const { buildMessages, systemPrompt } = require('../app/lib/prompt');
const { parseSse } = require('../app/lib/engine');
const { platformKey } = require('../app/lib/paths');

const catalog = require('../app/catalog.json');
const all = catalog.models;
const byId = (id) => all.find((m) => m.id === id);

const gpu = (name, totalMiB, id = 'Vulkan0') => ({ id, name, totalMiB, freeMiB: totalMiB - 300, kind: classifyDevice({ id, name }) });
function choose({ ramGB, threads = 8, gpus = [], installed = all }) {
  const budget = computeBudget({ totalRamGB: ramGB, cpuThreads: threads, gpus });
  return plan(catalog, installed, budget, null);
}

test('parses llama-server --list-devices output', () => {
  const out = 'Available devices:\n  Vulkan0: NVIDIA GeForce RTX 3060 (12288 MiB, 11034 MiB free)\n  MTL0: Apple M4 (10922 MiB, 10922 MiB free)\n';
  assert.deepStrictEqual(parseDevices(out), [
    { id: 'Vulkan0', name: 'NVIDIA GeForce RTX 3060', totalMiB: 12288, freeMiB: 11034 },
    { id: 'MTL0', name: 'Apple M4', totalMiB: 10922, freeMiB: 10922 },
  ]);
  assert.deepStrictEqual(parseDevices('Available devices:\n  (none)\n'), []);
});

test('classifies GPUs', () => {
  assert.strictEqual(classifyDevice({ id: 'MTL0', name: 'Apple M4' }), 'metal');
  assert.strictEqual(classifyDevice({ id: 'Vulkan0', name: 'NVIDIA GeForce RTX 4070' }), 'discrete');
  assert.strictEqual(classifyDevice({ id: 'Vulkan0', name: 'Intel(R) UHD Graphics 620' }), 'integrated');
  assert.strictEqual(classifyDevice({ id: 'Vulkan0', name: 'AMD Radeon(TM) Graphics' }), 'integrated');
  assert.strictEqual(classifyDevice({ id: 'Vulkan0', name: 'llvmpipe (LLVM 17.0.6, 256 bits)' }), 'software');
});

test('Mac mini M4 16 GB gets Full mode with Qwen3.5 9B (the default since December 2026)', () => {
  const p = choose({ ramGB: 16, gpus: [gpu('Apple M4', 10922, 'MTL0')] });
  assert.strictEqual(p.model.id, 'qwen35-9b');
  assert.strictEqual(p.tierId, 'full');
});

test('a drive without Qwen3.5 9B (set up before) keeps Gemma 4 12B', () => {
  const p = choose({ ramGB: 16, gpus: [gpu('Apple M4', 10922, 'MTL0')], installed: all.filter((m) => m.id !== 'qwen35-9b') });
  assert.strictEqual(p.model.id, 'gemma4-12b');
});

test('Qwen3.5 9B: its vision file under its own name, smaller than Gemma 4 12B, ranked above it', () => {
  const { modelFiles, better, smallerWhy } = require('../app/lib/catalog');
  const q = byId('qwen35-9b');
  assert.deepStrictEqual(modelFiles(q, '/m'), { model: path.join('/m', 'Qwen3.5-9B-Q4_0.gguf'), mmproj: path.join('/m', 'mmproj-Qwen3.5-9B-F16.gguf') });
  assert.ok(q.needGB < byId('gemma4-12b').needGB && !q.optional && !q.manual);
  assert.ok(better(q, byId('gemma4-12b')) < 0 && better(byId('gemma4-26b-a4b'), q) < 0);
  assert.ok(Object.keys(q.sha256).includes('mmproj-F16.gguf') && q.revision);
  // Running Gemma 4 12B while Qwen is there and fits: the smaller-model note names Qwen as better.
  const budget = computeBudget({ totalRamGB: 16, cpuThreads: 8, gpus: [gpu('Apple M4', 10922, 'MTL0')] });
  const w = smallerWhy({ installed: all, budget, loadedId: 'gemma4-12b', overrideId: 'gemma4-12b' });
  assert.deepStrictEqual([w.best.id, w.reason], ['qwen35-9b', 'chosen']);
});

test('8 GB Mac gets Standard mode with Gemma 4 E2B', () => {
  const p = choose({ ramGB: 8, gpus: [gpu('Apple M1', 5461, 'MTL0')] });
  assert.strictEqual(p.model.id, 'gemma4-e2b');
  assert.strictEqual(p.tierId, 'standard');
});

const defaultInstall = all.filter((m) => !m.optional);

test('Windows PC with a 12 GB graphics card gets Full mode with Qwen3.5 9B', () => {
  const p = choose({ ramGB: 32, gpus: [gpu('NVIDIA GeForce RTX 3060', 12288)], installed: defaultInstall });
  assert.strictEqual(p.model.id, 'qwen35-9b');
  assert.strictEqual(p.tierId, 'full');
});

test('the optional 26B-A4B model is used on a 12 GB card + 32 GB memory, split across both', () => {
  // Only ~4B parameters are active per token, so it stays fast when partly on the CPU.
  const p = choose({ ramGB: 32, gpus: [gpu('NVIDIA GeForce RTX 3060', 12288)] });
  assert.strictEqual(p.model.id, 'gemma4-26b-a4b');
});

test('a 6 GB graphics card with 16 GB memory gets Standard mode, not a slow split 12B', () => {
  const p = choose({ ramGB: 16, gpus: [gpu('NVIDIA GeForce RTX 2060', 6144)], installed: defaultInstall });
  assert.strictEqual(p.model.id, 'gemma4-e4b');
});

test('PC with a 24 GB card and 64 GB memory gets the 26B model when it is on the drive', () => {
  const p = choose({ ramGB: 64, gpus: [gpu('NVIDIA GeForce RTX 4090', 24564)] });
  assert.strictEqual(p.model.id, 'gemma4-26b-a4b');
});

test('16 GB laptop without a graphics card avoids the slow dense 12B model', () => {
  const p = choose({ ramGB: 16, gpus: [gpu('Intel(R) Iris(R) Xe Graphics', 8000)] });
  assert.strictEqual(p.model.id, 'gemma4-e4b');
  assert.strictEqual(p.tierId, 'standard');
});

test('4 GB machine gets the smallest model, Gemma 4 E2B (Qwen3-VL 2B was removed)', () => {
  const p = choose({ ramGB: 4, threads: 4 });
  assert.strictEqual(p.model.id, 'gemma4-e2b');
  assert.ok(!all.some((m) => m.id === 'qwen3vl-2b'));
});

test('falls back to the smallest installed model when nothing fits', () => {
  const p = choose({ ramGB: 2, threads: 2, installed: [byId('gemma4-e2b'), byId('gemma4-12b')] });
  assert.strictEqual(p.model.id, 'gemma4-e2b');
  assert.strictEqual(p.fitsDevice, false);
});

test('a user override wins and is reported', () => {
  const budget = computeBudget({ totalRamGB: 16, cpuThreads: 8, gpus: [] });
  const p = plan(catalog, all, budget, 'gemma4-e2b');
  assert.strictEqual(p.model.id, 'gemma4-e2b');
  assert.strictEqual(p.overridden, true);
  assert.strictEqual(fits(byId('gemma4-12b'), budget), false);
});

test('builds messages within the context budget and keeps media only on the latest turn', () => {
  const img = { type: 'image', url: 'data:image/jpeg;base64,AAAA' };
  const history = [
    { role: 'user', parts: [img, { type: 'text', text: 'first' }] },
    { role: 'assistant', parts: [{ type: 'text', text: 'answer one' }] },
    { role: 'user', parts: [img, { type: 'text', text: 'second' }] },
  ];
  const msgs = buildMessages({ system: 'sys', history, contextTokens: 8192, maxAnswerTokens: 1000 });
  assert.strictEqual(msgs[0].role, 'system');
  assert.strictEqual(msgs.length, 4);
  assert.match(JSON.stringify(msgs[1].content), /earlier attachment no longer shown: 1 image/);
  assert.ok(Array.isArray(msgs[3].content) && msgs[3].content.some((p) => p.type === 'image_url'));
});

test('drops the oldest turns when the context is full and starts on a user turn', () => {
  const long = 'x'.repeat(3500); // ~1000 tokens
  const history = [];
  for (let i = 0; i < 10; i++) history.push({ role: i % 2 ? 'assistant' : 'user', parts: [{ type: 'text', text: `${i} ${long}` }] });
  const msgs = buildMessages({ system: 'sys', history, contextTokens: 4096, maxAnswerTokens: 600 });
  assert.ok(msgs.length < 11);
  assert.strictEqual(msgs[1].role, 'user');
  assert.match(msgs[msgs.length - 1].content, /^9 /);
});

test('system prompt describes the device and mode, and stays the same between requests', () => {
  const hw = { identity: { name: 'Mac mini', chip: 'Apple M4' }, osName: 'macOS', totalRamGB: 16, cpuModel: '' };
  const p = { tierId: 'full', tier: catalog.tiers.full, model: byId('gemma4-12b') };
  const s = systemPrompt({ hw, plan: p, inputs: ['text', 'image'], canPoint: true });
  assert.match(s, /Mac mini \(macOS, Apple M4, 16 GB memory\)/);
  assert.match(s, /Full mode on the Gemma 4 12B model/);
  assert.match(s, /can see images/);
  assert.doesNotMatch(s, /can hear/);
  assert.match(s, /<point x="X" y="Y">short label<\/point>/);
  assert.match(s, /\[Live info\]/);
  assert.match(s, /You have a voice/);
  assert.strictEqual(s, systemPrompt({ hw, plan: p, inputs: ['text', 'image'], canPoint: true }));
  assert.doesNotMatch(systemPrompt({ hw, plan: p, inputs: ['text'] }), /<point/);
});

test('the live note goes on the latest question only', () => {
  const img = { type: 'image', url: 'data:image/jpeg;base64,AAAA' };
  const history = [
    { role: 'user', parts: [{ type: 'text', text: 'hi' }] },
    { role: 'assistant', parts: [{ type: 'text', text: 'hello' }] },
    { role: 'user', parts: [img, { type: 'text', text: 'what is this?' }] },
  ];
  const msgs = buildMessages({ system: 'sys', history, contextTokens: 8192, maxAnswerTokens: 1000, liveNote: '[Live info added by the app]\nLocal time: now' });
  assert.strictEqual(msgs[1].content, 'hi');
  assert.deepStrictEqual(msgs[3].content[0], { type: 'text', text: '[Live info added by the app]\nLocal time: now' });
  const textOnly = buildMessages({ system: 'sys', history: history.slice(0, 1), contextTokens: 8192, maxAnswerTokens: 1000, liveNote: 'NOTE' });
  assert.strictEqual(textOnly[1].content, 'NOTE\n\nhi');
});

test('parses streamed chat chunks', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"reasoning_content":"hmm"}}]}\n',
    '\ndata: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}],"timings":{"predicted_per_second":12.5,"prompt_n":1850,"prompt_ms":4900.5}}\n\ndata: [DONE]\n\n',
  ];
  const body = (async function* () { for (const c of chunks) yield new TextEncoder().encode(c); })();
  const got = [];
  for await (const d of parseSse(body)) got.push(d);
  assert.strictEqual(got.map((d) => d.content).join(''), 'Hello');
  assert.strictEqual(got[1].reasoning, 'hmm');
  assert.strictEqual(got[2].tokensPerSecond, 12.5);
  assert.strictEqual(got[2].promptTokens, 1850);
  assert.strictEqual(got[2].promptMs, 4900.5);
  assert.strictEqual(got[0].promptMs, undefined);
});

test('every catalog model has a known tier and plausible sizes', () => {
  for (const m of all) {
    assert.ok(catalog.tiers[m.tier], m.id);
    assert.ok(m.needGB > m.sizeGB, m.id);
    assert.ok(m.file.endsWith('.gguf'), m.id);
  }
  assert.ok(['win-x64', 'win-arm64', 'mac-x64', 'mac-arm64', 'linux-x64', 'linux-arm64'].includes(platformKey()));
  assert.strictEqual(platformKey('win32', 'x64'), 'win-x64');
  assert.strictEqual(platformKey('darwin', 'arm64'), 'mac-arm64');
  assert.ok(path.isAbsolute(__dirname));
});

test('MiMo 9B is used only when chosen: Qwen3.5 9B stays the automatic choice', () => {
  const { plan: makePlan, smallerWhy } = require('../app/lib/catalog');
  const [mimo, qwen] = [byId('mimo-9b'), byId('qwen35-9b')];
  assert.ok(mimo.manual && mimo.optional);
  assert.ok(mimo.note.includes('only when you choose'));
  const budget = { accel: 'metal', budgetGB: 12 }; // like a 16 GB Mac
  for (const installed of [[mimo, qwen], [qwen, mimo]]) {
    const p = makePlan(catalog, installed, budget, null);
    assert.strictEqual(p.model.id, 'qwen35-9b');
    assert.strictEqual(p.options.find((o) => o.id === 'mimo-9b').fits, true);
    const chosen = makePlan(catalog, installed, budget, 'mimo-9b');
    assert.deepStrictEqual([chosen.model.id, chosen.overridden, chosen.tier.contextTokens], ['mimo-9b', true, 16384]);
    // No "a better model would fit" message while it runs.
    assert.strictEqual(smallerWhy({ installed, budget, loadedId: 'mimo-9b', overrideId: 'mimo-9b' }), null);
  }
});

test('the uncensored model is used only when chosen, and shares the official vision file', () => {
  const { plan: makePlan, modelFiles } = require('../app/lib/catalog');
  const cat = require('../app/catalog.json');
  const unc = cat.models.find((m) => m.id === 'gemma4-12b-uncensored');
  const normal = cat.models.find((m) => m.id === 'gemma4-12b');
  assert.ok(unc.manual && unc.optional && /^[0-9a-f]{40}$/.test(unc.revision));
  assert.ok(Object.values(unc.sha256).every((h) => /^[0-9a-f]{64}$/.test(h)));
  const budget = { accel: 'metal', budgetGB: 12 }; // like a 16 GB Mac
  // Both installed: the automatic choice is the normal model, whatever the order.
  for (const installed of [[unc, normal], [normal, unc]]) {
    const p = makePlan(cat, installed, budget, null);
    assert.strictEqual(p.model.id, 'gemma4-12b');
    assert.strictEqual(p.options.find((o) => o.id === unc.id).fits, true); // it fits; it just isn't picked
    assert.ok(p.options.find((o) => o.id === unc.id).note.includes('only when you choose'));
  }
  const chosen = makePlan(cat, [normal, unc], budget, unc.id);
  assert.strictEqual(chosen.model.id, unc.id);
  assert.strictEqual(chosen.overridden, true);
  // Only the uncensored one on the drive: it is used (nothing else to run).
  assert.strictEqual(makePlan(cat, [unc], budget, null).model.id, unc.id);
  // It shares the official vision file with the normal model (same text architecture).
  assert.strictEqual(modelFiles(unc, '/m').mmproj, modelFiles(normal, '/m').mmproj);
  assert.strictEqual(unc.mmprojRepo, normal.repo);
});
