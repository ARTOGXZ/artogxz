'use strict';
// The screen guide through the real app (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/guide.e2e.js
// "Guide me through …" starts it; each step is pointed at on the screen and shown in a card;
// the user acting (mouse or keyboard, then a pause) or "next" moves on; it ends when done or on
// "stop". Each screenshot goes only to the model on this computer, without the prompt cache,
// the engine's working memory is erased after each look, and no picture is written anywhere.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-guide-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, speakAnswers: false }));
const idleFile = path.join(root, 'idle.txt');
fs.writeFileSync(idleFile, '999');
const ok = (m) => console.log(`ok - ${m}`);

// Every file under a folder (to check no screenshot was written).
const allFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? allFiles(path.join(dir, d.name)) : [path.join(dir, d.name)]));

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', PORTABLE_AI_TEST_GUIDE_SHOT: '1', PORTABLE_AI_TEST_GUIDE_IDLE: idleFile },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  try {
    for (let i = 0; i < 120; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(250); }
    const before = new Set(allFiles(root));
    await win.evaluate(() => { window.gev = []; pai.onGuide((g) => window.gev.push(g)); openPanelAndFocus(); });
    const ask = async (t) => {
      const n = await win.evaluate(() => history.length);
      await win.evaluate((q) => { document.querySelector('#input').value = q; send(); }, t);
      for (let i = 0; i < 80; i++) { if (await win.evaluate((k) => history.length >= k + 2 && !current, n)) break; await win.waitForTimeout(100); }
      return win.evaluate(() => history[history.length - 1].display.text);
    };
    const steps = () => win.evaluate(() => window.gev.filter((g) => g.type === 'step').map((g) => g.say));
    const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await win.waitForTimeout(100); } return false; };

    const a = await ask('Guide me through exporting a PDF in Pages');
    assert.match(a, /I'll guide you through exporting a PDF in Pages/);
    assert.match(a, /deleted after each look/);
    assert.ok(await until(async () => (await steps()).length === 1), 'step 1 arrived');
    assert.deepStrictEqual(await steps(), ['Click File.']);
    const pointer = await app.evaluate(({ BrowserWindow }) => { const p = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Aeva pointer'); return p ? { visible: p.isVisible(), url: p.webContents.getURL() } : null; });
    assert.ok(pointer && pointer.visible, 'the pointer is on the screen');
    assert.match(decodeURIComponent(pointer.url), /"x":40,"y":20,"label":"1\. Click File\."/);
    const card = await win.evaluate(() => { const c = document.querySelector('.guide-card'); return c ? c.textContent : ''; });
    assert.match(card, /Step 1.*Click File\..*Next.*Stop/);
    ok('"guide me through …" starts it: step 1 pointed at on the screen, said in a card with Next and Stop');

    // The user clicks (no idle), then pauses: the next step comes by itself.
    fs.writeFileSync(idleFile, '0');
    await win.waitForTimeout(400);
    fs.writeFileSync(idleFile, '5');
    assert.ok(await until(async () => (await steps()).length === 2), 'step 2 after the user acted');
    assert.deepStrictEqual(await steps(), ['Click File.', 'Click Export.']);
    ok('after the user acts and pauses, Aeva looks again and gives the next step');

    // "next" from the chat: the last look says it's done.
    const n = await ask('next');
    assert.match(n, /Looking at the next step/);
    assert.ok(await until(async () => (await steps()).length === 3), 'the last step');
    const last = await win.evaluate(() => window.gev.filter((g) => g.type === 'step').pop());
    assert.deepStrictEqual([last.say, last.done], ['The PDF is exported.', true]);
    assert.ok(await until(() => app.evaluate(({ BrowserWindow }) => { const p = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Aeva pointer'); return !p || !p.isVisible(); })), 'the pointer is gone at the end');
    ok('"next" moves on; when the goal is reached the guide says so and ends, and the pointer goes');

    // Privacy: local model, no prompt cache, working memory erased after each look, no files.
    const log = fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'engine.log'), 'utf8');
    const port = log.match(/--port (\d+)/)[1];
    assert.match(log, /--slot-save-path/);
    const m = await (await fetch(`http://127.0.0.1:${port}/mock/guide`)).json();
    assert.strictEqual(m.calls.length, 3);
    assert.ok(m.calls.every((c) => c.cache === false), 'no prompt cache for screenshots');
    assert.ok(m.erased >= 3, `the engine's working memory erased after each look (${m.erased})`);
    const added = allFiles(root).filter((f) => !before.has(f));
    const pictures = added.filter((f) => /\.(png|jpe?g|webp|heic|bmp|tiff?)$/i.test(f) || /runtime-slots/.test(f));
    assert.deepStrictEqual(pictures, [], 'no screenshot written anywhere');
    const aevaLog = fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'aeva.log'), 'utf8');
    assert.doesNotMatch(aevaLog, /PDF in Pages|base64/, 'the log has neither the goal nor the picture');
    assert.match(aevaLog, /\[guide\] ended: done after 3 steps/);
    ok(`each screenshot: only to the local model, not cached, working memory erased after each look (${m.erased}×), no picture written, nothing of it logged`);

    // "stop" ends it at once.
    await ask('walk me through adding a printer');
    assert.ok(await until(async () => (await steps()).length === 4));
    const s = await ask('stop');
    assert.match(s, /Guide stopped/);
    assert.ok(await until(() => win.evaluate(() => window.gev.some((g) => g.type === 'ended'))));
    assert.strictEqual(await win.evaluate(() => document.querySelector('.guide-card')), null);
    ok('"stop" ends the guide and takes the card away');
    assert.deepStrictEqual(errors, []);
  } finally {
    await app.close();
  }
  console.log('all guide checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
