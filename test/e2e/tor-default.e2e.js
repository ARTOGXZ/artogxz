'use strict';
// Tor is off by default (faster searches) and always on while Gemma 4 12B Uncensored runs
// (not part of `npm test`):  NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/tor-default.e2e.js
// A drive set up before, with Tor on, has it turned off once.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const ok = (m) => console.log(`ok - ${m}`);

function drive(files, settings) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-tor-e2e-'));
  fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
  fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
  for (const f of files) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
  const engine = path.join(root, 'engine');
  fs.mkdirSync(engine);
  fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify(settings));
  return { root, engine };
}
async function run({ root, engine }, fn) {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  const win = await app.firstWindow();
  try {
    for (let i = 0; i < 120; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(250); }
    await win.waitForTimeout(500);
    await fn(win);
  } finally { await app.close(); }
}

(async () => {
  const QWEN = ['Qwen3.5-9B-Q4_0.gguf', 'mmproj-Qwen3.5-9B-F16.gguf'];
  const UNC = ['Huihui-gemma-4-12B-it-qat-q4_0-unquantized-abliterated-Q4_K.gguf', 'mmproj-gemma-4-12B-it-Q8_0.gguf'];

  // A drive set up before, Tor on: turned off once; searches go direct.
  const a = drive(QWEN, { hideIp: true, webSearch: true });
  await run(a, async (win) => {
    const t = await win.evaluate(() => ({ model: app.plan.model.id, tor: app.tor, hide: settings.hideIp }));
    assert.strictEqual(t.model, 'qwen35-9b');
    assert.strictEqual(t.hide, false);
    assert.strictEqual(t.tor.on, false);
    await win.evaluate(() => { openPanelAndFocus(); openSettings('answers'); });
    await win.waitForTimeout(500);
    const sw = await win.evaluate(() => ({ checked: document.querySelector('#set-hideip').checked, disabled: document.querySelector('#set-hideip').disabled, note: document.querySelector('#tor-note').textContent }));
    assert.deepStrictEqual([sw.checked, sw.disabled], [false, false]);
    assert.match(sw.note, /Off \(the default, faster\).*Always on while Gemma 4 12B Uncensored runs/);
  });
  const saved = JSON.parse(fs.readFileSync(path.join(a.root, 'Aeva System', 'data', 'settings.json'), 'utf8'));
  assert.deepStrictEqual([saved.hideIp, saved.torOffByDefault], [false, true]);
  ok('a drive set up before with Tor on has it turned off once; searches go direct; the switch says why');

  // The user turns it back on: it stays on (the change happens only once).
  fs.writeFileSync(path.join(a.root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ ...saved, hideIp: true }));
  await run(a, async (win) => assert.strictEqual(await win.evaluate(() => app.tor.on), true));
  ok('turned back on by the user, it stays on');

  // The uncensored model: always on, the switch shows it and can't be turned off meanwhile.
  const b = drive(UNC, { webSearch: true, modelOverride: 'gemma4-12b-uncensored' });
  await run(b, async (win) => {
    const t = await win.evaluate(() => ({ model: app.plan.model.id, tor: app.tor }));
    assert.strictEqual(t.model, 'gemma4-12b-uncensored');
    assert.deepStrictEqual([t.tor.on, t.tor.forced], [true, true]);
    await win.evaluate(() => { openPanelAndFocus(); openSettings('answers'); });
    await win.waitForTimeout(500);
    const sw = await win.evaluate(() => ({ checked: document.querySelector('#set-hideip').checked, disabled: document.querySelector('#set-hideip').disabled, note: document.querySelector('#tor-note').textContent }));
    assert.deepStrictEqual([sw.checked, sw.disabled], [true, true]);
    assert.match(sw.note, /On while Gemma 4 12B Uncensored runs/);
  });
  ok('with Gemma 4 12B Uncensored, Tor is always on and the switch shows it (locked on)');
  console.log('all tor-default checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
