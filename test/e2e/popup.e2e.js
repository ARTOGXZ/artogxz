'use strict';
// End-to-end test of pop-up windows in the browser pane (lib/browser.js setUpPopup); not part of `npm test`.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-popup-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const project = path.join(root, 'shop');
const sh = (...a) => execFileSync('git', a, { cwd: project }).toString();
fs.mkdirSync(path.join(project, 'src'), { recursive: true });
fs.writeFileSync(path.join(project, 'src/cart.js'), 'function cartTotal(items) {\n  return items.reduce((n, x) => n + x.price, 0);\n}\n');
fs.writeFileSync(path.join(project, 'big.js'), Array.from({ length: 600 }, (_, i) => `const row${i} = [${i}, ${i * 37}, ${i * 91}, 0.${i}5]; // values`).join('\n'));
fs.writeFileSync(path.join(project, '.env'), 'PASSWORD=hunter2hunter2\n');
sh('init', '-q', '-b', 'main'); sh('config', 'user.name', 'Test'); sh('config', 'user.email', 'test@example.com'); sh('config', 'commit.gpgsign', 'false');
sh('add', 'src', 'big.js'); sh('commit', '-qm', 'First version');
const dataDir = path.join(root, 'Aeva System', 'data');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ gitFolder: project, hideIp: false, factCheck: false, webSearch: false }));

const ok = (m) => console.log(`ok - ${m}`);

async function launch() {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  await win.waitForTimeout(1200);
  await win.evaluate(() => openPanelAndFocus());
  await win.waitForTimeout(400);
  return { app, win };
}



const http = require('http');
// A site that signs in the way Figma does: a small window, which reports to the page that opened it.
const PAGES = {
  '/': `<title>Shop</title><h1>Shop</h1><p id="who">signed out</p>
    <button id="in" onclick="window.open('/sso','','width=600,height=600')">Continue</button>
    <button id="blank" onclick="const w=window.open('','x','width=500,height=500');w.location='/sso'">Empty first</button>
    <button id="many" onclick="for(let i=0;i<6;i++)window.open('/stay?'+i,'','width=500,height=500')">Many</button>
    <a id="tab" href="/other" target="_blank">Other</a><button id="dirty" onclick="window.onbeforeunload=(e)=>{e.preventDefault();return 'x'}">Edit</button>
    <script>addEventListener('message',(e)=>{if(e.origin===location.origin)document.getElementById('who').textContent=e.data})</script>`,
  '/sso': `<title>Pretend this is a bank</title><button id="yes" onclick="document.cookie='user=sam;path=/';opener.postMessage('hello sam',location.origin);window.close()">Yes</button>`,
  '/stay': '<title>Stay</title>stay', '/other': '<title>Other</title>other page',
};
(async () => {
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(PAGES[q.url.split('?')[0]] || ''); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${srv.address().port}/`;
  const { app, win } = await launch();
  try {
    await win.evaluate(() => pai.browserToggle(true));
    const until = async (f, what) => { for (let i = 0; i < 50; i++) { if (await f()) return; await win.waitForTimeout(120); } assert.fail(what); };
    const go = (u) => win.evaluate((x) => pai.browserNav('go', x), u);
    await until(async () => { await go(site); await win.waitForTimeout(300); return app.evaluate(({ webContents }, u) => { const w = webContents.getAllWebContents().find((x) => x.getURL() === u); if (w) global.pg = w; return Boolean(w); }, site); }, 'the page opens');
    const page = (js) => app.evaluate((_e, c) => global.pg.executeJavaScript(c, true), js);
    const popups = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().startsWith('http')).map((w) => ({ url: new URL(w.webContents.getURL()).pathname, title: w.getTitle(), child: Boolean(w.getParentWindow()), top: w.isAlwaysOnTop() })));
    const inPopup = (js) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('http')).webContents.executeJavaScript(c, true).catch(() => null), js);

    for (const id of ['in', 'blank']) {
      await page(`document.getElementById('who').textContent='signed out';document.getElementById('${id}').click()`);
      await until(async () => (await popups()).length === 1, `${id}: a window opens`);
      await win.waitForTimeout(300);
      const [p] = await popups();
      assert.strictEqual(p.url, '/sso');
      assert.strictEqual(p.title, 'Not secure: 127.0.0.1', 'the site\'s address is the title, whatever the page calls itself');
      assert.ok(p.child && p.top, 'above Aeva\'s window');
      assert.deepStrictEqual(JSON.parse(await inPopup('JSON.stringify([typeof require, typeof pai, typeof process])')), ['undefined', 'undefined', 'undefined'], 'nothing of the app in it');
      assert.strictEqual(await page('location.pathname'), '/', 'the page stays');
      await inPopup("document.getElementById('yes').click()");
      await until(async () => (await page("document.getElementById('who').textContent")) === 'hello sam', `${id}: the page hears of the sign-in`);
      await until(async () => !(await popups()).length, 'and the window closes');
      assert.match(await page('document.cookie'), /user=sam/);
    }
    ok('a sign-in window opens, reports back to the page and closes (also one that starts empty); its title is the site\'s address');

    await page("document.getElementById('many').click()");
    await win.waitForTimeout(1200);
    assert.ok((await popups()).length <= 2, 'at most two');
    await win.evaluate(() => pai.browserToggle(false));
    await until(async () => !(await popups()).length, 'closed with the browser');
    ok('a page can\'t open many windows, and they close with the browser');

    await win.evaluate(() => pai.browserToggle(true));
    await go(site); await win.waitForTimeout(700);
    await page("document.getElementById('tab').click()");
    await until(async () => (await page('location.pathname')) === '/other', 'a new-tab link opens in the pane');
    assert.strictEqual((await popups()).length, 0);
    ok('a link to a new tab still opens in the pane');

    await go(site); await win.waitForTimeout(700);
    await app.evaluate(({ dialog }) => { global.asked = 0; global.answer = 1; dialog.showMessageBoxSync = () => { global.asked++; return global.answer; }; });
    const box = JSON.parse(await page("(()=>{const r=document.getElementById('dirty').getBoundingClientRect();return JSON.stringify([r.x+r.width/2,r.y+r.height/2])})()"));
    await page("document.getElementById('dirty').click()");
    await app.evaluate((_e, [x, y]) => { for (const type of ['mouseDown', 'mouseUp']) global.pg.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 }); }, box);
    await go(`${site}other`); await win.waitForTimeout(700);
    assert.strictEqual(await page('location.pathname'), '/', 'Stay stays');
    assert.strictEqual(await app.evaluate(() => global.asked), 1);
    await app.evaluate(() => { global.answer = 0; });
    await go(`${site}other`);
    await until(async () => (await page('location.pathname')) === '/other', 'Leave leaves');
    ok('a page with unsaved changes asks before it is left');
  } finally { await app.close(); srv.close(); }
  fs.rmSync(root, { recursive: true, force: true });
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
