'use strict';
// If Aeva's window page stops (a crash, or macOS ending it), Aeva logs why and loads it again:
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/page-crash.e2e.js
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-crash-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, speakAnswers: false, speechToText: true, conversation: false }));
const ok = (m) => console.log(`ok - ${m}`);


(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  const ready = async (w) => { for (let i = 0; i < 120; i++) { if (await w.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') return true; await w.waitForTimeout(250); } return false; };
  try {
    const win = await app.firstWindow();
    assert.ok(await ready(win));
    // The panel open with the browser pane, as when the strip is clicked.
    await win.evaluate(() => openPanelAndFocus());
    await win.waitForTimeout(600);
    await win.click('#browser-tab');
    await win.waitForTimeout(1500);
    const wide = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds().width);
    assert.ok(wide > 700, `the browser opened (${wide} px)`);
    ok('clicking the browser strip opens the browser');

    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
    // Playwright treats a crashed page as gone for good, so the page is checked through Electron.
    const js = (code) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(c), code);
    let phase = '';
    for (let i = 0; i < 120 && phase !== 'ready'; i++) { await new Promise((r) => setTimeout(r, 250)); phase = await js('typeof app !== "undefined" && app.phase').catch(() => ''); }
    assert.strictEqual(phase, 'ready', 'the page loaded again');
    const b = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { visible: w.isVisible(), ...w.getBounds() }; });
    assert.ok(b.visible && b.width < 120, `back to the orb: ${JSON.stringify(b)}`);
    const log = fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'aeva.log'), 'utf8');
    assert.match(log, /\[window\] Aeva's page stopped: \w+/);
    assert.match(log, /\[window\] the page was loaded again/);
    ok('a page that stops is logged with the reason, Aeva goes back to the orb and loads the page again');

    await js('openPanelAndFocus(); document.querySelector("#input").value = "still here?"; send(); true');
    let t = '';
    for (let i = 0; i < 80 && !/You said/.test(t); i++) { await new Promise((r) => setTimeout(r, 250)); t = await js('(() => { const m = history[history.length - 1]; return m && m.display ? m.display.text : ""; })()'); }
    assert.match(t, /You said: \*\*still here\?\*\*/);
    ok('after it loads again, Aeva answers');

    // The graphics helper (GPU process) crashing again and again, as on the user's Mac when the
    // browser opened: Aeva keeps running (Chromium would otherwise end the app after a few) and logs it.
    assert.ok(await app.evaluate(({ app: a }) => a.commandLine.hasSwitch('disable-gpu-process-crash-limit')));
    for (let i = 0; i < 4; i++) {
      await app.evaluate(({ BrowserWindow }) => { const w = new BrowserWindow({ show: false }); w.loadURL('chrome://gpucrash').catch(() => {}); setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, 1500); });
      await new Promise((r) => setTimeout(r, 2500));
    }
    const alive = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible())).catch(() => false);
    assert.ok(alive, 'Aeva is still running after 4 graphics helper crashes');
    const log2 = fs.readFileSync(path.join(root, 'Aeva System', 'data', 'logs', 'aeva.log'), 'utf8');
    const gpu = (log2.match(/\[process\] GPU[^\n]*stopped/g) || []).length;
    assert.ok(gpu >= 1, `the GPU crashes are logged (${gpu})`);
    ok(`after the graphics helper crashed 4 times, Aeva is still running; ${gpu} crashes logged`);
  } finally {
    await app.close();
  }
  console.log('all page-crash checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
