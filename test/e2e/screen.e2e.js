'use strict';
// End-to-end test of looking at the screen (lib/screenaccess.js); not part of `npm test`.
// Run like test/e2e/browser.e2e.js:
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/screen.e2e.js
// Checks: she asks on a card and takes no picture before Allow; Don't allow is kept to; she can ask
// by herself (screen_read); Always allow is saved; Never and the emergency stop hold; the guide
// asks too; no picture is written anywhere.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-screen-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false }));
const ok = (m) => console.log(`ok - ${m}`);
const allFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? allFiles(path.join(dir, d.name)) : [path.join(dir, d.name)]));

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, PORTABLE_AI_TEST_NO_LAUNCH: '1', MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', MOCK_SITUATION: '1', PORTABLE_AI_TEST_IDLE_STATE: 'active', PORTABLE_AI_TEST_GUIDE_SHOT: '1' },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  try {
    for (let i = 0; i < 120; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(250); }
    await win.evaluate(() => { window.looks = 0; pai.onChat((e) => { if (e.type === 'screen') window.looks++; }); openPanelAndFocus(); });
    await win.waitForTimeout(500);
    const start = (t) => win.evaluate((q) => { document.querySelector('#input').value = q; send(); }, t);
    const done = async () => { for (let i = 0; i < 150; i++) { if (await win.evaluate(() => !current)) break; await win.waitForTimeout(100); } return win.evaluate(() => history[history.length - 1].display.text); };
    const card = async () => { await win.waitForSelector('.screen-ask', { timeout: 10000 }); return win.evaluate(() => ({ text: document.querySelector('.screen-ask').textContent, buttons: [...document.querySelectorAll('.screen-ask button')].map((b) => b.textContent) })); };
    const press = (label) => win.evaluate((l) => [...document.querySelectorAll('.screen-ask button')].find((b) => b.textContent === l).click(), label);
    const cards = () => win.evaluate(() => document.querySelectorAll('.screen-ask').length);
    const looks = () => win.evaluate(() => window.looks);

    await start("what's on my screen");
    let c = await card();
    assert.match(c.text, /May I look at your screen\?.*stays on this computer/);
    assert.deepStrictEqual(c.buttons, ['Allow once', 'Always allow', "Don't allow"]);
    await win.waitForTimeout(600);
    assert.strictEqual(await looks(), 0, 'no picture before the press');
    if (process.env.AEVA_SHOT) await win.screenshot({ path: process.env.AEVA_SHOT });
    await press("Don't allow");
    assert.match(await done(), /^OK, I didn't look at your screen/);
    assert.deepStrictEqual([await looks(), await cards()], [0, 0]);
    ok('a question about the screen asks first; "Don\'t allow": no picture, and the model is told');

    await start("what's on my screen");
    await card(); await press('Allow once');
    assert.match(await done(), /parts: [^)]*image/);
    assert.strictEqual(await looks(), 1);
    ok('"Allow once": one picture, given to the model');

    await start('reply to the message');
    await card(); await press("Don't allow");
    assert.match(await done(), /OK, I didn't look at your screen/);
    assert.strictEqual(await looks(), 1);
    await start('reply to the message');
    await card(); await press('Always allow');
    assert.match(await done(), /Here's a reply to Priya:\s+Yes, 4 works\. \u2039do action/);
    assert.strictEqual(await looks(), 2);
    assert.strictEqual(await win.evaluate(() => settings.screenAccess), 'allow');
    ok('she asks by herself when a question needs the screen, and "Always allow" is saved');

    await start('reply to the message');
    assert.match(await done(), /Here's a reply to Priya:\s+Yes, 4 works\. \u2039do action/);
    assert.deepStrictEqual([await looks(), await cards()], [3, 0]);
    ok('with "Always allow" she looks without a card');

    await start('is the total on my screen right?');
    assert.match(await done(), /^No\. The amounts add up to 14,250, but the total shown is 14,350: 100 too much\./);
    await start('what is the matter with the chart on my screen?');
    assert.match(await done(), /parts: [^)]*image/);
    assert.strictEqual(await looks(), 5);
    ok('a total is added up by the app; other questions get the usual answer');

    await win.evaluate(() => pai.safety('stop'));
    await start("what's on my screen");
    assert.match(await done(), /couldn't: Aeva is stopped/);
    await win.evaluate(() => pai.safety('resume'));
    await win.evaluate(() => saveSetting({ screenAccess: 'off' }));
    await start("what's on my screen");
    assert.match(await done(), /couldn't: the user has turned off looking/);
    await start('guide me through exporting a PDF');
    assert.match(await done(), /can't guide you now: the user has turned off/);
    assert.deepStrictEqual([await looks(), await cards()], [5, 0]);
    ok('stopped, or "Never": no look, no card, and no guide');

    await win.evaluate(() => saveSetting({ screenAccess: 'ask' }));
    await start('guide me through exporting a PDF');
    c = await card();
    assert.match(c.text, /at each step, until the guide ends/);
    await press("Don't allow");
    assert.match(await done(), /OK, I won't look/);
    assert.strictEqual(await win.evaluate(() => pai.guide('state').then((s) => s.active)), false);
    ok('the guide asks before its first look');

    // Stopped while the card waits: the card goes, and a late press does nothing.
    await start("what's on my screen");
    await card();
    await win.evaluate(() => pai.safety('stop'));
    await win.waitForFunction(() => !current);
    assert.deepStrictEqual([await looks(), await cards()], [5, 0]);
    await win.evaluate(() => pai.safety('resume'));
    ok('the emergency stop takes a waiting card away');

    const events = await win.evaluate(() => pai.safety('state').then((s) => s.events.map((e) => e.kind)));
    assert.strictEqual(events.filter((k) => k === 'looked').length, 5, events.join());
    assert.strictEqual(events.filter((k) => k === 'screenNo').length, 3, events.join());
    const files = allFiles(dataDir);
    for (const f of files.filter((x) => fs.lstatSync(x).isFile() && fs.statSync(x).size < 20e6)) assert.ok(!/data:image\/jpeg;base64/.test(fs.readFileSync(f, 'latin1')), f);
    assert.deepStrictEqual(files.filter((f) => /\.(png|jpe?g|webp)$/i.test(f)), []);
    ok('each look is listed in Settings → Safety; no picture is written to the drive');
    assert.deepStrictEqual(errors, []);
  } finally {
    await app.close();
  }
  console.log('all screen checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
