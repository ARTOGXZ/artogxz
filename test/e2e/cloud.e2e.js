'use strict';
// End-to-end test of the online AI (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/cloud.e2e.js
// Uses a stand-in for Anthropic's and Google's APIs on this computer (test/fixtures/mock-claude-server.js).
// Checks: nothing goes online until set up; Settings → Online AI saves a Claude key and a Gemini
// key separately; Gemini's model list comes from the service; the ☁ button sends a question to
// Claude and the answer says which model, tokens and cost; "ask Gemini: …" goes to Gemini even with
// Claude chosen; without sharing, memories aren't sent; "every question" mode; keys are encrypted.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mock = require('../fixtures/mock-claude-server');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-cloud-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');

const ok = (m) => console.log(`ok - ${m}`);

async function ask(win, text) {
  await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
  for (let i = 0; i < 120; i++) {
    if (await win.evaluate(() => !current)) break;
    await win.waitForTimeout(250);
  }
  return win.evaluate(() => {
    const last = history[history.length - 1];
    const metas = [...document.querySelectorAll('.msg .meta')];
    return { text: last && last.display ? last.display.text : '', page: document.querySelector('#toasts').textContent, meta: metas.length ? metas[metas.length - 1].textContent : '', cloud: last && last.meta ? last.meta.cloud : null };
  });
}

(async () => {
  const { server, port, requests } = await mock.start();
  const url = `http://127.0.0.1:${port}`;
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false }));
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', PORTABLE_AI_TEST_CLAUDE_URL: url, PORTABLE_AI_TEST_GEMINI_URL: `${url}/openai` },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  try {
    for (let i = 0; i < 80; i++) {
      if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
      await win.waitForTimeout(500);
    }
    await win.waitForTimeout(1200);
    await win.evaluate(() => openPanelAndFocus());

    // Not set up: the ☁ button is hidden, "ask Claude" explains, nothing is sent.
    assert.strictEqual(await win.evaluate(() => document.querySelector('#btn-cloud').hidden), true);
    let r = await ask(win, 'Ask Claude: what is a monad?');
    assert.ok(requests.length === 0, 'nothing sent online');
    assert.match(r.page, /Online AI isn't set up/, 'it says how to set it up');
    ok('not set up: no ☁ button, nothing goes online');

    // Settings → Online AI: a Claude key.
    await win.evaluate(() => openSettings('cloud'));
    await win.waitForTimeout(600);
    const page = await win.evaluate(() => document.querySelector('#cloud-body').textContent);
    assert.match(page, /Claude/); assert.match(page, /Gemini/); assert.match(page, /ChatGPT & others/);
    await win.evaluate(() => { const i = document.querySelector('#cloud-body input[type=password]'); i.value = 'test-key'; [...document.querySelectorAll('#cloud-body button')].find((b) => b.textContent === 'Save key').click(); });
    await win.waitForTimeout(700);
    const check = await win.evaluate(() => pai.cloud('check', 'claude'));
    assert.ok(check.ok && /Claude Opus 5\.5/.test(check.message), JSON.stringify(check));
    ok('a Claude key is saved from Settings and "Check it works" answers');

    // Gemini tab: its own key, the model list from the service.
    await win.evaluate(() => [...document.querySelectorAll('#cloud-body .segmented button')].find((b) => /Gemini/.test(b.textContent)).click());
    await win.waitForTimeout(600);
    await win.evaluate(() => { const i = document.querySelector('#cloud-body input[type=password]'); i.value = 'test-key'; [...document.querySelectorAll('#cloud-body button')].find((b) => b.textContent === 'Save key').click(); });
    await win.waitForTimeout(1200);
    const opts = await win.evaluate(() => [...document.querySelectorAll('#cloud-body select option')].map((o) => o.value).filter(Boolean));
    assert.deepStrictEqual(opts, ['gemini-test-flash', 'gemini-test-pro'], `Google's chat models: ${opts}`);
    await win.evaluate(() => { const s = document.querySelector('#cloud-body select'); s.value = 'gemini-test-pro'; s.dispatchEvent(new Event('change')); });
    await win.waitForTimeout(700);
    assert.strictEqual((await win.evaluate(() => pai.getSettings())).geminiModel, 'gemini-test-pro');
    assert.strictEqual((await win.evaluate(() => pai.cloud('state'))).provider, 'claude', 'Claude is still the chosen one');
    const tabs = await win.evaluate(() => [...document.querySelectorAll('#cloud-body .segmented button')].map((b) => b.textContent));
    assert.deepStrictEqual(tabs, ['Claude ✓', 'Gemini ✓', 'ChatGPT & others']);
    ok('Gemini: its own key, the model chosen from the list Google gives');

    const keyFile = fs.readdirSync(dataDir).filter((f) => /cloud/.test(f)).map((f) => fs.readFileSync(path.join(dataDir, f), 'utf8')).join('');
    assert.ok(keyFile.length > 0 && !keyFile.includes('test-key'), 'the keys are encrypted on the drive');
    ok('the API keys are stored encrypted');

    await win.evaluate(() => closeSheets());
    await win.waitForTimeout(400);
    assert.strictEqual(await win.evaluate(() => document.querySelector('#btn-cloud').hidden), false, '☁ shown');

    // ☁ on: the question goes to Claude.
    await win.evaluate(() => document.querySelector('#btn-cloud').click());
    const n0 = requests.length;
    r = await ask(win, 'what rhymes with orange');
    assert.match(r.text, /^Claude says: [\s\S]*what rhymes with orange$/);
    assert.match(r.meta, /☁ Claude Opus 5\.5 · 1,050 tokens · ~\$0\.005/);
    const sent = requests.slice(n0).find((q) => q.url.startsWith('/v1/messages'));
    assert.ok(sent && sent.body.model === 'claude-opus-5-5');
    assert.match(sent.body.system, /online/i);
    assert.match(sent.body.system, /hasn't chosen to share their memories/, 'memories not shared');
    ok('☁: the question goes to Claude; the answer shows the model, tokens and cost; memories not sent');

    // ☁ off, "ask Gemini: …" goes to Gemini although Claude is chosen.
    await win.evaluate(() => document.querySelector('#btn-cloud').click());
    const n1 = requests.length;
    r = await ask(win, 'Ask Gemini: name three rivers');
    assert.match(r.text, /^Other AI says: [\s\S]*name three rivers$/);
    assert.match(r.meta, /☁ Gemini \(gemini-test-pro\)/);
    const g = requests.slice(n1).find((q) => q.url === '/openai/chat/completions');
    assert.ok(g && g.body.model === 'gemini-test-pro');
    ok('"ask Gemini: …" is answered by Gemini, "ask Gemini" taken off the question');

    // ☁ off and no request: the model on this computer.
    const n2 = requests.length;
    r = await ask(win, 'hello local');
    assert.match(r.text, /You said: \*\*hello local\*\*/);
    assert.strictEqual(requests.length, n2, 'nothing sent online');
    ok('otherwise the model on this computer answers');

    // Every question online, Gemini chosen.
    await win.evaluate(() => saveSetting({ cloudDefault: true, cloudProvider: 'gemini' }));
    await win.waitForTimeout(500);
    r = await ask(win, 'every one online');
    assert.match(r.text, /^Other AI says: [\s\S]*every one online$/);
    assert.strictEqual(await win.evaluate(() => document.querySelector('#btn-cloud').classList.contains('on')), true, '☁ shows on');
    ok('"every question" with Gemini chosen');
  } finally {
    await app.close();
    server.close();
  }
  console.log('all cloud checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
