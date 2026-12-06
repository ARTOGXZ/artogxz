'use strict';
// End-to-end test of the task benchmark (Settings → Check everything → Task benchmark) in the real
// app, with the stand-in model (not part of `npm test`). Run like test/e2e/browser.e2e.js.
// Checks the machinery, not the stand-in's score: all tasks run, the line shows the score by
// kind, the run is saved, and the second run is compared with the first.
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
  process.env.PORTABLE_AI_SELFTEST_ONLY = 'benchmark';
  const { app, win } = await launch();
  const run = () => win.evaluate(() => pai.selfTest({}));
  const r1 = await run();
  const b1 = r1.results.find((x) => x.id === 'benchmark');
  assert.ok(b1, JSON.stringify(r1.results.map((x) => x.id)));
  console.log(`   run 1: ${b1.detail.slice(0, 300)}`);
  assert.match(b1.detail, /^\d+ of 30 tasks; commands and web checks \d+\/20, talk not for Aeva \d+\/6, commands in answers \d+\/2, links on pages \d+\/2; \d+ s/);
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'benchmark.json'), 'utf8'));
  assert.strictEqual(saved.length, 1);
  assert.strictEqual(saved[0].total, 30);
  assert.ok(!/ARN|wife|Sam/.test(JSON.stringify(saved)), 'only ids and scores are saved');
  ok(`the benchmark ran all 30 tasks and saved the score (${saved[0].passed}/30 with the stand-in model)`);
  const r2 = await run();
  const b2 = r2.results.find((x) => x.id === 'benchmark');
  assert.match(b2.detail, /\(last run with this model: \d+\/30, (same|[+-]\d+)\)/);
  assert.match(r2.text, /\[Benchmark\]\n. Task benchmark \(30 tasks\): /);
  ok('the second run is compared with the first, and the report shows it');
  await app.close();
  server.close();
  console.log('all benchmark checks passed');
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
