'use strict';
// End-to-end test of background talk while Aeva listens for a reply (not part of `npm test`).
// Replays the Mac screenshot: the user went to another room, talked with their wife, the TV was
// on, and Aeva answered three things nobody said to her. Run like test/e2e/browser.e2e.js.
// Speech-to-text is replaced by fixed words; the microphone by recordings of set loudness.
//   - a question asked with the button sets the user's voice level
//   - a quiet reply (16 dB down: another room, a TV) is dropped and the voice chat ends
//   - a reply as loud as the user but not meant for Aeva is judged so, leaves no trace,
//     and the voice chat ends
//   - a real reply is answered, with the recording sent along with the words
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
  const { app, win } = await launch();
  const users = () => win.evaluate(() => history.filter((m) => m.role === 'user').length);
  const idle = async () => { for (let i = 0; i < 120 && await win.evaluate(() => Boolean(current)); i++) await win.waitForTimeout(250); };
  const hear = async (words, amp, source) => {
    await app.evaluate(({ ipcMain }, w) => { ipcMain.removeHandler('stt:transcribe'); ipcMain.handle('stt:transcribe', () => ({ text: w })); }, words);
    await win.evaluate(({ a, s }) => { app.stt = { ...app.stt, available: true, kind: 'accurate' }; listener.h.onQuestion(Float32Array.from({ length: 32000 }, (_, i) => Math.sin(i / 8) * a), { source: s }); }, { a: amp, s: source });
    await win.waitForTimeout(1500);
    await idle();
  };
  assert.ok(await win.evaluate(() => Boolean(app.features && app.features.voice)), 'the model hears audio');

  // The user asks with the button, close to the mic.
  await hear('What jobs are there in 3D design?', 0.3, 'button');
  assert.strictEqual(await users(), 1);
  ok('a question asked with the button was answered (the user\'s voice level is now known)');

  // Another room / TV: 16 dB quieter. Dropped before anything is sent; the voice chat ends.
  const gen = await win.evaluate(() => voiceGen);
  await hear('Okay, so I am in hope in a cool job. Yeah.', 0.05, 'conversation');
  assert.strictEqual(await users(), 1, 'nothing sent');
  assert.ok(await win.evaluate((g) => voiceGen !== g, gen), 'the voice chat ended');
  ok('a reply 16 dB quieter than the user (another room, a TV) was dropped, and the voice chat ended');

  // As loud as the user, but talk between other people: judged not for Aeva, no trace.
  const before = await win.evaluate(() => history.length);
  const gen2 = await win.evaluate(() => voiceGen);
  await hear("Me and I wouldn't tell them. It's not.", 0.3, 'conversation');
  assert.strictEqual(await win.evaluate(() => history.length), before, 'no trace in the chat');
  assert.ok(await win.evaluate((g) => voiceGen !== g, gen2), 'the voice chat ended');
  ok('a loud reply not meant for Aeva was judged so: nothing shown, and the voice chat ended');

  // A real reply: answered, and the recording went with the words.
  await hear('And which of those pay the best?', 0.28, 'conversation');
  assert.strictEqual(await users(), 2);
  const parts = await win.evaluate(() => history.filter((m) => m.role === 'user').pop().parts.map((p) => p.type));
  assert.ok(parts.includes('audio') && parts.includes('text'), `parts: ${parts}`);
  ok('a real reply was answered, with the recording sent along with the words');
  // A false wake word: the TV said something like "Aeva". Judged not for her, no trace.
  const h0 = await win.evaluate(() => history.length);
  await hear('Eva said the bus was late again.', 0.3, 'wake');
  assert.strictEqual(await win.evaluate(() => history.length), h0, 'no trace');
  ok('a false wake word (TV: "Eva said the bus was late again") was judged not for Aeva: nothing shown');
  // A real wake-word question is answered.
  await hear('Aeva, what time is it in London?', 0.3, 'wake');
  assert.strictEqual(await win.evaluate(() => history.length), h0 + 2);
  ok('a real wake-word question was answered');

  // At most 4 replies in a row without a button: then she stops listening by herself.
  for (let i = 1; i <= 4; i++) await hear(`And what about option ${i}?`, 0.3, 'conversation');
  await win.waitForTimeout(800);
  const log = fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'aeva.log'), 'utf8');
  assert.match(log, /voice chat ended after 4 replies without a button/);
  assert.strictEqual(await win.evaluate(() => listener.listening), false, 'not listening after the 4th reply');
  ok('after 4 replies in a row without a button, she stopped listening by herself');
  fs.writeFileSync(path.join(root, 'background.png'), await win.screenshot());
  await app.close();
  server.close();
  console.log(`all background-talk checks passed (in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
