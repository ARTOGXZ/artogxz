'use strict';
// End-to-end test of the lock screen (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/lock.e2e.js
// Typing the password at the lock screen counts as being back. Checks: while the screen is
// locked, the "when I'm back" reminder and the welcome are held; after the unlock they come.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-lock-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');

const ok = (m) => console.log(`ok - ${m}`);

async function launch() {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', MOCK_SITUATION: '1', PORTABLE_AI_TEST_FRONT_APP: 'Figma', PORTABLE_AI_TEST_BACK: path.join(root, 'back-now'), PORTABLE_AI_TEST_IDLE_STATE: process.env.LOCK_STATE || 'unknown' },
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

async function ask(win, text) {
  await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
  for (let i = 0; i < 120; i++) {
    if (await win.evaluate(() => !current)) break;
    await win.waitForTimeout(250);
  }
  return win.evaluate(() => {
    const last = history[history.length - 1];
    const user = history[history.length - 2];
    return { text: last.display ? last.display.text : '', actions: last.actions || [], userChips: [...document.querySelectorAll('.msg.user')].pop().textContent, screen: Boolean(user && user.screen) };
  });
}

(async () => {
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, wakeWord: false, wakeDefaultOn: true }));
  const { app, win } = await launch();
  const logFile = path.join(dataDir, 'logs', 'aeva.log');
  const log = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '');
  const reminderShown = () => win.evaluate(() => document.body.textContent.includes('Reminder: call Sam'));
  try {
    // This test machine can't report a locked screen ('idle'), so the lock comes only from the
    // lock and unlock events here (PORTABLE_AI_TEST_IDLE_STATE 'unknown'). With LOCK_STATE=locked
    // the run checks the system's own report instead: then the unlock event alone isn't enough.
    const r = await ask(win, "remind me to call Sam when I'm back");
    assert.match(r.text, /I'll remind you to call Sam when you're back/);
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('lock-screen'));
    fs.writeFileSync(path.join(root, 'back-now'), '1'); // back, at the lock screen
    for (let i = 0; i < 40 && !/back at the lock screen: the welcome waits for the unlock/.test(log()); i++) await win.waitForTimeout(250);
    assert.match(log(), /back at the lock screen: the welcome waits for the unlock/);
    // Locked: nothing said or shown, also after the 5-second checks.
    await win.waitForTimeout(6000);
    assert.strictEqual(await reminderShown(), false, 'nothing while locked');
    assert.ok(!/remind.*when you are back.*fired|\[heads-up\] welcome\n/.test(log()));
    ok('back at the lock screen: the reminder and the welcome are held');
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('unlock-screen'));
    let shown = false;
    for (let i = 0; i < 40 && !shown; i++) { shown = await reminderShown(); if (!shown) await win.waitForTimeout(250); }
    assert.ok(shown, 'the reminder came after the unlock');
    ok('after the unlock: "Welcome back. Reminder: call Sam."');
  } finally {
    await app.close();
  }
  console.log('all lock-screen checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
