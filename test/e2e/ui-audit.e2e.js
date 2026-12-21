'use strict';
// UI checks from the audit: every Settings page renders real text (no "[object …]"), and a sheet
// reopened while the previous one is still closing stays open.
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/ui-audit.e2e.js
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-ui-e2e-'));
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
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  try {
    for (let i = 0; i < 120; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(250); }
    await win.evaluate(() => { openPanelAndFocus(); document.body.classList.remove('motion-reduced', 'motion-off'); });
    await win.waitForTimeout(500);
    const pages = await win.evaluate(() => [...document.querySelectorAll('#sheet-settings .page')].map((p) => p.dataset.page));
    const bad = [];
    for (const p of pages) {
      await win.evaluate((pg) => openSettings(pg), p);
      await win.waitForTimeout(600);
      const text = await win.evaluate(() => document.querySelector('#sheet-settings .page.current').innerText);
      if (/\[object \w+\]|undefined|NaN/.test(text)) bad.push(`${p}: ${text.match(/.{0,40}(\[object \w+\]|undefined|NaN).{0,20}/)[0]}`);
    }
    assert.deepStrictEqual(bad, []);
    ok(`all ${pages.length} Settings pages show real text (no "[object …]", "undefined" or "NaN")`);

    // Closing animates for about 0.2 s; a sheet opened in that time must stay open.
    const stays = await win.evaluate(async () => {
      if (!animated()) return 'animations are off here';
      closeSheets();
      await new Promise((r) => setTimeout(r, 40));
      await openSettings('voice');
      await new Promise((r) => setTimeout(r, 400));
      return !document.querySelector('#sheet-settings').hidden;
    });
    assert.ok(stays === true || stays === 'animations are off here', String(stays));
    ok(stays === true ? 'Settings reopened while closing stay open' : `sheet reopen check skipped: ${stays}`);
    // Background opacity: 100% is a solid panel; lower makes only the background see-through.
    await win.evaluate(() => closeSheets());
    const look = () => win.evaluate(() => {
      const bg = getComputedStyle(document.querySelector('#panel')).backgroundColor;
      const m = bg.match(/rgba?\(([^)]+)\)/)[1].split(',').map((x) => Number(x.trim()));
      return { alpha: m.length > 3 ? m[3] : 1 };
    });
    const winOpacity = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getOpacity());
    await win.evaluate(() => saveSetting({ opacity: 1 }));
    await win.waitForTimeout(300);
    assert.deepStrictEqual([(await look()).alpha, await winOpacity()], [1, 1], 'at 100% the panel is solid');
    await win.evaluate(() => saveSetting({ opacity: 0.7 }));
    await win.waitForTimeout(300);
    const half = await look();
    assert.ok(Math.abs(half.alpha - 0.7) < 0.01, `at 70% the background is 70% (${half.alpha})`);
    assert.strictEqual(await winOpacity(), 1, 'the window (and its text) stays fully opaque');
    await win.evaluate(() => saveSetting({ opacity: 0.97 }));
    ok('background opacity: 100% is a solid panel; lower makes only the background see-through, text stays opaque');
    // Font: the 80s terminal look by default, from the bundled IBM Plex Mono (same on every computer).
    const font = () => win.evaluate(async () => {
      await document.fonts.ready;
      return { terminal: document.body.classList.contains('font-terminal'), family: getComputedStyle(document.body).fontFamily,
        loaded: document.fonts.check('13px "Aeva Terminal"') && [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Aeva Terminal' && f.status === 'loaded') };
    });
    let f = await font();
    assert.ok(f.terminal && /Aeva Terminal/.test(f.family), `terminal font by default (${f.family})`);
    assert.ok(f.loaded, 'the bundled IBM Plex Mono loads');
    await win.evaluate(() => openSettings('appearance'));
    await win.waitForTimeout(600);
    assert.strictEqual(await win.evaluate(() => document.querySelector('#set-font button.on')?.dataset.value), 'terminal');
    await win.screenshot({ path: path.join(os.tmpdir(), 'aeva-font-terminal.png') });
    await win.click('#set-font button[data-value="system"]');
    await win.waitForTimeout(400);
    f = await font();
    assert.ok(!f.terminal && !/Aeva Terminal/.test(f.family), `System puts the computer's font back (${f.family})`);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), 'utf8')).font, 'system', 'the choice is saved');
    await win.screenshot({ path: path.join(os.tmpdir(), 'aeva-font-system.png') });
    await win.evaluate(() => saveSetting({ font: 'nonsense' }));
    await win.waitForTimeout(300);
    assert.strictEqual(await win.evaluate(() => settings.font), 'system', 'an unknown font value is refused');
    await win.click('#set-font button[data-value="terminal"]');
    await win.waitForTimeout(400);
    assert.ok((await font()).terminal, 'choosing 80s terminal again turns it back on');
    ok('font: 80s terminal (bundled IBM Plex Mono) by default; System switches back, is saved, and bad values are refused');
    assert.deepStrictEqual(errors, []);
  } finally {
    await app.close();
  }
  console.log('all ui-audit checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
