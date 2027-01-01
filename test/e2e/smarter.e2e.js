'use strict';
// End-to-end test of "try again" and of the message about a smaller model, in the real app (not
// part of `npm test`):  NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/smarter.e2e.js
// Checks: with Keep it cool on and the 12B on the drive, Aeva says why she runs E4B and the button
// switches to the 12B; "Try again. You know." asks the previous question again (and looks at the
// screen again for a screen question).
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-smarter-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf', 'gemma-4-12B-it-Q4_0.gguf', 'mmproj-gemma-4-12B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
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
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, coolMode: true, screenAccess: 'allow' }));
  const { app, win } = await launch();
  try {
    const model = () => win.evaluate(() => app.plan && app.plan.model.name);
    assert.strictEqual(await model(), 'Gemma 4 E4B');
    let note = '';
    for (let i = 0; i < 20 && !note; i++) { note = await win.evaluate(() => { const t = [...document.querySelectorAll('.toast.offer')].pop(); return t ? t.textContent : ''; }); if (!note) await win.waitForTimeout(250); }
    assert.match(note, /You're on Gemma 4 E4B because Keep it cool is on\. Gemma 4 12B understands questions and screenshots better on this computer\. You can use it and stay in Keep it cool \(cooler, but slower\), or turn Keep it cool off \(fastest, warmest\)\.Gemma 4 12B, stay coolTurn it offNot now/, note);
    ok('with Keep it cool on, Aeva says why she runs E4B');
    await win.evaluate(() => [...document.querySelectorAll('.toast.offer .btn')].find((b) => b.textContent === 'Gemma 4 12B, stay cool').click());
    for (let i = 0; i < 60; i++) { if (await win.evaluate(() => app.phase === 'ready' && app.plan.model.name === 'Gemma 4 12B')) break; await win.waitForTimeout(500); }
    assert.strictEqual(await model(), 'Gemma 4 12B');
    assert.strictEqual(await win.evaluate(() => settings.coolMode), true, 'Keep it cool stays on');
    ok('"Gemma 4 12B, stay cool" runs the 12B with Keep it cool still on');
    await win.waitForTimeout(1500);
    await win.evaluate(() => openPanelAndFocus());

    let r = await ask(win, "What's on my screen?");
    const looked = /Looked at your screen/.test(r.userChips);
    r = await ask(win, 'Try again. You know.');
    // What the model got (the stand-in shows it): the note, then the previous question as the last words.
    assert.match(r.text, /\[The user asked you to try again\.[^\]]*\]\s*What's on my screen\?(\*\*|\]\])/, r.text);
    if (looked) assert.match(r.userChips, /Looked at your screen/, 'looked at the screen again');
    ok(`"Try again. You know." asks the previous question again${looked ? ', and looks at the screen again' : ''}`);
    r = await ask(win, 'try again tomorrow');
    assert.doesNotMatch(r.text, /asked you to try again/);
    ok('"try again tomorrow" is an ordinary question');
    // The model's work in the last hour, shown in Settings → This device (lib/modelwork.js).
    let work = '';
    for (let i = 0; i < 40 && !/answering you/.test(work); i++) { work = await win.evaluate(() => (app.thermal && app.thermal.work) || ''); if (!/answering you/.test(work)) await win.waitForTimeout(500); }
    assert.match(work, /^In the last hour the model worked [\d.]+ (s|min): .*answering you [\d.]+ (s|min) \(\d+ times\)/, work);
    ok(`the model's work is measured: "${work}"`);
  } finally {
    await app.close();
  }
  console.log('all smarter checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
