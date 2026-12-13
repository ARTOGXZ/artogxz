'use strict';
// End-to-end test of Settings locked with the Aeva password (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/settings-lock.e2e.js
// Checks: with the vault locked, opening Settings shows the password screen; changes to the setup
// are refused by the app (not only hidden); the read-aloud button still works; chatting works;
// after the password, Settings open and changes go through; turning the lock off.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-setlock-e2e-'));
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
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', MOCK_SITUATION: '1', PORTABLE_AI_TEST_FRONT_APP: 'Figma' },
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
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, remoteAccess: true, remotePort: 18000 + Math.floor(Math.random() * 1000) }));
  const { app, win } = await launch();
  const PW = 'correct horse battery';
  const S = () => win.evaluate(() => pai.getSettings());
  try {
    assert.ok(!(await win.evaluate((pw) => pai.vault('create', pw), PW)).error);
    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(500);
    ok('a vault password is set up and locked');

    await win.evaluate(() => openSettings('device'));
    await win.waitForTimeout(600);
    const shown = await win.evaluate(() => ({ settings: !document.querySelector('#sheet-settings').hidden, vault: !document.querySelector('#sheet-vault').hidden, text: document.querySelector('#sheet-vault').textContent }));
    assert.strictEqual(shown.settings, false, 'Settings did not open');
    assert.ok(shown.vault && /Settings are locked/.test(shown.text) && /Anyone can still chat with Aeva/.test(shown.text), JSON.stringify(shown));
    ok('opening Settings shows "Settings are locked" with the password field');

    const before = await S();
    await win.evaluate(() => pai.setSettings({ coolMode: true, webSearch: true, speakAnswers: !settings.speakAnswers }));
    const after = await S();
    assert.strictEqual(after.coolMode, before.coolMode, 'Keep it cool unchanged');
    assert.strictEqual(after.webSearch, before.webSearch, 'web search unchanged');
    assert.strictEqual(after.speakAnswers, !before.speakAnswers, 'the read-aloud button still works');
    const code = await win.evaluate(() => pai.remote('info'));
    assert.ok(code && code.locked && !code.code, `the phone pairing code is not given: ${JSON.stringify(code).slice(0, 120)}`);
    const model = await win.evaluate(() => pai.useModel(null));
    assert.ok(model && model.locked, 'the model cannot be changed');
    ok('while locked, the app refuses setup changes (settings, pairing code, model); read aloud still works');

    await win.evaluate(() => closeSheets());
    await win.waitForTimeout(400);
    const r = await ask(win, 'hello while settings are locked');
    assert.match(r.text, /You said: \*\*hello while settings are locked\*\*/);
    ok('chatting works without the password');

    await win.evaluate(() => openSettings('device'));
    await win.waitForTimeout(500);
    await win.evaluate((pw) => pai.vault('unlock', pw), PW);
    let opened = false;
    for (let i = 0; i < 20 && !opened; i++) { opened = await win.evaluate(() => !document.querySelector('#sheet-settings').hidden); if (!opened) await win.waitForTimeout(250); }
    assert.ok(opened, 'Settings opened after the password');
    await win.evaluate(() => pai.setSettings({ coolMode: true }));
    assert.strictEqual((await S()).coolMode, true);
    assert.ok((await win.evaluate(() => pai.remote('info'))).code, 'the pairing code is shown now');
    ok('after the password, Settings open where asked and changes go through');

    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(800);
    assert.strictEqual(await win.evaluate(() => document.querySelector('#sheet-settings').hidden), true, 'Settings closed when the vault locked');
    ok('Settings close when the vault locks');

    // The general settings stay open while locked: the list shows only them, with Unlock and Quit.
    const errs = [];
    win.on('pageerror', (e) => errs.push(e.message));
    await win.evaluate(() => openSettings());
    await win.waitForTimeout(600);
    const view = await win.evaluate(() => {
      const sheet = document.querySelector('#sheet-settings');
      const visible = (sel) => [...sheet.querySelectorAll(sel)].filter((x) => x.offsetParent).map((x) => x.textContent.trim());
      return { open: !sheet.hidden, limited: sheet.classList.contains('limited'), rows: visible('.page.current .cell .label') };
    });
    assert.ok(view.open && view.limited, JSON.stringify(view));
    assert.deepStrictEqual(view.rows, ['Voice', 'Appearance', 'Temperature units', 'Unlock all settings…', 'Quit Aeva']);
    ok('while locked, Settings open with only the general settings, Unlock and Quit');
    await win.evaluate(() => goTo('voice'));
    await win.waitForTimeout(400);
    const voiceRows = await win.evaluate(() => [...document.querySelectorAll('#sheet-settings .page.current .cell .label')].filter((x) => x.offsetParent).map((x) => x.textContent.trim()));
    assert.ok(voiceRows.includes('Speed') && voiceRows.includes('Read every answer aloud'), voiceRows.join(', '));
    assert.ok(!voiceRows.includes('Listen for “Aeva”') && !voiceRows.includes('Write down what I say'), `locked voice options hidden: ${voiceRows.join(', ')}`);
    const b2 = await S();
    await win.evaluate(() => pai.setSettings({ voiceSpeed: 1.2, opacity: 0.9, tempUnit: 'C', motion: 'reduced', wakeWord: true, coolMode: !settings.coolMode }));
    const a2 = await S();
    assert.strictEqual(a2.voiceSpeed, 1.2); assert.strictEqual(a2.opacity, 0.9); assert.strictEqual(a2.tempUnit, 'C'); assert.strictEqual(a2.motion, 'reduced');
    assert.strictEqual(a2.wakeWord, b2.wakeWord, 'wake word unchanged'); assert.strictEqual(a2.coolMode, b2.coolMode, 'Keep it cool unchanged');
    ok('while locked, the general settings save; the others are still refused');
    await win.evaluate(() => { goBack(); document.querySelector('#btn-unlock-settings').click(); });
    await win.waitForTimeout(500);
    const lockShown = await win.evaluate(() => !document.querySelector('#sheet-vault').hidden && /Settings are locked/.test(document.querySelector('#sheet-vault').textContent));
    assert.ok(lockShown, 'Unlock all settings shows the password screen');
    assert.deepStrictEqual(errs, []);
    ok('Unlock all settings asks for the password; no page errors');
    await win.evaluate(() => closeSheets());
    await win.waitForTimeout(300);

    // Quit is in Settings, which are locked: the lock screen offers it, without the password.
    await win.evaluate(() => { settingsAfterUnlock = 'device'; openVault(); });
    await win.waitForTimeout(300);
    assert.ok(await win.evaluate(() => { const b = document.querySelector('#lock-quit'); return Boolean(b && b.offsetParent && /Quit Aeva/.test(b.textContent)); }), 'Quit Aeva on the lock screen');
    const closed = new Promise((r) => app.process().once('exit', r));
    await win.evaluate(() => document.querySelector('#lock-quit').click()).catch(() => {});
    await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error('Aeva did not quit')), 15000))]);
    ok('while locked, the lock screen has Quit Aeva, and it quits without the password');
  } finally {
    await app.close().catch(() => {});
  }
  console.log('all settings-lock checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
