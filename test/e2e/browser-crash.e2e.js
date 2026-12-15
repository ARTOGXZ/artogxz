'use strict';
// The browser pane's page stops (its process crashed or was ended, for example by macOS when
// memory is short) and the pane is then resized or the page reloaded: Electron's device emulation
// crashed the whole app on the user's Mac (EnableDeviceEmulation, null pointer, SIGSEGV). Aeva
// must keep running (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/browser-crash.e2e.js
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-browsercrash-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, speakAnswers: false, speechToText: true, conversation: false }));
const ok = (m) => console.log(`ok - ${m}`);

(async () => {
  const app = await _electron.launch({ executablePath: path.join(REPO, 'node_modules/electron/dist/electron'), args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' } });
  let exited = null;
  app.process().on('exit', (c, s) => { exited = `${c} ${s}`; });
  const win = await app.firstWindow();
  try {
    for (let i = 0; i < 120; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(250); }
    await win.evaluate(() => { openPanelAndFocus(); pai.browserToggle(true); });
    await win.waitForTimeout(2500);
    // the page's renderer stops; then the pane is resized (as the window sends browser:bounds)
    await app.evaluate(({ webContents }) => { const all = webContents.getAllWebContents(); const page = all.find((w) => /duckduckgo|data:|about:/.test(w.getURL()) && w.getType() !== 'window') || all.find((w) => !w.getURL().startsWith('file:')); page.forcefullyCrashRenderer(); return page.getURL(); });
    await new Promise((r) => setTimeout(r, 1500));
    for (let i = 0; i < 5; i++) {
      await app.evaluate(({ ipcMain }, w) => ipcMain.emit('browser:bounds', {}, { x: 10, y: 50, width: w, height: 500 }), 500 + i * 40).catch((e) => console.log('eval err', e.message));
      await new Promise((r) => setTimeout(r, 300));
    }
    await app.evaluate(({ webContents }) => { const page = webContents.getAllWebContents().find((w) => !w.getURL().startsWith('file:')); if (page) page.reload(); }).catch(() => {});
    for (let i = 0; i < 5; i++) {
      await app.evaluate(({ ipcMain }, w) => ipcMain.emit('browser:bounds', {}, { x: 10, y: 50, width: w, height: 500 }), 520 + i * 40).catch((e) => console.log('eval err', e.message));
      await new Promise((r) => setTimeout(r, 100));
    }
    await new Promise((r) => setTimeout(r, 2000));
    assert.strictEqual(exited, null, `Aeva ended: ${exited}`);
    const log = fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'aeva.log'), 'utf8');
    assert.match(log, /\[browser\] the page stopped/);
    console.log('ok - the browser page stopped, then the pane was resized 10 times and the page reloaded: Aeva keeps running');
    console.log('all browser-crash checks passed');
  } finally { await app.close().catch(() => {}); }
})().catch((e) => { console.error(e); process.exit(1); });
