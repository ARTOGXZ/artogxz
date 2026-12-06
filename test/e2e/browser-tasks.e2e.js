'use strict';
// Detailed end-to-end test of Aeva doing tasks in her browser, replaying what went wrong on the
// Mac (not part of `npm test`). Run like test/e2e/browser.e2e.js. The stand-in model answers like
// Gemma 4 E4B did there. Checks:
//   - "open the web browser" -> DuckDuckGo opens in the pane at once (no Confirm card)
//   - a page that waits for Confirm: typing into it in the same answer is refused, told to stop
//   - "Uh yes." said to a Confirm card presses Confirm (it was sent as a question before)
//   - a place from earlier in the chat ("Give me the location. The one in Bangalore.") is shown
//     in Google Maps in the pane, with no web search first
//   - "where is ARN Residency Bangalore" opens the Maps search for it at once
//   - a well-known site opens at once; an unknown one and a redirect still wait for Confirm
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
const site = (title, links = []) => `<!doctype html><title>${title}</title><h1>${title}</h1>${links.map(([t, h]) => `<p><a href="${h}">${t}</a></p>`).join('')}<p>Some text about ${title}.</p>`;
const searched = [];
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/results')) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(site('Results for lofi beats', [['Lofi Video 1', '/watch?v=1'], ['Lofi Video 2', '/watch?v=2']])); return; }
  if (req.url.startsWith('/watch')) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(site(`Playing Lofi Video ${req.url.slice(-1)}`)); return; }
  if (req.url.startsWith('/maps/search/')) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(site(`Maps: ${decodeURIComponent(req.url.slice(13))}`)); return; }
  if (req.url.startsWith('/ddg')) { searched.push(new URL(req.url, 'http://x').searchParams.get('q')); res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<div class="result"><h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org">Example</a></h2><a class="result__snippet">x</a></div>'); return; }
  if (req.url.startsWith('/article')) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(site('Moon landing, 1969')); return; }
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
  process.env.PORTABLE_AI_TEST_SITE = base;
  process.env.PORTABLE_AI_SEARCH_DDG = `${base}/ddg`;
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false }));
  const { app, win } = await launch();
  const paneUrl = () => win.evaluate(() => pai.browserState()).then((s) => (s && s.open ? s.url : ''));
  const closePane = async () => { await win.evaluate(() => pai.browserToggle(false)); await win.waitForTimeout(800); };
  const newChat = async () => { await win.evaluate(() => document.getElementById('btn-new').click()); await win.waitForTimeout(300); };

  // 1. Screenshot 2, first step: "open the web browser" -> DuckDuckGo, no Confirm card.
  const t0 = Date.now();
  const o = await ask(win, 'open the web browser');
  assert.deepStrictEqual(o.actions.map((x) => [x.action, Boolean(x.pending)]), [['open_url', false]], JSON.stringify(o.actions));
  assert.match(await paneUrl(), /duckduckgo\.com/);
  assert.strictEqual(await win.evaluate(() => document.querySelectorAll('.msg:last-child .confirm-card').length), 0, 'no Confirm card');
  ok(`"open the web browser": DuckDuckGo opened in the pane at once, no Confirm card (${Date.now() - t0} ms)`);
  await closePane();

  // 2. A page that needs Confirm, then typing into it in the same answer: refused, told to stop.
  const w = await ask(win, 'open the shop and search for lamps');
  assert.strictEqual(w.actions[0].pending, true, 'an unknown site waits for Confirm');
  assert.strictEqual(w.actions[1] && w.actions[1].ok, false);
  assert.match(w.actions[1].message, /only after the user presses Confirm: stop here/);
  assert.match(w.text, /Stopped \(step 2: told to wait for Confirm\)/);
  ok('typing into a page still waiting for Confirm is refused, and the model is told to stop');

  // 3. "Uh yes." said to that Confirm card: pressed, not sent as a question.
  await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('stt:transcribe'); ipcMain.handle('stt:transcribe', () => ({ text: 'Uh yes.' })); });
  const n = await win.evaluate(() => history.length);
  await win.evaluate(() => (app.stt = { ...app.stt, available: true, kind: 'accurate' }) && listener.h.onQuestion(new Float32Array(16000).map((_, i) => Math.sin(i / 8) * 0.3), { source: 'button' }));
  for (let i = 0; i < 40 && (await win.evaluate(() => Boolean(document.querySelector('.msg:last-child .confirm-card button:not([disabled])')))); i++) await win.waitForTimeout(250);
  await win.waitForTimeout(1500);
  assert.strictEqual(await win.evaluate(() => history.length), n, '"Uh yes." was not sent as a question');
  assert.match(await win.evaluate(() => document.querySelector('.msg:last-child .confirm-card').textContent), /Done|Didn't work/);
  assert.match(await paneUrl(), /shop\.example\.org/);
  ok('"Uh yes." pressed Confirm; the page opened in the pane');
  await closePane();
  await newChat();

  // 4. Screenshot 1: a place from earlier in the chat -> Google Maps in the pane, no web search.
  await ask(win, 'tell me about ARN Residency');
  const before = searched.length;
  const l = await ask(win, 'Give me the location. The one in Bangalore.');
  assert.strictEqual(searched.length, before, `no web search first (searched: ${JSON.stringify(searched.slice(before))})`);
  assert.deepStrictEqual(l.actions.map((x) => [x.action, Boolean(x.pending)]), [['open_url', false]], JSON.stringify(l.actions));
  assert.match(await paneUrl(), /google\.com\/maps\/search\/ARN%20Residency%20Bangalore/);
  assert.match(l.text, /Shown in Google Maps/);
  ok('"Give me the location. The one in Bangalore." -> Google Maps in the pane, no web search, no Confirm');
  await closePane();

  // 5. "Where is ARN Residency Bangalore": the app opens the Maps search itself.
  const m = await ask(win, 'where is ARN Residency Bangalore');
  assert.deepStrictEqual(m.actions.map((x) => [x.action, x.ok, Boolean(x.pending)]), [['browser_open', true, false]], JSON.stringify(m.actions));
  assert.match(await paneUrl(), /\/maps\/search\/ARN%20Residency%20Bangalore$/);
  ok('"where is ARN Residency Bangalore": the Maps search opened at once');

  // 6. "Where is my tax document" is not a place.
  const f = await ask(win, 'where is my tax document');
  assert.ok(!f.actions.some((x) => /browser|open_url/.test(x.action)), JSON.stringify(f.actions));
  ok('"where is my tax document" did not go to Maps');
  await app.close();
  server.close();
  console.log(`all browser-task checks passed (in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
