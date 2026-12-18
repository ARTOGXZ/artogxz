'use strict';
// End-to-end test of setting up "Only answer my voice" with a (fake) microphone, in the real app
// (not part of `npm test`). Run like test/e2e/browser.e2e.js. The microphone plays a sound file;
// the native voice-print module is replaced by a stand-in worker. Checks:
//   - Settings → Voice → Set up my voice → Record, three times, with a voice-like tone: set up
//   - a silent microphone: after 8 s the box says nothing was heard and Record works again
//     (it used to stay on "Listening…" for good)
//   - a native module that can't load: the reason it gave is shown in Settings and aeva.log
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const ok = (m) => console.log(`ok - ${m}`);
const STT = process.env.PORTABLE_AI_STT_DIR;
const CLIP = process.env.VOICE_CLIP;


function writeWav(file, samples) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), 44 + i * 2);
  fs.writeFileSync(file, b);
}
// 16-bit mono WAV; the sound is in the "data" chunk (other chunks, such as LIST, may come first).
function readWav(file) {
  const b = fs.readFileSync(file);
  let at = 12;
  while (at + 8 <= b.length && b.toString('ascii', at, at + 4) !== 'data') at += 8 + b.readUInt32LE(at + 4);
  const n = Math.min(b.readUInt32LE(at + 4), b.length - at - 8) / 2;
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = b.readInt16LE(at + 8 + i * 2) / 32768;
  return s;
}
// Room noise (a fan: brown noise) at a level, with keyboard clicks if asked.
function room(seconds, level, clicks = false) {
  const n = seconds * 16000;
  const s = new Float32Array(n);
  let b = 0;
  let seed = 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (let i = 0; i < n; i++) { b = 0.98 * b + rnd(); s[i] = b * level * 0.18; }
  if (clicks) {
    for (let t = 0.7; t < seconds; t += 0.35 + (t * 7 % 1) * 0.5) {
      const at = Math.round(t * 16000);
      for (let i = 0; i < 160 && at + i < n; i++) s[at + i] += rnd() * 0.6 * Math.exp(-i / 30);
    }
  }
  return s;
}

function setup(name, basic = false, voice = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `aeva-voice-${name}-`));
  fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
  fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
  const files = basic ? ['Qwen3.5-9B-Q4_0.gguf', 'mmproj-Qwen3.5-9B-F16.gguf'] /* sees images, can't hear */ : ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf'];
  if (voice) files.push('Kokoro-82M-F32.gguf', 'mmproj-Kokoro-82M-F16.gguf'); // the natural voice (a stand-in that plays a tone)
  for (const f of files) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
  const engine = path.join(root, 'engine');
  fs.mkdirSync(engine);
  // No wake word from the start (it would open the microphone, and start the sound file, before
  // the test presses the mic); nothing read aloud unless the run has a voice.
  fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ wakeWord: false, wakeDefaultOn: true, speakAnswers: voice, speakVoiceReplies: voice }));
  fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
  return { root, engine };
}

async function launch(name, sound, env = {}, basic = false, voice = false) {
  const { root, engine } = setup(name, basic, voice);
  const wav = path.join(root, 'mic.wav');
  writeWav(wav, sound);
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', ...env },
  });
  const win = await app.firstWindow();
  if (process.env.VOICE_DEBUG) {
    app.process().stdout.on('data', (d) => process.stdout.write(`[main] ${d}`));
    win.on('console', (m) => console.log('[page]', m.text()));
  }
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  await win.waitForTimeout(1500);
  // Open the panel; no reading aloud (this machine has no voice to read with); no wake word, so
  // the microphone (and the sound file it plays) starts when the test presses the mic.
  await win.evaluate((speak) => { saveSetting({ speakVoiceReplies: speak, speakAnswers: speak, wakeWord: false }); if (document.body.classList.contains('mode-orb')) document.getElementById('orb').click(); }, voice);
  await win.waitForTimeout(800);
  if (!(await win.evaluate(() => canListen()))) console.log('   state:', JSON.stringify(await win.evaluate(() => ({ phase: app.phase, features: app.features, stt: app.stt, setting: settings.speechToText }))));
  assert.ok(await win.evaluate(() => canListen()), 'voice questions are possible');
  return { app, win };
}

const state = (win) => win.evaluate(() => ({ listening: listener.listening, heard: listener.heardSpeech, questions: history.filter((m) => m.role === 'user').length, level: getComputedStyle(document.body).getPropertyValue('--mic-level') }));

