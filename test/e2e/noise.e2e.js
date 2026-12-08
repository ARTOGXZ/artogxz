'use strict';
// End-to-end measurement of "Reduce background noise" (renderer/mic-clean-worklet.js, RNNoise) in
// the real app, through the real microphone path (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/noise.e2e.js
// Chromium's fake microphone plays a recording of real speech (test/fixtures/wake-hey-eva.wav)
// with fan-like noise mixed in, over and over. Aeva's 16 kHz frames are recorded with noise
// reduction off and on, and compared: how loud the noise is between words (the quietest 20% of
// frames) and how loud the speech is (the loudest 5%). Chromium's own noise suppression is on
// in both runs, so this measures what RNNoise adds.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-noise-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
const ok = (m) => console.log(`ok - ${m}`);

// Speech with fan noise: 1.5 s of noise, the speech (with the noise under it), 1.5 s of noise.
function noisyWav() {
  const src = fs.readFileSync(path.join(REPO, 'test/fixtures/wake-hey-eva.wav'));
  const speech = [];
  for (let i = 44; i + 1 < src.length; i += 2) speech.push(src.readInt16LE(i) / 32768);
  const rate = 16000;
  const n = speech.length + 3 * rate;
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff * 2 - 1; };
  // A fan: low rumbling noise (white noise through two low-pass steps) plus a 100 Hz hum.
  let a = 0; let b = 0;
  const fan = new Float32Array(n);
  for (let i = 0; i < n; i++) { a = a * 0.97 + rnd() * 0.03; b = b * 0.8 + a * 0.2; fan[i] = b * 6 + 0.25 * rnd() * 0.05 + 0.01 * Math.sin(2 * Math.PI * 100 * i / rate); }
  const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  const speechRms = rms(speech.filter((v) => Math.abs(v) > 0.01));
  const k = (speechRms / 4) / rms(Array.from(fan)); // the fan 12 dB below the speech
  const out = Buffer.alloc(44 + n * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + n * 2, 4); out.write('WAVE', 8); out.write('fmt ', 12);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const s = i >= 1.5 * rate && i < 1.5 * rate + speech.length ? speech[i - 1.5 * rate] : 0;
    const v = Math.max(-1, Math.min(1, s + fan[i] * k));
    out.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  const file = path.join(root, 'speech-with-fan.wav');
  fs.writeFileSync(file, out);
  return file;
}

(async () => {
  const wav = noisyWav();
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, wakeWord: false, wakeDefaultOn: true }));
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  win.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  // Records Aeva's 16 kHz frames for `secs` with noise reduction on or off.
  const record = (on, secs) => win.evaluate(async ({ on, secs }) => {
    listener.closeMic();
    await saveSetting({ noiseReduction: on });
    await listener.openMic();
    const denoising = listener.denoising;
    // Nothing else wants the microphone here (no wake word), so keep it open while recording.
    const close = listener.closeMic;
    listener.closeMic = () => {};
    const levels = [];
    const orig = listener.onFrame.bind(listener);
    listener.onFrame = (f) => { let s = 0; for (const v of f) s += v * v; levels.push(Math.sqrt(s / f.length)); orig(f); };
    await new Promise((r) => setTimeout(r, secs * 1000));
    listener.onFrame = orig;
    listener.closeMic = close;
    listener.closeMic();
    return { levels, denoising };
  }, { on, secs });
  const db = (x) => 20 * Math.log10(Math.max(x, 1e-7));
  const pct = (arr, p) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  try {
    const off = await record(false, 9);
    const on = await record(true, 9);
    assert.strictEqual(off.denoising, false);
    assert.strictEqual(on.denoising, true, 'RNNoise loaded in the audio worklet');
    assert.ok(off.levels.length > 300 && on.levels.length > 300, `frames: ${off.levels.length} / ${on.levels.length}`);
    ok('the microphone opens with RNNoise running (and without it when switched off)');
    const r = (x) => ({ noise: db(pct(x.levels, 0.2)), speech: db(pct(x.levels, 0.95)) });
    const a = r(off);
    const b = r(on);
    const noiseCut = a.noise - b.noise;
    const speechCut = a.speech - b.speech;
    for (const p of [0.5, 0.7, 0.8, 0.9, 0.95, 0.99]) console.log(`  ${Math.round(p * 100)}th percentile: off ${db(pct(off.levels, p)).toFixed(1)} dB, on ${db(pct(on.levels, p)).toFixed(1)} dB`);
    console.log(`  off: noise ${a.noise.toFixed(1)} dB, speech ${a.speech.toFixed(1)} dB (gap ${(a.speech - a.noise).toFixed(1)} dB)`);
    console.log(`  on:  noise ${b.noise.toFixed(1)} dB, speech ${b.speech.toFixed(1)} dB (gap ${(b.speech - b.noise).toFixed(1)} dB)`);
    assert.ok(noiseCut >= 10, `the fan is only ${noiseCut.toFixed(1)} dB quieter`);
    assert.ok(speechCut <= 6, `the speech lost ${speechCut.toFixed(1)} dB`);
    ok(`the fan between words is ${noiseCut.toFixed(1)} dB quieter; the speech changed by ${(-speechCut).toFixed(1)} dB`);
    // The wake word through the cleaned microphone: "Hey Eva" with the fan behind it.
    const logFile = path.join(dataDir, 'logs', 'aeva.log');
    const heard = () => (fs.existsSync(logFile) ? (fs.readFileSync(logFile, 'utf8').match(/\[wake\] heard the name/g) || []).length : 0);
    const before = heard();
    await win.evaluate(async () => { await saveSetting({ noiseReduction: true, wakeWord: true }); await listener.refresh(); });
    for (let i = 0; i < 40 && heard() === before; i++) await win.waitForTimeout(500);
    assert.ok(heard() > before, 'the wake word was heard through noise reduction');
    assert.strictEqual(await win.evaluate(() => listener.denoising), true);
    ok('"Hey Eva" with a fan behind it still wakes Aeva with noise reduction on');
  } finally {
    await app.close();
  }
  console.log('all noise checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
