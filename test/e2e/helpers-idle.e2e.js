'use strict';
// End-to-end: the helper models (the natural voice, Kokoro; the note search, nomic-embed) are
// unloaded after a while unused (PORTABLE_AI_HELPER_IDLE_MS, 10 minutes normally; 4 s here),
// and load again when needed: Aeva speaks, or a question is compared with the skills.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..');
const catalog = require(path.join(REPO, 'app', 'catalog.json'));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-helpers-e2e-'));
const models = path.join(root, 'Aeva System', 'models');
fs.mkdirSync(models, { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf', catalog.voice.file, catalog.voice.mmproj, catalog.embed.file]) fs.writeFileSync(path.join(models, f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, webSearch: false }));
const ok = (m) => console.log(`ok - ${m}`);
const running = (file) => execFileSync('ps', ['-eo', 'args']).toString().split('\n').some((l) => /mock-llama-server\.js/.test(l) && l.includes(root) && l.includes(file));

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', PORTABLE_AI_HELPER_IDLE_MS: '4000', PORTABLE_AI_SELFTEST_ONLY: 'memory' },
  });
  const win = await app.firstWindow();
  const until = async (fn, ms = 30000) => { for (let i = 0; i < ms / 250; i++) { if (await fn()) return true; await win.waitForTimeout(250); } return false; };
  assert.ok(await until(() => win.evaluate(() => typeof app !== 'undefined' && app.phase === 'ready').catch(() => false)), 'ready');
  assert.ok(await until(() => running(catalog.voice.file) && running(catalog.embed.file)), 'both helpers started with Aeva');
  ok('the natural voice and the note search model start with Aeva');
  const st = await win.evaluate(() => pai.selfTest({}));
  const m = st.results.find((x) => x.id === 'memory');
  console.log(`   ${m.detail}`);
  assert.ok(m.ok, m.detail);
  assert.match(m.detail, /^\d+ (MB|\.\d GB|GB) in all: chat model \d+ MB, natural voice \d+ MB, note search \d+ MB, voice recognition not loaded, Aeva's windows and browser \d+ MB\. Computer: [\d.]+ GB, about [\d.]+ GB available; compact conversation memory on$/);
  ok('the self-test shows what each part uses and the computer\'s free memory');

  assert.ok(await until(() => !running(catalog.voice.file) && !running(catalog.embed.file), 20000), 'both unloaded when idle');
  assert.ok(running('gemma-4-E4B-it-Q4_0.gguf'), 'the chat model stays');
  assert.strictEqual(await win.evaluate(() => Boolean(app.voice && app.voice.asleep)), true);
  ok('unused for a while: both unloaded; the chat model stays');

  const r = await win.evaluate(() => pai.speak('Hello there.', 'af_heart', 1));
  assert.ok(r && r.wav && !r.fallback, `spoke with the natural voice: ${JSON.stringify(r && { fallback: r.fallback, error: r.error })}`);
  assert.ok(running(catalog.voice.file));
  ok('Aeva speaks: the natural voice loads again (not the computer\'s voice)');

  await win.evaluate(() => openPanelAndFocus());
  await win.evaluate(() => { document.querySelector('#input').value = 'hi'; send(); });
  assert.ok(await until(() => running(catalog.embed.file), 20000), 'note search loaded again for a question');
  ok('a question compared with the skills: the note search model loads again');
  await app.close();
  console.log('all helper-model checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
