'use strict';
// End-to-end test of Aeva working with her browser pane (not part of `npm test`). Run like
// test/e2e/browser.e2e.js. Checks: "play X on YouTube" opens the search and plays the first
// video without a Confirm; each answer knows what the pane shows; "summarize this page" reads
// the page first; a page the user went to themselves is known too; a closed pane is known.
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
    env: { ...process.env, PORTABLE_AI_ROOT: root, PORTABLE_AI_TEST_NO_LAUNCH: '1', MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', PORTABLE_AI_DOWNLOADS_DIR: downloads },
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
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false }));
  const { app, win } = await launch();
  const paneUrl = () => win.evaluate(() => pai.browserState()).then((s) => (s && s.open ? s.url : ''));

  // The pane is closed: the answer knows.
  const c0 = await ask(win, 'what site am I on?');
  assert.match(c0.text, /The browser is closed/);
  ok('with the pane closed, no browser note is added (the model says it is closed)');

  // "Play lofi beats on YouTube": the search opens first, the model clicks the first video.
  const p = await ask(win, 'play lofi beats on youtube');
  assert.deepStrictEqual(p.actions.map((x) => [x.action, x.ok, Boolean(x.pending)]), [['browser_open', true, false], ['browser_click', true, false]], JSON.stringify(p.actions));
  assert.match(await paneUrl(), /\/watch\?v=1$/);
  assert.match(p.text, /Now playing: Playing Lofi Video 1\. \(screenshot: yes; after the click: changed\)/);
  ok('"play lofi beats on youtube": the search opened, the first video was clicked, no Confirm');
  ok('the model got a screenshot of the page with the step, and was told the click changed the page');

  // The next question knows what is on screen, without being told.
  const c1 = await ask(win, 'what site am I on?');
  assert.match(c1.text, /You are on: Playing Lofi Video 1\./);
  ok('the next answer knows what the pane shows');

  // The user goes somewhere themselves; "summarize this page" reads it first.
  await win.evaluate((u) => pai.browserNav('go', u), `${base}/article`);
  for (let i = 0; i < 20 && !/article/.test(await paneUrl()); i++) await win.waitForTimeout(250);
  await win.waitForTimeout(500);
  const s = await ask(win, 'summarize this page');
  assert.strictEqual(s.actions[0] && s.actions[0].action, 'browser_read', JSON.stringify(s.actions));
  assert.match(s.text, /This page is "Moon landing, 1969" \(read by the app first\)/);
  ok('a page the user opened themselves: "summarize this page" was read first and answered from it');
  const c2 = await ask(win, 'what site am I on?');
  assert.match(c2.text, /You are on: Moon landing, 1969\./);
  ok('and the following answer knows the new page');
  // A click that changes nothing is reported as such (item 5: check each click).
  const n = await ask(win, 'click the do-nothing button');
  assert.deepStrictEqual(n.actions.map((x) => x.action), ['browser_read', 'browser_click'], JSON.stringify(n.actions));
  assert.match(n.text, /Clicked \(after the click: looks the same\)/);
  ok('a click that changed nothing was reported to the model as "the page looks the same"');
  const log = fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'aeva.log'), 'utf8');
  assert.match(log, /\[timing\][^\n]*page screenshot/);
  fs.writeFileSync(path.join(root, 'context.png'), await win.screenshot());
  await app.close();
  server.close();
  console.log(`all browser-context checks passed (screenshot in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
