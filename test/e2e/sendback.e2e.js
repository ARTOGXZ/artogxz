'use strict';
// End-to-end test of "Send to back" (main.js applyLevel); not part of `npm test`.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-back-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false }));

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


// The windows on the screen, front to back, as macOS has them: [{ pid, layer }] (no titles read).
const windows = () => JSON.parse(execFileSync('osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics');
  const l = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0)));
  JSON.stringify(l.map((w) => ({ pid: w.kCGWindowOwnerPID, layer: w.kCGWindowLayer })))`]).toString());

(async () => {
  let { app, win } = await launch();
  const mac = process.platform === 'darwin';
  try {
    const pid = await app.evaluate(() => process.pid);
    const layer = () => (windows().find((w) => w.pid === pid) || {}).layer;
    const until = async (f, what) => { for (let i = 0; i < 30; i++) { if (await f()) return; await win.waitForTimeout(150); } assert.fail(what); };
    const onTop = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop());
    const native = (what) => app.evaluate(({ BrowserWindow }, w) => { BrowserWindow.getAllWindows()[0].emit(w); }, what);
    if (mac) assert.ok(layer() > 0, 'floats above other windows at first');
    assert.strictEqual(await win.getAttribute('#btn-back', 'aria-pressed'), 'false');

    await win.click('#btn-back');
    if (mac) await until(() => layer() < 0, 'behind every normal window');
    else await until(async () => !(await onTop()), 'not on top');
    assert.strictEqual(await win.getAttribute('#btn-back', 'aria-pressed'), 'true');
    if (mac) {
      const l = windows(); const at = l.findIndex((w) => w.pid === pid);
      assert.ok(l.slice(at + 1).every((w) => w.layer < 0), 'no other app window is behind her');
    }
    ok('the button sends Aeva behind the other windows, though she was just clicked');
    if (process.env.SHOTS) await win.screenshot({ path: `${process.env.SHOTS}/back.png` });

    // Called up (the hotkey, her name, a click): in front while in use, then back again.
    await native('blur'); await native('focus');
    if (mac) await until(() => layer() > 0, 'comes up when called');
    await native('blur');
    if (mac) await until(() => layer() < 0, 'goes back when the user switches away');
    ok('she comes up when called and goes back when the user switches to another window');

    await app.close();
    ({ app, win } = await launch(false));
    const pid2 = await app.evaluate(() => process.pid);
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].emit('blur'); });
    if (mac) await until(() => (windows().find((w) => w.pid === pid2) || {}).layer < 0, 'still behind after a restart');
    assert.strictEqual(await win.getAttribute('#btn-back', 'aria-pressed'), 'true');
    ok('kept after a restart');
    await win.evaluate(() => document.querySelector('#btn-back').click());
    if (mac) await until(() => (windows().find((w) => w.pid === pid2) || {}).layer > 0, 'floats again');
    assert.strictEqual(await win.evaluate(() => document.querySelector('#set-back').checked), false);
    ok('off: she floats above other windows as before');
  } finally { await app.close().catch(() => {}); }
  fs.rmSync(root, { recursive: true, force: true });
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
