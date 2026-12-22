'use strict';
// End-to-end test of the lag fixes (app.js calmDown, main.js warmPrompts); not part of `npm test`.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-lag-e2e-'));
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



// What made the computer lag: weather drawn for nobody, and instructions read ahead for nobody.
(async () => {
  process.env.PORTABLE_AI_HERE_MS = '1';
  const { app, win } = await launch();
  try {
    const setFocus = (on) => app.evaluate(({ BrowserWindow }, f) => { const w = BrowserWindow.getAllWindows()[0]; w.isFocused = () => f; if (f) w.emit('focus'); }, on);
    await setFocus(false);
    const log = () => { let t = ''; const walk = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, n.name); if (n.isDirectory()) { if (n.name !== 'models') walk(p); } else if (n.name === 'aeva.log') t += fs.readFileSync(p, 'utf8'); } }; walk(root); return t; };
    const running = () => win.evaluate(() => { const d = document.createElement('div'); d.className = 'fx-heat'; document.querySelector('#panel').append(d); const s = getComputedStyle(d).animationPlayState; d.remove(); return s; });

    await win.evaluate(() => { document.hasFocus = () => true; window.dispatchEvent(new Event('focus')); });
    assert.strictEqual(await running(), 'running');
    await win.evaluate(() => window.dispatchEvent(new Event('blur')));
    assert.strictEqual(await running(), 'paused');
    await win.evaluate(() => window.dispatchEvent(new Event('pointermove')));
    assert.strictEqual(await running(), 'running');
    ok('the weather stands still when the user goes to another app, and moves again when they are back');

    await win.waitForTimeout(15000); // the read-ahead comes 12 s after the start
    assert.match(log(), /\[engine\] ready/, 'the log is read');
    assert.doesNotMatch(log(), /instructions ahead/, 'nothing read ahead while the user is elsewhere');
    await setFocus(true);
    for (let i = 0; i < 40 && !/read the decision instructions ahead/.test(log()); i++) await win.waitForTimeout(250);
    assert.match(log(), /read the decision instructions ahead/);
    ok('instructions are read ahead only once the user is at the window');
  } finally { await app.close(); }
  fs.rmSync(root, { recursive: true, force: true });
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