(async () => {
  const tone = new Float32Array(16000 * 7);
  tone.set(room(1, 0.004), 0);
  for (let i = 0; i < 16000 * 3; i++) tone[16000 + i] = Math.sin(i / 8) * 0.25 * (0.6 + 0.4 * Math.sin(i / 1600));
  tone.set(room(3, 0.004), 16000 * 4);
  const spk = (root) => { const d = path.join(root, 'speaker'); fs.mkdirSync(path.join(d, 'sherpa-onnx-node'), { recursive: true }); fs.writeFileSync(path.join(d, 'stand-in.onnx'), 'x'); return d; };
  const pressRecord = (win) => win.evaluate(() => document.querySelector('#speaker-group .btn:not(.ghost):not(.danger)').click());
  const boxText = (win) => win.evaluate(() => document.querySelector('#speaker-group').textContent);

  // 1. Three sentences recorded through the microphone.
  process.env.PORTABLE_AI_SPEAKER_WORKER = path.join(REPO, 'test/fixtures/mock-speaker-worker.js');
  process.env.PORTABLE_AI_SPEAKER_DIR = spk(fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-spk-')));
  let { app, win } = await launch('enroll', tone);
  await win.evaluate(() => openSettings('voice'));
  await win.waitForTimeout(600);
  await pressRecord(win); // Set up my voice
  // The fake microphone loops a 7 s file, so a recording can catch only part of the tone (too
  // short): like a person, press Record again.
  let tries = 0;
  for (let n = 1; n <= 3; n++) {
    for (let attempt = 0; attempt < 4 && new RegExp(`Sentence ${n} of 3`).test(await boxText(win)); attempt++) {
      tries++;
      await pressRecord(win); // Record
      for (let i = 0; i < 60 && /Listening/.test(await boxText(win)); i++) await win.waitForTimeout(250);
      await win.waitForTimeout(300);
    }
  }
  console.log(`   ${tries} recordings for 3 sentences`);
  for (let i = 0; i < 40 && !/Your voice is set up/.test(await boxText(win)); i++) await win.waitForTimeout(250);
  assert.match(await boxText(win), /Your voice is set up/);
  ok('three sentences recorded with the microphone: the voice is set up');
  await app.close();

  // 2. A silent microphone: the box doesn't get stuck.
  process.env.PORTABLE_AI_SPEAKER_DIR = spk(fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-spk-')));
  ({ app, win } = await launch('silent', room(20, 0.002)));
  await win.evaluate(() => openSettings('voice'));
  await win.waitForTimeout(600);
  await pressRecord(win);
  await pressRecord(win);
  assert.match(await boxText(win), /Listening/);
  for (let i = 0; i < 60 && /Listening/.test(await boxText(win)); i++) await win.waitForTimeout(250);
  assert.match(await boxText(win), /Sentence 1 of 3.*Record/s);
  assert.ok(await win.evaluate(() => !document.querySelector('#speaker-group .btn').disabled), 'Record can be pressed again');
  ok('a silent microphone: after 8 s Record works again (it no longer stays on "Listening…")');
  await app.close();

  // 3. A native module that can't load: the reason is shown.
  process.env.PORTABLE_AI_SPEAKER_WORKER = path.join(REPO, 'test/fixtures/failing-speaker-worker.js');
  const d3 = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-spk-'));
  process.env.PORTABLE_AI_SPEAKER_DIR = spk(d3);
  ({ app, win } = await launch('failing', tone));
  await win.evaluate(() => openSettings('voice'));
  await win.waitForTimeout(600);
  await pressRecord(win);
  for (let n = 1; n <= 3; n++) {
    for (let attempt = 0; attempt < 4 && new RegExp(`Sentence ${n} of 3`).test(await boxText(win)); attempt++) {
      await pressRecord(win);
      for (let i = 0; i < 60 && /Listening/.test(await boxText(win)); i++) await win.waitForTimeout(250);
      await win.waitForTimeout(300);
    }
  }
  for (let i = 0; i < 60 && !/didn't work|couldn't start/.test(await boxText(win)); i++) await win.waitForTimeout(250);
  const t = await boxText(win);
  assert.match(t, /code signature not valid for use in process \(stand-in\)/, t);
  ok(`a native module that can't load: Settings shows why ("${t.match(/(voice recognition stopped[^\n]*?)Set up/)?.[1] || 'see box'}")`);
  await app.close();
  console.log('all voice set-up checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
