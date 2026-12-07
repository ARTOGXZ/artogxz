'use strict';
// End-to-end test of Incognito mode and learning habits in the real app (not part of `npm test`).
// Run like test/e2e/browser.e2e.js.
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
    return { text: last.display ? last.display.text : '', actions: last.actions || [], memory: last.memory || [] };
  });
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { app, win } = await launch();
  assert.ok((await win.evaluate(() => pai.vault('create', 'correct horse battery'))).recovery || true);
  const netlog = () => { try { return fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'network.log'), 'utf8'); } catch { return ''; } };
  const click = async (u) => { await win.evaluate((x) => window.open(x), u); await win.waitForTimeout(1200); };
  const habitsList = () => win.evaluate(() => pai.habitsList());

  // Learning: a site opened three times is a habit (kept in the vault).
  for (let i = 0; i < 3; i++) await click(`${base}/page${i}`);
  const learned = await habitsList();
  assert.ok(learned.some((t) => /opens 127\.0\.0\.1 \(3 times/.test(t)), JSON.stringify(learned));
  ok(`a site opened three times is learned: "${learned[0]}"`);

  // A normal chat, then "Aeva, incognito mode" typed: the chat is put aside, nothing sent.
  await ask(win, 'hello there');
  const sentBefore = await win.evaluate(() => history.length);
  await win.evaluate(() => { document.querySelector('#input').value = 'Aeva, incognito mode'; send(); });
  await win.waitForTimeout(800);
  const s = await win.evaluate(() => ({ inc: app.incognito, n: history.length, bar: !document.getElementById('incognito-bar').hidden }));
  assert.deepStrictEqual(s, { inc: true, n: 0, bar: true });
  ok('"Aeva, incognito mode": on, banner shown, a new empty chat, the words not sent');
  const png = await win.screenshot();
  fs.writeFileSync(path.join(root, 'incognito.png'), png);

  // In Incognito: nothing remembered, nothing learned, no browser visits in network.log.
  const logBefore = netlog().split('\n').filter((l) => /browser/.test(l)).length;
  const r = await ask(win, 'remember that I like green tea');
  assert.strictEqual((r.memory || []).length, 0, 'nothing to keep');
  await click(`${base}/secret-page`);
  await click(`${base}/secret-page`);
  await click(`${base}/secret-page`);
  assert.strictEqual(netlog().split('\n').filter((l) => /browser/.test(l)).length, logBefore, 'no browser visits written down');
  assert.ok(!(await habitsList()).some((t) => /4 times|6 times/.test(t)), 'nothing learned');
  ok('in Incognito: nothing remembered, the visits not learned and not in network.log');
  const chatsBefore = (await win.evaluate(() => pai.vault('overview'))).chats;
  await win.evaluate(() => document.getElementById('btn-new').click());
  await win.waitForTimeout(500);
  assert.deepStrictEqual((await win.evaluate(() => pai.vault('overview'))).chats, chatsBefore, 'the incognito chat was not kept');
  ok('a new chat in Incognito keeps nothing in the vault');

  // "Exit incognito mode": the chat from before comes back.
  await ask(win, 'one more incognito question');
  await win.evaluate(() => { document.querySelector('#input').value = 'exit incognito mode'; send(); });
  await win.waitForTimeout(800);
  const back = await win.evaluate(() => ({ inc: app.incognito, n: history.length, first: history[0] && history[0].display.text, bar: !document.getElementById('incognito-bar').hidden }));
  assert.deepStrictEqual(back, { inc: false, n: sentBefore, first: 'hello there', bar: false });
  ok('"exit incognito mode": off, and the chat from before is back');
  await click(`${base}/page9`);
  assert.ok((await habitsList()).some((t) => /4 times/.test(t)), 'learning again after Incognito');
  ok('learning resumes after Incognito');

  // A correction that should last is kept (lib/corrections.js); a one-off fix isn't.
  const learnedRules = () => win.evaluate(() => pai.learnedList());
  await ask(win, 'play some music');
  await ask(win, 'No, I meant Spotify');
  for (let i = 0; i < 40 && !(await learnedRules()).length; i++) await win.waitForTimeout(250);
  const rules = await learnedRules();
  assert.deepStrictEqual(rules.map((x) => x.rule), ['When the user says music, they mean Spotify.']);
  assert.ok(await win.evaluate(() => [...document.querySelectorAll('#toasts .toast')].some((t) => /Noted for next time: When the user says music/.test(t.textContent))), 'told');
  await ask(win, 'No, that\'s wrong, the capital of Australia is Canberra');
  await win.waitForTimeout(1500);
  assert.strictEqual((await learnedRules()).length, 1, 'a one-off fix is not kept');
  assert.ok(!/Spotify/.test(fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'aeva.log'), 'utf8')), 'the rule is not in the plain-text log');
  ok('"No, I meant Spotify" is kept for next time (and said so); a one-off fix is not; the log has no rule');
  await win.evaluate(() => { document.querySelector('#input').value = 'Aeva, incognito mode'; send(); });
  await win.waitForTimeout(800);
  assert.strictEqual(await win.evaluate(() => app.incognito), true, 'incognito on');
  await ask(win, 'No, I meant Spotify for podcasts too');
  await win.waitForTimeout(1500);
  assert.strictEqual((await learnedRules()).length, 1, 'nothing learned in Incognito');
  await win.evaluate(() => { document.querySelector('#input').value = 'exit incognito mode'; send(); });
  await win.waitForTimeout(800);
  assert.strictEqual(await win.evaluate((id) => pai.learnedRemove(id), rules[0].id), true);
  assert.deepStrictEqual(await learnedRules(), []);
  ok('nothing is learned in Incognito; a rule can be removed');
  await app.close();
  server.close();
  console.log(`all incognito and habit checks passed (screenshot in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
