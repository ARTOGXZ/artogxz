'use strict';
// Spoken heads-ups never talk over each other (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/voice-overlap.e2e.js
// 1. A sentence in the computer's voice (the natural voice failed, as while it loads again after
//    being unused) waits until the natural-voice sentences queued before it have played.
// 2. Several heads-ups at once (back at the computer) play one after another.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-overlap-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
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
    // 1. One natural-voice sentence (1.2 s of tone), then one in the computer's voice.
    const r = await win.evaluate(async () => {
      const rate = 24000; const n = Math.round(rate * 1.2);
      const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf);
      const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 10) * 3000, true);
      let systemAt = null;
      speechSynthesis.speak = (u) => { systemAt = performance.now(); setTimeout(() => u.onend && u.onend(), 50); };
      speaker.begin();
      const gen = speaker.gen;
      const t0 = performance.now();
      const q = await speaker.play({ wav: buf }, 'first sentence', gen);
      await speaker.play({ system: true }, 'second sentence', gen);
      return { queued: Boolean(q), waitedMs: Math.round(systemAt - t0) };
    });
    assert.ok(r.queued, 'the natural-voice sentence was queued');
    assert.ok(r.waitedMs >= 1100, `the computer's voice started ${r.waitedMs} ms after the 1.2 s sentence was queued`);
    ok(`the computer's voice waits for the natural-voice sentence before it (${r.waitedMs} ms for 1.2 s of audio)`);

    // 2. Three heads-ups at once: each is spoken whole, one after another.
    await win.evaluate(() => {
      speaker.stop();
      window.heard = [];
      speaker.synth = async () => ({ system: true });
      speechSynthesis.speak = (u) => { window.heard.push({ text: u.text, at: performance.now() }); setTimeout(() => u.onend && u.onend(), 300); };
    });
    // Sent by the main process the way it sends them on return (main.js sayHeadsUp).
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      for (const [k, t] of [['welcome', 'Welcome back.'], ['calendar', 'Your meeting starts soon.'], ['remind', 'Call Sam.']]) w.webContents.send('headsup', { key: k, kind: k, title: k, body: '', said: t, speak: true });
    });
    await win.waitForTimeout(3000);
    const said = await win.evaluate(() => window.heard);
    assert.deepStrictEqual(said.map((x) => x.text), ['Welcome back.', 'Your meeting starts soon.', 'Call Sam.']);
    for (let i = 1; i < said.length; i++) assert.ok(said[i].at - said[i - 1].at >= 280, `one after another: ${JSON.stringify(said)}`);
    ok('three heads-ups at once are each spoken whole, one after another');
    assert.deepStrictEqual(errors, []);
  } finally {
    await app.close();
  }
  console.log('all voice-overlap checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
