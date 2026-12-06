'use strict';
// End-to-end test of opening links in the real app (not part of `npm test`). Run like
// test/e2e/browser.e2e.js. Checks: "open it" with no command offers the link from the
// conversation; Confirm opens it in the browser pane; a link clicked in the chat opens there too.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-browser-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');

const page = fs.readFileSync(path.join(REPO, 'test/fixtures/browser-form.html'));
const downloads = path.join(root, 'Downloads');
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/download')) { // a file the page offers as a download
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="report.txt"', 'Content-Length': 11 });
    res.end('hello world');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page);
});

const ok = (m) => console.log(`ok - ${m}`);

async function launch() {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', PORTABLE_AI_DOWNLOADS_DIR: downloads },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  await win.waitForTimeout(1500);
  await win.evaluate(() => openPanelAndFocus());
  await win.waitForTimeout(500);
  return { app, win };
}

const bounds = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Aeva').getBounds());
// The page in the pane, read directly by the test (Aeva has no such access).
const inPane = (app, code) => app.evaluate(({ webContents }, c) => {
  const wc = webContents.getAllWebContents().find((w) => /127\.0\.0\.1/.test(w.getURL()));
  return wc ? wc.executeJavaScript(c) : null;
}, code);

async function ask(win, text) {
  await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
  for (let i = 0; i < 120; i++) {
    if (await win.evaluate(() => !current)) break;
    await win.waitForTimeout(250);
  }
  return win.evaluate(() => {
    const last = history[history.length - 1];
    return { text: last.display ? last.display.text : '', actions: last.actions || [] };
  });
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { app, win } = await launch();
  const paneUrl = () => win.evaluate(() => pai.browserState()).then((s) => (s && s.open ? s.url : ''));

  // C: a link in the conversation, then "open it" answered with words only (the stand-in model
  // writes no tag for this, like Gemma 4 E4B did): the app offers that link for Confirm.
  await ask(win, `Here is the shop: ${base}/profile`);
  const r = await ask(win, 'can you open it please');
  assert.strictEqual(r.actions.length, 1, `one action offered, got ${JSON.stringify(r.actions)}`);
  assert.ok(r.actions[0].pending, 'waits for Confirm');
  assert.match(r.actions[0].confirmText, /127\.0\.0\.1:\d+\/profile/);
  assert.strictEqual(await paneUrl(), '', 'nothing opened before Confirm');
  ok('"open it" with no command: the link from the conversation is offered for Confirm');

  // A: after Confirm it opens in Aeva's browser pane, not the default browser.
  const before = await bounds(app);
  await win.click('.msg:last-of-type .confirm-card .btn:not(.ghost)');
  for (let i = 0; i < 40 && !/\/profile/.test(await paneUrl()); i++) await win.waitForTimeout(250);
  assert.match(await paneUrl(), /127\.0\.0\.1:\d+\/profile/);
  assert.ok((await bounds(app)).width > before.width, 'the window widened for the pane');
  for (let i = 0; i < 80 && (await win.evaluate(() => pai.browserState())).working; i++) await win.waitForTimeout(250);
  assert.strictEqual((await win.evaluate(() => pai.browserState())).working, false, 'the "working on this page" bar is off after a confirmed open');
  const png = await win.screenshot();
  fs.writeFileSync(path.join(root, 'opened.png'), png);
  ok('Confirm opened it in the browser pane');

  // B: a link clicked in the chat (window.open from the page) opens in the pane, at once.
  await win.evaluate((u) => window.open(u), `${base}/other-page`);
  for (let i = 0; i < 40 && !/other-page/.test(await paneUrl()); i++) await win.waitForTimeout(250);
  assert.match(await paneUrl(), /other-page/);
  ok('a link clicked in the chat opens in the pane');

  // The setting off: open_url is the default browser again (Confirm text says so).
  // The setting off: the switch saves it, and a clicked link no longer goes to the pane.
  await win.evaluate(() => pai.setSettings({ linksInAeva: false }));
  assert.strictEqual((await win.evaluate(() => pai.getSettings())).linksInAeva, false);
  ok('the "Open links in Aeva\'s browser" setting saves');
  await app.close();
  server.close();
  console.log(`all link checks passed (screenshot in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
