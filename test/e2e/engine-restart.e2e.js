'use strict';
// End-to-end: the AI engine stops by itself (killed here) while Aeva is ready. Aeva starts it
// again once without the Retry button, and answers; a second crash within 10 minutes shows the
// error instead of restarting in a loop. Run like the other e2e tests (xvfb-run, NODE_PATH).
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-engine-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, webSearch: false }));
const ok = (m) => console.log(`ok - ${m}`);

// The chat model's stand-in (not the note-search or voice ones): it was given the Gemma file.
function killChatEngine() {
  const out = execFileSync('ps', ['-eo', 'pid,args']).toString().split('\n');
  const line = out.find((l) => /mock-llama-server\.js/.test(l) && /gemma-4-E4B-it-Q4_0\.gguf/.test(l) && l.includes(root));
  assert.ok(line, 'the engine process is running');
  process.kill(Number(line.trim().split(/\s+/)[0]), 'SIGKILL');
}

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  const win = await app.firstWindow();
  const phase = () => win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '');
  const waitPhase = async (want, ms = 40000) => { for (let i = 0; i < ms / 250 && (await phase()) !== want; i++) await win.waitForTimeout(250); return phase(); };
  assert.strictEqual(await waitPhase('ready'), 'ready');
  assert.deepStrictEqual(await win.evaluate(() => app.plan.compact), { on: true, why: '' });
  ok('compact conversation memory is on by default');

  killChatEngine();
  for (let i = 0; i < 40 && (await phase()) === 'ready'; i++) await win.waitForTimeout(100);
  assert.strictEqual(await waitPhase('ready'), 'ready', 'started again by itself');
  await win.evaluate(() => openPanelAndFocus());
  await win.evaluate(() => { document.querySelector('#input').value = 'hello there'; send(); });
  for (let i = 0; i < 80 && await win.evaluate(() => Boolean(current)); i++) await win.waitForTimeout(250);
  const text = await win.evaluate(() => { const m = history[history.length - 1]; return m && m.display ? m.display.text : ''; });
  assert.match(text, /You said: \*\*hello there\*\*/);
  ok('the engine stopped by itself: Aeva started it again and answers, no Retry needed');

  killChatEngine();
  assert.strictEqual(await waitPhase('error', 10000), 'error');
  ok('a second crash within 10 minutes shows the error (no restart loop)');
  await app.close();

  // An engine that refuses the 8-bit cache: started again without it, and Settings says why.
  const app2 = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', MOCK_REFUSE_COMPACT: '1' },
  });
  const win2 = await app2.firstWindow();
  for (let i = 0; i < 160 && (await win2.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '')) !== 'ready'; i++) await win2.waitForTimeout(250);
  const c = await win2.evaluate(() => app.plan.compact);
  assert.strictEqual(c.on, false);
  assert.match(c.why, /refused it: .*cache-type-v/);
  ok('an engine that refuses compact memory starts without it, and says why');
  assert.strictEqual((await win2.evaluate(() => app.plan.lookup)).on, true, 'the word lookup is on by default');
  await app2.close();

  // An engine without the word lookup: started again without it (compact memory kept), and Settings says why.
  const app3 = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', MOCK_REFUSE_LOOKUP: '1' },
  });
  const win3 = await app3.firstWindow();
  for (let i = 0; i < 160 && (await win3.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '')) !== 'ready'; i++) await win3.waitForTimeout(250);
  const l = await win3.evaluate(() => ({ lookup: app.plan.lookup, compact: app.plan.compact }));
  assert.strictEqual(l.lookup.on, false);
  assert.match(l.lookup.why, /refused it: .*ngram-mod/);
  assert.strictEqual(l.compact.on, true, 'compact memory kept');
  ok('an engine that refuses the word lookup starts without it, keeps compact memory, and says why');
  await app3.close();
  console.log('all engine-restart checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
