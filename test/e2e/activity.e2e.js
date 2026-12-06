'use strict';
// End-to-end test of the activity list and Undo in the real app (not part of `npm test`). Run like
// test/e2e/browser.e2e.js. Checks: a timer set from the chat is listed with Undo; "undo that"
// cancels it; a link opened in the browser is listed and Undo goes back; the page shows them;
// nothing is listed in Incognito.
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
const site = (title, links = []) => `<!doctype html><title>${title}</title><h1>${title}</h1>${links.map(([t, h]) => `<p><a href="${h}">${t}</a></p>`).join('')}<p>Some text about ${title}.</p><button>Nothing</button>`;
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/results')) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(site('Results for lofi beats', [['Lofi Video 1', '/watch?v=1'], ['Lofi Video 2', '/watch?v=2']])); return; }
  if (req.url.startsWith('/watch')) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(site(`Playing Lofi Video ${req.url.slice(-1)}`)); return; }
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
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false }));
  const { app, win } = await launch();
  const list = () => win.evaluate(() => pai.activityLog('list'));
  const timers = () => win.evaluate(() => (app.timers || []).length);

  await ask(win, 'set a timer for 3 minutes');
  await win.waitForTimeout(300);
  assert.strictEqual(await timers(), 1);
  let l = await list();
  assert.strictEqual(l[0].action, 'timer');
  assert.ok(l[0].ok && l[0].undo && l[0].undo.kind === 'cancel-timer', JSON.stringify(l[0]));
  ok('a timer set from the chat is listed, with Undo');

  const u = await ask(win, 'undo that');
  assert.match(u.text, /^Undone: Cancel the timer \(it was: /);
  await win.waitForTimeout(300);
  assert.strictEqual(await timers(), 0, 'the timer is gone');
  assert.strictEqual((await list())[0].undone, true);
  const again = await ask(win, 'undo that');
  assert.match(again.text, /nothing I can undo/);
  ok('"undo that" cancelled the timer; a second "undo that" says there is nothing left');

  await win.evaluate((x) => window.open(x), `${base}/results?q=1`);
  await win.waitForTimeout(1500);
  await win.evaluate((x) => window.open(x), `${base}/watch?v=1`);
  await win.waitForTimeout(1500);
  l = await list();
  assert.strictEqual(l[0].source, 'link');
  const back = await win.evaluate((id) => pai.activityLog('undo', id), l[0].id);
  assert.ok(back.ok, JSON.stringify(back));
  await win.waitForTimeout(1200);
  assert.match((await win.evaluate(() => pai.browserState())).url, /results\?q=1/);
  ok('a link opened in the browser is listed; Undo went back a page');

  await win.evaluate(() => openSettings('activity'));
  await win.waitForTimeout(600);
  const page = await win.evaluate(() => document.querySelector('#activity-body').textContent);
  assert.match(page, /Undone/);
  assert.match(page, /a link you clicked/);
  fs.writeFileSync(path.join(root, 'activity.png'), await win.screenshot());
  ok('the Activity page lists them, with Undo and "Undone"');
  await win.evaluate(() => document.querySelector('[data-close]') && document.querySelector('[data-close]').click());

  const n = (await list()).length;
  await win.evaluate(() => { document.querySelector('#input').value = 'Aeva, incognito mode'; send(); });
  await win.waitForTimeout(800);
  await ask(win, 'set a timer for 3 minutes');
  assert.strictEqual((await list()).length, n, 'nothing added in Incognito');
  ok('nothing is listed in Incognito');
  await app.close();
  server.close();
  console.log(`all activity checks passed (screenshot in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
