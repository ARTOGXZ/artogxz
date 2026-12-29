'use strict';
// End-to-end checks of the audit fixes in the real app (not part of `npm test`: it needs
// Electron and a display). Run:
//   node node_modules/electron/install.js        (once)
//   NODE_PATH=<folder with playwright> xvfb-run -a node test/e2e/audit.e2e.js
// With the stand-in model (test/fixtures/mock-llama-server.js), on Linux or a Mac:
//   - "open Firefox" runs at once (a small task); Terminal and, with "Ask before small tasks",
//     Firefox wait for Confirm; Confirm runs it; Cancel doesn't
//   - "remember ...": nothing is kept in the vault until Keep; Don't keep keeps nothing
//   - the engine refuses requests without its API key (another program on this computer)
//   - orb <-> panel: every change of the window's size happens while the page is hidden

const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const electronPath = require('../helpers/electron-path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-audit-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
// Stand-ins for the commands that open an app, gtk-launch on Linux and `open -a` on a Mac: they
// write down what they were asked to start and start nothing, so no app needs to be installed.
const bin = path.join(root, 'bin');
const launched = path.join(root, 'launched.txt');
fs.mkdirSync(bin);
for (const cmd of ['gtk-launch', 'open']) fs.writeFileSync(path.join(bin, cmd), `#!/bin/sh\necho "${cmd} $*" >> "${launched}"\n`, { mode: 0o755 });
const FIREFOX = process.platform === 'darwin' ? 'open -a Firefox' : 'gtk-launch firefox';
const wasLaunched = () => (fs.existsSync(launched) ? fs.readFileSync(launched, 'utf8').trim().split('\n') : []);

const ok = (m) => console.log(`ok - ${m}`);

async function ask(win, text) {
  await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
  for (let i = 0; i < 120; i++) {
    if (await win.evaluate(() => !current)) break;
    await win.waitForTimeout(250);
  }
  await win.waitForTimeout(200);
  return win.evaluate(() => {
    const last = history[history.length - 1];
    return { text: last.display ? last.display.text : '', actions: last.actions || [], memory: last.memory || [] };
  });
}
// Presses a button in the last answer's card.
const press = (win, label) => win.evaluate((l) => {
  const msgs = [...document.querySelectorAll('.msg')];
  const b = [...msgs[msgs.length - 1].querySelectorAll('.confirm-card button')].find((x) => x.textContent.trim() === l);
  if (!b) return false;
  b.click();
  return true;
}, label);
const lastCard = (win) => win.evaluate(() => { const m = [...document.querySelectorAll('.msg')].pop(); const c = m && m.querySelector('.confirm-card'); return c ? c.textContent : ''; });

(async () => {
  const app = await _electron.launch({
    executablePath: electronPath,
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PORTABLE_AI_ROOT: root, PORTABLE_AI_TEST_NO_LAUNCH: '', MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  try {
    const win = await app.firstWindow();
    win.on('pageerror', (e) => console.log('pageerror:', e.message));
    for (let i = 0; i < 80; i++) {
      if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
      await win.waitForTimeout(500);
    }
    await win.waitForTimeout(1200);

    // ---- orb <-> panel: the window only changes size while the page is hidden ----
    await win.evaluate(() => {
      window.__sizes = [];
      let last = `${window.innerWidth}x${window.innerHeight}`;
      const check = () => {
        const now = `${window.innerWidth}x${window.innerHeight}`;
        if (now !== last) { window.__sizes.push({ size: now, hidden: document.documentElement.classList.contains('swapping'), opacity: getComputedStyle(document.documentElement).opacity }); last = now; }
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    });
    for (let i = 0; i < 3; i++) {
      await win.evaluate(() => openPanelAndFocus());
      await win.waitForTimeout(600);
      await win.evaluate(() => collapse());
      await win.waitForTimeout(600);
    }
    await win.evaluate(() => openPanelAndFocus());
    await win.waitForTimeout(800);
    const sizes = await win.evaluate(() => window.__sizes);
    assert.ok(sizes.length >= 6, `the window changed size (${sizes.length} times)`);
    assert.ok(sizes.every((s) => s.hidden && s.opacity === '0'), `every new size was first drawn hidden: ${JSON.stringify(sizes)}`);
    assert.strictEqual(await win.evaluate(() => document.documentElement.classList.contains('swapping')), false, 'shown again afterwards');
    assert.strictEqual(await win.evaluate(() => document.body.classList.contains('mode-panel')), true);
    ok(`orb <-> panel: ${sizes.length} size changes, all drawn while the page was hidden (opacity 0), then shown`);

    // ---- the engine needs its API key ----
    const ps = execFileSync('ps', ['-ww', '-eo', 'args'], { encoding: 'utf8' }).split('\n').filter((l) => /mock-llama-server\.js/.test(l) && /gemma-4-E4B/.test(l));
    const port = Number((ps[0] || '').match(/--port (\d+)/)[1]);
    for (const p of ['/slots', '/v1/models', '/props']) {
      const r = await fetch(`http://127.0.0.1:${port}${p}`);
      assert.strictEqual(r.status, 401, p);
    }
    assert.ok(!ps[0].includes('LLAMA_API_KEY') && /--cors-origins localhost/.test(ps[0]));
    ok(`the model's engine (port ${port}) refuses /slots, /v1/models and /props without the key; the key isn't on its command line`);

    // ---- small tasks run at once; Confirm when asked for, and always for risky apps ----
    let r = await ask(win, 'open Firefox');
    assert.ok(!r.actions[0].pending && r.actions[0].ok, JSON.stringify(r.actions));
    await win.waitForTimeout(300);
    assert.deepStrictEqual(wasLaunched(), [FIREFOX]);
    ok('"open Firefox": a small task the user asked for, started at once');
    r = await ask(win, 'open Terminal');
    assert.strictEqual(r.actions[0].pending, true, 'an app that runs commands always asks');
    assert.match(await lastCard(win), /Confirm this on your computer.*Open the app “Terminal”/);
    assert.ok(await press(win, 'Cancel'));
    await win.waitForTimeout(600);
    assert.deepStrictEqual(wasLaunched(), [FIREFOX], 'Cancel started nothing');
    ok('"open Terminal": waits for Confirm even with small tasks on; Cancel started nothing');
    await win.evaluate(() => pai.setSettings({ confirmSmall: true }));
    r = await ask(win, 'open Firefox');
    assert.strictEqual(r.actions[0].pending, true, JSON.stringify(r.actions));
    await win.waitForTimeout(500);
    assert.deepStrictEqual(wasLaunched(), [FIREFOX], 'nothing started yet');
    assert.match(await lastCard(win), /Confirm this on your computer.*Open the app “Firefox”/);
    assert.ok(await press(win, 'Confirm'));
    await win.waitForTimeout(800);
    assert.deepStrictEqual(wasLaunched(), [FIREFOX, FIREFOX]);
    assert.match(await lastCard(win), /✓ Done: opened Firefox/);
    r = await ask(win, 'open Gedit');
    assert.strictEqual(r.actions[0].pending, true);
    assert.ok(await press(win, 'Cancel'));
    await win.waitForTimeout(600);
    assert.deepStrictEqual(wasLaunched(), [FIREFOX, FIREFOX], 'Cancel started nothing');
    assert.match(await lastCard(win), /✗ Cancelled/);
    await win.evaluate(() => pai.setSettings({ confirmSmall: false }));
    ok('"Ask before small tasks" on: nothing ran until Confirm; Confirm started it; Cancel started nothing');

    // ---- memories wait for Keep ----
    const created = await win.evaluate(() => pai.vault('create', 'correct horse battery'));
    assert.ok(created && !created.error, JSON.stringify(created));
    await win.evaluate(() => pai.setSettings({ memoryEnabled: true }));
    await win.waitForTimeout(300);
    const facts = async () => {
      const o = await win.evaluate(() => pai.vault('overview'));
      return (o.about || []).flatMap((s) => s.facts);
    };
    assert.deepStrictEqual(await facts(), []);
    r = await ask(win, 'remember my name is Arto');
    assert.strictEqual(r.memory.length, 2);
    assert.ok(r.memory.every((m) => m.pending && m.memId), JSON.stringify(r.memory));
    assert.deepStrictEqual(await facts(), [], 'nothing kept before Keep');
    const shown = await win.evaluate(() => [...document.querySelectorAll('.msg')].pop().querySelector('.bubble').textContent);
    assert.match(shown, /To remember \(Keep below\): Name is Arto/);
    assert.match(await lastCard(win), /Keep this in your vault\?.*Remember \(Personal\): Name is Arto/);
    assert.ok(await press(win, 'Keep'));
    await win.waitForTimeout(800);
    assert.deepStrictEqual((await facts()).sort(), ['Name is Arto', 'Prefers minimal designs with lots of white space']);
    assert.match(await win.evaluate(() => [...document.querySelectorAll('.msg')].pop().querySelector('.bubble').textContent), /Remembered: Name is Arto/);
    ok('"remember …": kept in the vault only after Keep, and then labelled "Remembered"');
    await win.evaluate(() => pai.vault('forget', 'Name is Arto'));
    const before = await facts();
    r = await ask(win, 'remember my name is Arto');
    assert.ok(await press(win, 'Don\'t keep'));
    await win.waitForTimeout(600);
    assert.deepStrictEqual(await facts(), before, 'Don\'t keep: unchanged');
    assert.match(await win.evaluate(() => [...document.querySelectorAll('.msg')].pop().querySelector('.bubble').textContent), /Not remembered: Name is Arto/);
    ok('Don\'t keep: nothing was added');
    console.log('all audit checks passed');
  } finally {
    await app.close().catch(() => {});
  }
})().catch((err) => { console.error('FAILED:', err.message); process.exit(1); });
