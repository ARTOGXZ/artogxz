'use strict';
// End-to-end test of memory across chats in the real app (not part of `npm test`). Run like
// test/e2e/browser.e2e.js. A chat is saved in the vault when a new one starts; a later question
// about it gets the earlier exchange, with its date; an unrelated one and Incognito don't.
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
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ memoryEnabled: true, saveChats: true, factCheck: false }));
  const { app, win } = await launch();
  assert.ok(!(await win.evaluate(() => pai.vault('create', 'correct horse battery'))).error);
  await win.waitForTimeout(300);
  await ask(win, 'Tell me about ARN Residency in Bangalore');
  await win.evaluate(() => document.getElementById('btn-new').click());
  await win.waitForTimeout(800);
  const chats = (await win.evaluate(() => pai.vault('overview'))).chats || [];
  assert.ok(JSON.stringify(chats).includes('ARN Residency'), `saved: ${JSON.stringify(chats).slice(0, 200)}`);
  ok('the first chat was saved in the vault when a new chat started');

  const r = await ask(win, 'What did we find about ARN Residency last time?');
  assert.match(r.text, /earlier chats: ### \d{4}-\d{2}-\d{2} \d{2}:\d{2} · Tell me about ARN Residency in Bangalore/);
  ok('a question about it got the earlier exchange, with its date and title');
  const u = await ask(win, 'Tell me a joke about cats');
  assert.doesNotMatch(u.text, /earlier chats/);
  ok('an unrelated question got nothing from earlier chats');
  await win.evaluate(() => { document.querySelector('#input').value = 'Aeva, incognito mode'; send(); });
  await win.waitForTimeout(800);
  const i = await ask(win, 'What did we find about ARN Residency last time?');
  assert.doesNotMatch(i.text, /earlier chats/);
  ok('in Incognito, earlier chats are not used');
  await app.close();
  server.close();
  console.log('all memory-across-chats checks passed');
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
