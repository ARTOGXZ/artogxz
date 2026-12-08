'use strict';
// End-to-end test of how a spoken question is put together, and of talking over Aeva, in the
// real app (not part of `npm test`). Speech-to-text is a stand-in (PORTABLE_AI_TEST_STT): a piece
// of a second or more says the question, a shorter one says "You know." as Parakeet does for a
// breath. Run:
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/voice-pieces.e2e.js
// Checks: a quiet last piece (a breath) is left out; a loud last piece that only says a filler
// is dropped; a real last phrase is kept; talking over her is logged with its levels and the
// answer is marked; when no question follows, a Continue offer appears and works.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-pieces-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
const ok = (m) => console.log(`ok - ${m}`);

(async () => {
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, speakAnswers: false }));
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '40', PORTABLE_AI_TEST_STT: 'How can I improve the designs?|You know.' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  await win.waitForTimeout(1500);
  await win.evaluate(() => openPanelAndFocus());
  const idle = async () => { for (let i = 0; i < 120; i++) { if (await win.evaluate(() => !current)) return; await win.waitForTimeout(250); } };
  // A question in two pieces: 1.5 s of speech, then a last piece of `tailAmp` loudness and `tailSecs`.
  const speak = (tailAmp, tailSecs) => win.evaluate(({ a, s }) => {
    app.stt = { ...app.stt, available: true, kind: 'accurate' };
    const tone = (secs, amp) => Float32Array.from({ length: Math.round(secs * 16000) }, (_, i) => Math.sin(i / 8) * amp);
    const first = tone(1.5, 0.3);
    const tail = tone(s, a);
    const all = new Float32Array(first.length + tail.length); all.set(first); all.set(tail, first.length);
    const info = { source: 'button', parts: [pai.transcribe(Array.from(first))] };
    listener.h.onQuestion(all, { ...info, seconds: all.length / 16000, tail });
  }, { a: tailAmp, s: tailSecs });
  const lastUser = () => win.evaluate(() => [...history].reverse().find((m) => m.role === 'user').display.text);
  try {
    await speak(0.02, 0.6); // a breath: much quieter than the voice
    await win.waitForTimeout(800); await idle();
    assert.strictEqual(await lastUser(), 'How can I improve the designs?');
    ok('a quiet last piece (a breath) is left out: no "You know." at the end');
    await speak(0.3, 0.6); // loud, but all it says is a filler
    await win.waitForTimeout(800); await idle();
    assert.strictEqual(await lastUser(), 'How can I improve the designs?');
    ok('a last piece that only says "You know." is dropped');
    await speak(0.3, 1.2); // a real last phrase
    await win.waitForTimeout(800); await idle();
    assert.strictEqual(await lastUser(), 'How can I improve the designs? How can I improve the designs?');
    ok('a real last phrase is kept');

    // Talking over her: an answer is being written, the barge-in fires, nothing follows.
    await win.evaluate(() => { document.querySelector('#input').value = 'tell me a long story'; send(); });
    await win.waitForTimeout(150);
    await win.evaluate(() => listener.h.onBargeIn({ rms: 0.041, th: 0.03, out: 0.05, coupling: 0.2, floor: 0.004 }));
    await idle();
    await win.evaluate(() => listener.h.onNoSpeech({ source: 'interrupt' }));
    await win.waitForTimeout(300);
    const offer = await win.evaluate(() => { const t = [...document.querySelectorAll('.toast.offer')].pop(); return t ? t.textContent : ''; });
    assert.match(offer, /I stopped because I heard a sound while speaking, but no question followed\.ContinueDismiss/);
    const meta = await win.evaluate(() => [...document.querySelectorAll('.msg.assistant')].pop().textContent);
    assert.match(meta, /Stopped: you talked over me/, meta);
    ok('a false start shows Continue, and the answer says "Stopped: you talked over me"');
    await win.evaluate(() => [...document.querySelectorAll('.toast.offer .btn')].find((b) => b.textContent === 'Continue').click());
    await win.waitForTimeout(500); await idle();
    assert.strictEqual(await lastUser(), 'Please continue your previous answer from where you were stopped.');
    ok('Continue asks her to go on');
    await win.waitForTimeout(500);
    const log = fs.readFileSync(path.join(dataDir, 'logs', 'aeva.log'), 'utf8');
    assert.match(log, /\[voice\] talked over: stopped her, mic 0\.041 needed 0\.030 her voice 0\.050 coupling 0\.200 room 0\.004/);
    assert.match(log, /\[voice\] talked over, but no speech followed/);
    ok('aeva.log records each time talking over her stopped an answer, with the sound levels');
  } finally {
    await app.close();
  }
  console.log('all voice-piece checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
