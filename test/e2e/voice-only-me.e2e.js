'use strict';
// End-to-end test of "Only answer my voice" in the real app (not part of `npm test`). Run like
// test/e2e/browser.e2e.js. The native voice-print module can't run here, so a stand-in worker
// (test/fixtures/mock-speaker-worker.js) makes "voice prints" from a tone's pitch: two pitches are
// two people. Checks: setting up the voice in Settings → Voice; the owner's voice by the wake word
// is answered; another voice by the wake word, or as a reply, is dropped with no trace; the mic
// button always works; the switch turns it off; Forget deletes it.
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
  const spk = path.join(root, 'speaker');
  fs.mkdirSync(path.join(spk, 'sherpa-onnx-node'), { recursive: true });
  fs.writeFileSync(path.join(spk, 'stand-in.onnx'), 'x');
  Object.assign(process.env, { PORTABLE_AI_SPEAKER_DIR: spk, PORTABLE_AI_SPEAKER_WORKER: path.join(REPO, 'test/fixtures/mock-speaker-worker.js') });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false }));
  const { app, win } = await launch();
  const tone = (div) => Array.from({ length: 32000 }, (_, i) => Math.sin(i / div) * 0.3);
  const users = () => win.evaluate(() => history.filter((m) => m.role === 'user').length);
  const idle = async () => { for (let i = 0; i < 120 && await win.evaluate(() => Boolean(current)); i++) await win.waitForTimeout(250); };
  const hear = async (words, div, source) => {
    await app.evaluate(({ ipcMain }, w) => { ipcMain.removeHandler('stt:transcribe'); ipcMain.handle('stt:transcribe', () => ({ text: w })); }, words);
    await win.evaluate(({ s, src }) => { app.stt = { ...app.stt, available: true, kind: 'accurate' }; listener.h.onQuestion(Float32Array.from(s), { source: src }); }, { s: tone(div), src: source });
    await win.waitForTimeout(1500);
    await idle();
  };

  assert.deepStrictEqual(await win.evaluate(() => pai.speaker('state').then((s) => [s.installed, s.enrolled])), [true, false]);
  // Settings → Voice → Set up my voice: three sentences (the recordings are fed in as the mic would).
  await win.evaluate(() => openSettings('voice'));
  await win.waitForTimeout(600);
  await win.click('#speaker-group .btn:not(.ghost):not(.danger)');
  await win.waitForTimeout(300);
  assert.match(await win.evaluate(() => document.querySelector('#speaker-group').textContent), /Sentence 1 of 3/);
  for (const d of [8, 8.1, 7.9]) await win.evaluate((s) => enrollPiece(Float32Array.from(s)), tone(d));
  await win.waitForTimeout(1500);
  const st = await win.evaluate(() => pai.speaker('state'));
  assert.ok(st.enrolled, JSON.stringify(st));
  assert.match(await win.evaluate(() => document.querySelector('#speaker-group').textContent), /Your voice is set up.*Only answer my voice/s);
  fs.writeFileSync(path.join(root, 'voice-setup.png'), await win.screenshot());
  ok(`the voice was set up from three sentences in Settings → Voice (match needed: ${Math.round(st.threshold * 100)}%)`);
  await win.evaluate(() => closeSheets());
  await win.waitForTimeout(400);

  await hear('Aeva, what time is it in London?', 8.05, 'wake');
  assert.strictEqual(await users(), 1);
  ok('the owner\'s voice by the wake word was answered');
  const h = await win.evaluate(() => history.length);
  await hear('Aeva, what is the weather?', 3, 'wake');
  assert.strictEqual(await win.evaluate(() => history.length), h, 'no trace');
  await hear('And what about tomorrow?', 3, 'conversation');
  assert.strictEqual(await win.evaluate(() => history.length), h, 'no trace');
  const log = fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'aeva.log'), 'utf8');
  assert.match(log, /not the owners? ?voice: dropped match -?\d+, needs \d+/);
  ok('another voice, by the wake word or as a reply, was dropped with no trace (logged with the match, numbers only)');

  await hear('What is the weather?', 3, 'button');
  assert.strictEqual(await users(), 2);
  ok('the mic button always works, whoever speaks');

  await win.evaluate(() => saveSetting({ voiceOnlyMe: false }));
  await hear('Aeva, tell me a joke', 3, 'wake');
  assert.strictEqual(await users(), 3);
  ok('with "Only answer my voice" off, another voice is answered again');
  await win.evaluate(() => pai.speaker('forget'));
  assert.strictEqual((await win.evaluate(() => pai.speaker('state'))).enrolled, false);
  ok('Forget my voice deleted the voice print');
  await app.close();
  server.close();
  console.log(`all voice-recognition checks passed (screenshot in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
