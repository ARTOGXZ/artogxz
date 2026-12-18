'use strict';
// End-to-end test of "Free the memory when unused" (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/freememory.e2e.js
// With a short idle time for the test: the model's engine is unloaded after it (its process ends,
// the header says so), the next question loads it again first and is answered, and with "Never"
// it stays loaded.
const { _electron } = require('playwright');
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-freemem-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false }));

const ok = (m) => console.log(`ok - ${m}`);
// The main model's engine (not the note search one): it is started with --jinja.
const engines = () => execFileSync('ps', ['-axww', '-o', 'command='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n')
  .filter((c) => /mock-llama-server\.js /.test(c) && c.includes(' --jinja') && c.includes(root) && !c.startsWith('/bin/sh')).length;

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', PORTABLE_AI_FREE_AFTER_MS: '2500', PORTABLE_AI_FREE_CHECK_MS: '400' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  try {
    for (let i = 0; i < 80; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(500); }
    await win.evaluate(() => openPanelAndFocus());
    assert.strictEqual(engines(), 1, 'loaded');
    let asleep = false;
    for (let i = 0; i < 40 && !asleep; i++) { asleep = await win.evaluate(() => Boolean(app.engineAsleep)); if (!asleep) await win.waitForTimeout(250); }
    assert.ok(asleep, 'unloaded after the idle time');
    await win.waitForTimeout(500);
    assert.strictEqual(engines(), 0, 'the engine process ended');
    assert.match(await win.evaluate(() => document.querySelector('#mode-line').textContent), /unloaded to free memory/);
    assert.strictEqual(await win.evaluate(() => app.phase), 'ready', 'Aeva stays ready');
    ok('unused for the idle time: the model is unloaded (its process ends), the header says so');

    const statuses = [];
    await win.exposeFunction('noteStatus', (s) => statuses.push(s));
    await win.evaluate(() => pai.onChat((ev) => { if (ev.type === 'status') window.noteStatus(ev.message); }));
    await win.evaluate(() => { document.querySelector('#input').value = 'hello after a nap'; send(); });
    for (let i = 0; i < 120; i++) { if (await win.evaluate(() => !current)) break; await win.waitForTimeout(250); }
    const last = await win.evaluate(() => { const m = history[history.length - 1]; return m && m.display ? m.display.text : `NONE: ${document.querySelector('#toasts').textContent}`; });
    assert.match(last, /You said: \*\*hello after a nap\*\*/);
    assert.ok(statuses.some((s) => /Loading Gemma 4 E4B again \(it was unloaded to free memory\)/.test(s)), statuses.join(' | '));
    assert.strictEqual(engines(), 1);
    assert.strictEqual(await win.evaluate(() => Boolean(app.engineAsleep)), false);
    ok('the next question loads it again first ("Loading … again") and is answered');

    // Unloaded again; typing a question (not sent yet) loads it.
    for (let i = 0, off = false; i < 60 && !off; i++) { off = await win.evaluate(() => Boolean(app.engineAsleep)); if (!off) await win.waitForTimeout(250); }
    assert.strictEqual(engines(), 0, 'unloaded again');
    await win.evaluate(() => { const i = document.querySelector('#input'); i.value = 'h'; i.dispatchEvent(new Event('input', { bubbles: true })); });
    for (let i = 0, on = false; i < 40 && !on; i++) { on = await win.evaluate(() => !app.engineAsleep); if (!on) await win.waitForTimeout(100); }
    assert.strictEqual(engines(), 1, 'typing loaded it');
    ok('typing a question loads it before the question is sent');

    await win.evaluate(() => saveSetting({ freeMemoryMinutes: 0 }));
    await win.waitForTimeout(4000);
    assert.strictEqual(engines(), 1, 'still loaded with "Never"');
    assert.strictEqual(await win.evaluate(() => Boolean(app.engineAsleep)), false);
    ok('"Never" keeps it loaded');
  } finally {
    await app.close();
  }
  console.log('all free-memory checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
