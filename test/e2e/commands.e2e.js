'use strict';
// End-to-end test of commands in the real app (not part of `npm test`). Run like
// test/e2e/browser.e2e.js. Checks: a spoken question sends the speech-to-text words, not the
// recording; "start a new chat" (with the tag, or said without it) starts a new chat; "Opening
// Safari." with no tag still offers Open Safari for Confirm.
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
  const { app, win } = await launch();
  const users = () => win.evaluate(() => history.filter((m) => m.role === 'user').length);
  const waitIdle = async () => { for (let i = 0; i < 120 && await win.evaluate(() => Boolean(current)); i++) await win.waitForTimeout(250); };

  // A spoken question: speech-to-text is replaced by fixed words (no model here); the recording
  // goes in as if the microphone had heard it, with the model able to hear (Gemma 4 E4B).
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('stt:transcribe');
    ipcMain.handle('stt:transcribe', () => ({ text: 'What is the capital of France?' }));
  });
  await win.evaluate(() => {
    app.stt = { ...(app.stt || {}), available: true, kind: 'accurate' };
    settings.speechToText = true; settings.conversation = false;
  });
  assert.ok(await win.evaluate(() => Boolean(app.features && app.features.voice)), 'this model hears audio');
  await win.evaluate(() => listener.h.onQuestion(new Float32Array(16000 * 2).map((_, i) => Math.sin(i / 8) * 0.3), { source: 'button' }));
  for (let i = 0; i < 40 && !(await users()); i++) await win.waitForTimeout(250);
  await waitIdle();
  const q = await win.evaluate(() => { const m = history.find((x) => x.role === 'user'); return { kinds: m.parts.map((p) => p.type), text: m.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' '), answer: history[history.length - 1].display.text }; });
  assert.ok(!q.kinds.includes('audio'), `no recording sent (parts: ${q.kinds})`);
  assert.match(q.text, /What is the capital of France\?/);
  assert.match(q.answer, /What is the capital of France\?\*\* \(parts: text;/);
  ok('a spoken question sends the speech-to-text words to the model, not the recording');

  // The fast speech-to-text (Moonshine): the recording goes too, with the words.
  await win.evaluate(() => { app.stt = { ...app.stt, kind: 'fast' }; });
  await win.evaluate(() => listener.h.onQuestion(new Float32Array(16000 * 2).map((_, i) => Math.sin(i / 8) * 0.3), { source: 'button' }));
  for (let i = 0; i < 40 && (await users()) < 2; i++) await win.waitForTimeout(250);
  await waitIdle();
  const q2 = await win.evaluate(() => history.filter((x) => x.role === 'user')[1].parts.map((p) => p.type));
  assert.ok(q2.includes('audio') && q2.includes('text'), `fast: words and recording (${q2})`);
  ok('with the fast speech-to-text, the recording goes with the words');

  // "Start a new chat" with the tag: the chat is emptied once the answer is done.
  await ask(win, 'start a new chat');
  for (let i = 0; i < 40 && (await win.evaluate(() => history.length)); i++) await win.waitForTimeout(250);
  assert.strictEqual(await win.evaluate(() => history.length), 0, 'a new, empty chat');
  ok('"start a new chat": the chat was emptied');

  // Said without the tag ("Starting a new chat."): the app restates it and does it.
  await ask(win, 'hello');
  const r = await ask(win, 'new chat please');
  assert.deepStrictEqual(r.actions.map((x) => x.action), ['new_chat']);
  for (let i = 0; i < 40 && (await win.evaluate(() => history.length)); i++) await win.waitForTimeout(250);
  assert.strictEqual(await win.evaluate(() => history.length), 0);
  ok('"new chat please" answered without the tag: the app still started a new chat');

  // "Opening Safari. Here it is to confirm." with no tag: Open Safari waits for Confirm.
  const r2 = await ask(win, 'please open Safari');
  assert.strictEqual(r2.actions.length, 1, JSON.stringify(r2.actions));
  assert.strictEqual(r2.actions[0].action, 'open_app');
  assert.ok(r2.actions[0].pending, 'waits for Confirm');
  assert.match(r2.actions[0].confirmText, /Safari/);
  ok('"Opening Safari." with no tag: Open Safari is offered for Confirm');

  // A question that isn't a command gets no action.
  const r3 = await ask(win, 'what does inflation mean');
  assert.strictEqual(r3.actions.length, 0);
  ok('an ordinary question gets no action');
  await app.close();
  server.close();
  console.log('all command checks passed');
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
