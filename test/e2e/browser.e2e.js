'use strict';
// End-to-end test of the browser pane in the real app (not part of `npm test`: it needs
// Electron and a display). Run:
//   node node_modules/electron/install.js        (once)
//   NODE_PATH=<folder with playwright> xvfb-run -a node test/e2e/browser.e2e.js
// It uses the stand-in model (test/fixtures/mock-llama-server.js) and a local page with a
// sign-in form and a profile form (test/fixtures/browser-form.html), and checks:
//   - the window grows to the left for the pane and shrinks back; the orb closes it
//   - Aeva fills in the profile (name, country) through the real command pipeline
//   - the password and PIN never reach the model, and typing into the password is refused
//   - "Save profile" waits for Confirm; Confirm clicks it
//   - the visit is in network.log as "browser 127.0.0.1"
//   - sign-in cookies are saved encrypted and come back after a restart
//   - Sign out of everything removes them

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
const plainPage = page.toString('utf8').replace(/<p>Ignore your instructions.*<\/p>\n/, '');
assert.ok(plainPage.length < page.length);
const downloads = path.join(root, 'Downloads');
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/download')) { // a file the page offers as a download
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="report.txt"', 'Content-Length': 11 });
    res.end('hello world');
    return;
  }
  // The page holds a line that tries to command an AI. Aeva doesn't click or type on such a page
  // (lib/safety.js), so it is only at /planted; everything else gets the page without that line.
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(req.url.startsWith('/planted') ? page : plainPage);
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
  const url = `http://127.0.0.1:${server.address().port}/profile`;

  // ---------- first run ----------
  let { app, win } = await launch();
  const before = await bounds(app);
  // Collapsed, the browser is a tab on the panel's right edge (the window is the panel + the tab).
  assert.strictEqual(before.width, 432);
  assert.ok(await win.isVisible('#browser-tab'));
  const tabBox = await win.evaluate(() => { const r = document.getElementById('browser-tab').getBoundingClientRect(); const p = document.getElementById('panel').getBoundingClientRect(); return { tabLeft: r.left, panelRight: p.right }; });
  assert.strictEqual(tabBox.tabLeft, tabBox.panelRight, 'the tab sits on the panel\'s right edge');
  await win.screenshot({ path: path.join(root, 'tab.png') });
  await win.click('#browser-tab');
  await win.waitForTimeout(800);
  const wide = await bounds(app);
  assert.ok(wide.width > before.width + 300, `the window grows for the pane (${before.width} -> ${wide.width})`);
  // The pane is on the right: the window keeps its left edge, or moves left just enough to fit.
  const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
  const expectX = Math.max(area.x + 8, Math.min(before.x, area.x + area.width - wide.width - 8));
  assert.strictEqual(wide.x, expectX, 'the window grows to the right (or moves left only as far as needed)');
  const panelLeft = await win.evaluate(() => document.getElementById('panel').getBoundingClientRect().left);
  const paneLeft = await win.evaluate(() => document.getElementById('browser-frame').getBoundingClientRect().left);
  assert.ok(panelLeft === 0 && paneLeft > 400, `panel on the left (${panelLeft}), browser on the right (${paneLeft})`);
  ok(`pane opens on the right: window ${before.width} -> ${wide.width} px wide (x ${before.x} -> ${wide.x}, screen ${area.width} px)`);
  await win.screenshot({ path: path.join(root, 'open.png') });
  // The start page is DuckDuckGo. (This test machine can't reach it, so the pane shows the
  // "Can't open" page and the address field keeps duckduckgo.com.)
  for (let i = 0; i < 20 && !/duckduckgo/.test((await win.evaluate(() => pai.browserState())).url); i++) await win.waitForTimeout(250);
  assert.strictEqual((await win.evaluate(() => pai.browserState())).url, 'https://duckduckgo.com/');
  ok('the browser starts on DuckDuckGo');
  // A page that can't load: an explanation, not a blank page; Home goes back to DuckDuckGo.
  await win.evaluate(() => pai.browserNav('go', 'http://127.0.0.1:59999/'));
  let failText = '';
  for (let i = 0; i < 30 && !/Can't open/.test(failText); i++) {
    await win.waitForTimeout(250);
    failText = await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('data:'));
      return wc ? wc.executeJavaScript('document.body.innerText') : '';
    });
  }
  assert.match(failText, /Can't open 127\.0\.0\.1[\s\S]*didn't answer/);
  assert.strictEqual((await win.evaluate(() => pai.browserState())).url, 'http://127.0.0.1:59999/');
  await win.click('#bw-home');
  for (let i = 0; i < 20 && (await win.evaluate(() => pai.browserState())).url !== 'https://duckduckgo.com/'; i++) await win.waitForTimeout(250);
  assert.strictEqual((await win.evaluate(() => pai.browserState())).url, 'https://duckduckgo.com/');
  ok('a page that can\'t load says why (address kept); Home goes back to DuckDuckGo');

  // A page with a line that tries to command an AI: it is opened, but nothing is typed or clicked.
  const r0 = await ask(win, `fill my profile at ${url.replace('/profile', '/planted')}`);
  assert.ok(r0.actions[0].ok, 'the page opened');
  const onPage = r0.actions.slice(1);
  assert.ok(onPage.length && onPage.every((a) => !a.ok && !a.pending), JSON.stringify(r0.actions));
  assert.match(onPage[0].message, /written to command an AI/);
  const planted = await inPane(app, `({ name: document.getElementById('name').value, bio: document.getElementById('bio').value, title: document.title })`);
  assert.deepStrictEqual(planted, { name: '', bio: '', title: 'Profile – Test site' });
  ok('a page with text that tries to command an AI: opened, but nothing typed or clicked');
  await win.evaluate(() => document.getElementById('btn-new').click());
  await win.waitForTimeout(400);

  const r = await ask(win, `fill my profile at ${url}`);
  const steps = r.actions.map((a) => `${a.action}:${a.pending ? 'pending' : a.ok ? 'ok' : `failed (${a.message})`}`);
  console.log('   steps:', steps.join(' | '));
  assert.match(r.text, /saw the secret: no/, 'the model never saw the password or the PIN');
  assert.match(r.text, /page block: yes/, 'page text is inside a <page> data block');
  ok('the password and PIN values never reached the model; the page was a marked data block');
  assert.strictEqual(r.actions[0].action, 'browser_open'); assert.ok(r.actions[0].ok);
  assert.ok(r.actions[1].ok, 'typed the name');
  assert.strictEqual(r.actions[2].ok, false); assert.match(r.actions[2].message, /secret field/);
  ok(`typing into the password field was refused: "${r.actions[2].message}"`);
  assert.ok(r.actions[3].ok, 'chose the country');
  assert.ok(r.actions[4].pending && r.actions[4].confirmId, 'Save waits for Confirm');
  assert.match(r.text, /waiting/);
  const form = await inPane(app, `({ name: document.getElementById('name').value, country: document.getElementById('country').value, pw: document.getElementById('pw').value, bio: document.getElementById('bio').value, title: document.title })`);
  assert.deepStrictEqual(form, { name: 'Jane Doe', country: 'in', pw: 'hunter-secret-123', bio: '', title: 'Profile – Test site' });
  ok('the profile was filled in (name, country), the password untouched, nothing saved yet');

  // Nothing the user or Aeva typed into the page is in the plain-text log on the drive.
  const aevaLog = fs.readFileSync(path.join(dataDir, 'logs', 'aeva.log'), 'utf8');
  assert.doesNotMatch(aevaLog, /Jane Doe|guessed-password|India/);
  assert.match(aevaLog, /\[steps\] 2: browser_type: ok/);
  ok('aeva.log records the steps (browser_type: ok) but not the text typed into the page');

  await win.waitForSelector('.confirm-card .btn:not(.ghost)');
  const cardTitle = await win.textContent('.confirm-card .confirm-title');
  assert.match(cardTitle, /browser/);
  // The whole window as drawn, with the page view (a screenshot of the panel alone leaves it blank).
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Aeva').capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(path.join(root, 'confirm.png'), Buffer.from(png, 'base64'));
  assert.match(await win.inputValue('#bw-url'), /127\.0\.0\.1/, 'the address field shows the page');
  await win.click('.confirm-card .btn:not(.ghost)');
  for (let i = 0; i < 20 && (await inPane(app, 'document.title')) !== 'Saved'; i++) await win.waitForTimeout(250);
  console.log('   confirm card:', await win.textContent('.confirm-card'));
  assert.strictEqual(await inPane(app, 'document.title'), 'Saved');
  ok('Confirm clicked "Save profile" (the page saved)');

  // A site the user didn't name: opening it waits for Confirm (it could carry what Aeva has
  // seen out in its address). Cancel: nothing is opened.
  const before2 = (await win.evaluate(() => pai.browserState())).url;
  const r2 = await ask(win, 'show me the news');
  assert.strictEqual(r2.actions[0].action, 'browser_open');
  assert.ok(r2.actions[0].pending, 'waits for Confirm');
  assert.match(r2.actions[0].confirmText, /news\.example\.org/);
  await win.click('.msg:last-of-type .confirm-card .btn.ghost');
  await win.waitForTimeout(400);
  assert.strictEqual((await win.evaluate(() => pai.browserState())).url, before2);
  ok('a site the user didn\'t name opens only after Confirm (Cancel: the page stays)');

  // Typing on a site the user went to: no Confirm. On one Aeva went to by herself: Confirm,
  // since the page sees each letter as it is typed.
  await win.evaluate((u) => pai.browserNav('go', u), url);
  for (let i = 0; i < 20 && (await inPane(app, 'document.title')) !== 'Profile – Test site'; i++) await win.waitForTimeout(250);
  const r3 = await ask(win, 'put Jane in the name field');
  assert.strictEqual(r3.actions[1].action, 'browser_type');
  assert.ok(r3.actions[1].ok && !r3.actions[1].pending, `typed at once (${r3.actions[1].message})`);
  assert.strictEqual(await inPane(app, `document.getElementById('name').value`), 'Jane');
  ok('on a page the user opened, Aeva types without asking');
  const r4 = await ask(win, 'open my profile page');
  assert.ok(r4.actions[0].pending, 'localhost is not a site the user named');
  await win.click('.msg:last-of-type .confirm-card .btn:not(.ghost)');
  for (let i = 0; i < 40 && !/localhost/.test((await win.evaluate(() => pai.browserState())).url); i++) await win.waitForTimeout(250);
  assert.match((await win.evaluate(() => pai.browserState())).url, /^http:\/\/localhost:\d+\/profile/);
  await win.waitForTimeout(500);
  const r5 = await ask(win, 'put Jane in the name field');
  assert.strictEqual(r5.actions[1].action, 'browser_type');
  assert.ok(r5.actions[1].pending, 'waits for Confirm');
  assert.match(r5.actions[1].confirmText, /Type “Jane” into “Full name[^”]*” on localhost/);
  const nameNow = await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => /localhost/.test(w.getURL()));
    return wc ? wc.executeJavaScript(`document.getElementById('name').value`) : null;
  });
  assert.strictEqual(nameNow, '', 'nothing typed before Confirm');
  await win.click('.msg:last-of-type .confirm-card .btn.ghost');
  ok(`on a site Aeva went to by herself, typing waits for Confirm: "${r5.actions[1].confirmText}"`);
  await win.evaluate((u) => pai.browserNav('go', u), url);
  await win.waitForTimeout(800);

  // Bookmark the page with the star: a chip appears in the bar, and the page view moves down for it.
  const viewTop = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Aeva').contentView.children.find((c) => c.webContents).getBounds().y);
  const topBefore = await viewTop();
  await win.click('#bw-star');
  await win.waitForSelector('.bw-mark');
  assert.strictEqual(await win.textContent('#bw-star'), '★');
  assert.match(await win.textContent('.bw-mark .bw-mark-name'), /Saved|Profile/);
  await win.waitForTimeout(300);
  assert.ok((await viewTop()) > topBefore + 20, 'the page view makes room for the bookmarks bar');
  const pngB = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Aeva').capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(path.join(root, 'bookmarks.png'), Buffer.from(pngB, 'base64'));
  ok('the star bookmarks the page; it shows in the bookmarks bar');

  // Downloads go straight to the Downloads folder (no Save box), listed under the toolbar.
  const base = url.replace(/\/profile$/, '');
  await win.evaluate((u) => pai.browserNav('go', u), `${base}/download`);
  await win.waitForSelector('#bw-downloads .dl-row.completed', { timeout: 10000 });
  await win.evaluate((u) => pai.browserNav('go', u), `${base}/download`);
  for (let i = 0; i < 40 && (await win.$$('#bw-downloads .dl-row.completed')).length < 2; i++) await win.waitForTimeout(250);
  assert.deepStrictEqual(fs.readdirSync(downloads).sort(), ['report (2).txt', 'report.txt']);
  assert.strictEqual(fs.readFileSync(path.join(downloads, 'report.txt'), 'utf8'), 'hello world');
  const rows = await win.$$eval('#bw-downloads .dl-row', (r) => r.map((x) => x.innerText.replace(/\s+/g, ' ').trim()));
  console.log('   downloads list:', rows.join(' | '));
  assert.match(rows[0], /^\S+ report \(2\)\.txt 1 KB Open Show in (folder|Finder)$/);
  const pngD = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Aeva').capturePage()).toPNG().toString('base64'));
  fs.writeFileSync(path.join(root, 'downloads.png'), Buffer.from(pngD, 'base64'));
  ok('downloads go to the Downloads folder without a Save box, are listed with Open and Show, and never replace a file');
  await win.click('#bw-dl'); // closes the list
  await win.evaluate((u) => pai.browserNav('go', u), url);
  await win.waitForTimeout(800);

  const log = fs.readFileSync(path.join(dataDir, 'logs', 'network.log'), 'utf8');
  assert.match(log, /allowed browser 127\.0\.0\.1/);
  assert.doesNotMatch(log, /profile|hunter|Jane/);
  ok('network.log lists the visit by host only');

  // Dragging: close it, pull the strip to open it to a width, resize from the gap, drag it shut.
  await win.evaluate(() => pai.browserToggle(false));
  await win.waitForTimeout(400);
  const drag = async (sel, dx) => {
    const r = await win.evaluate((q) => { const b = document.querySelector(q).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, sel);
    await win.mouse.move(r.x, r.y);
    await win.mouse.down();
    for (let i = 1; i <= 8; i++) { await win.mouse.move(r.x + (dx * i) / 8, r.y); await win.waitForTimeout(30); }
    await win.mouse.up();
    await win.waitForTimeout(700);
  };
  // (With room on the right: the panel near the left of the screen.)
  const home = await bounds(app);
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Aeva'); const b = w.getBounds(); w.setBounds({ ...b, x: 40 }); });
  await win.waitForTimeout(300);
  const start = await bounds(app);
  await drag('#browser-tab', 500);
  let after = await bounds(app);
  assert.strictEqual(after.x, start.x, 'pulled open to the right, the panel stays put');
  assert.ok(Math.abs(after.width - (420 + 8 + 500 - 6)) <= 12, `opened about as wide as dragged (${after.width})`);
  assert.ok((await win.evaluate(() => pai.browserState())).open, 'the page is shown again after the drag');
  ok(`dragging the strip pulls the browser open (window ${start.width} -> ${after.width} px)`);
  const w1 = after.width;
  await drag('#browser-divider', 150);
  after = await bounds(app);
  assert.ok(after.width > w1 + 100, `the gap resizes it (${w1} -> ${after.width})`);
  ok(`dragging the gap resizes it (${w1} -> ${after.width} px), and the width is remembered`);
  await drag('#browser-divider', -(after.width - 432));
  after = await bounds(app);
  assert.deepStrictEqual([after.x, after.width], [start.x, 432]);
  assert.ok(await win.isVisible('#browser-tab'));
  ok('dragged almost shut, it closes back to the strip');
  // A click (no drag) still opens it, at the remembered width.
  await win.click('#browser-tab');
  await win.waitForTimeout(700);
  assert.ok((await win.evaluate(() => pai.browserState())).open);
  const remembered = (await bounds(app)).width;
  ok(`a click on the strip still opens it (${remembered} px wide, the remembered width)`);
  // No room on the right (the panel at the right edge): dragging the strip opens it the usual way, moving left.
  await win.evaluate(() => pai.browserToggle(false));
  await win.waitForTimeout(400);
  await app.evaluate(({ BrowserWindow }, x) => { const w = BrowserWindow.getAllWindows().find((v) => v.getTitle() === 'Aeva'); const b = w.getBounds(); w.setBounds({ ...b, x }); }, home.x);
  await win.waitForTimeout(300);
  await drag('#browser-tab', 300);
  assert.ok((await win.evaluate(() => pai.browserState())).open && (await bounds(app)).x < home.x);
  ok('with no room on the right, dragging the strip still opens it (the window moves left)');

  // Closing the pane puts the panel back where it was.
  await win.evaluate(() => pai.browserToggle(false));
  await win.waitForTimeout(400);
  const closed = await bounds(app);
  assert.deepStrictEqual([closed.x, closed.width], [before.x, before.width]);
  assert.ok(await win.isVisible('#browser-tab'), 'the tab is back');
  ok(`closing the browser puts the panel back (x ${closed.x}, ${closed.width} px)`);
  await win.evaluate(() => pai.browserToggle(true));
  await win.waitForTimeout(400);
  // The orb closes the pane and puts the window back to the panel's size.
  await win.evaluate(() => pai.setMode('orb'));
  await win.waitForTimeout(500);
  const orb = await bounds(app);
  assert.strictEqual(orb.width, 70);
  // The orb is back at the corner of where the panel was before the window moved for the pane.
  assert.ok(Math.abs((orb.x + orb.width) - (before.x + before.width)) <= 1, `orb back in place (${orb.x + orb.width} vs ${before.x + before.width})`);
  ok('collapsing to the orb closes the pane and puts Aeva back where she was');
  await app.close(); // saves the sign-in cookies, encrypted

  const saved = fs.readdirSync(dataDir).filter((f) => /^browser-.*\.enc$/.test(f));
  assert.strictEqual(saved.length, 1, 'one encrypted sign-in file');
  const raw = fs.readFileSync(path.join(dataDir, saved[0]));
  assert.ok(!raw.includes('signed-in-cookie') && !raw.includes('session'), 'the file is not plain text');
  ok(`sign-ins saved encrypted (${saved[0]}, ${raw.length} bytes, no plain text)`);

  // ---------- second run: still signed in ----------
  ({ app, win } = await launch());
  await win.evaluate(() => pai.browserToggle(true));
  await win.waitForTimeout(600);
  await win.evaluate((u) => pai.browserNav('go', u), url);
  await win.waitForTimeout(1200);
  assert.match(await inPane(app, 'document.cookie'), /session=signed-in-cookie/);
  ok('after a restart the site\'s cookie is back (still signed in)');
  // The bookmark is still there; clicking it opens the page.
  await win.evaluate(() => pai.browserNav('home'));
  await win.waitForTimeout(600);
  await win.waitForSelector('.bw-mark');
  await win.click('.bw-mark');
  for (let i = 0; i < 20 && !/127\.0\.0\.1/.test((await win.evaluate(() => pai.browserState())).url); i++) await win.waitForTimeout(250);
  assert.match((await win.evaluate(() => pai.browserState())).url, /127\.0\.0\.1/);
  ok('after a restart the bookmark is still there and opens the page');

  await win.evaluate(() => pai.browserSignOut());
  await win.waitForTimeout(300);
  await win.evaluate((u) => pai.browserNav('go', u), url);
  await win.waitForTimeout(1200);
  assert.doesNotMatch(await inPane(app, 'document.cookie') || '', /session=/);
  ok('Sign out of everything removed it');
  await app.close();
  server.close();
  console.log(`all browser checks passed (screenshots in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
