'use strict';
// Voice questions in the real app, with a fake microphone that plays a sound file (not part of
// `npm test`: it needs Electron, a display and the speech-to-text model). Run:
//   PORTABLE_AI_STT_DIR=<Moonshine tiny or Parakeet folder> VOICE_CLIP=<16 kHz mono WAV of a spoken question> \
//   NODE_PATH=<folder with playwright> xvfb-run -a node test/e2e/voice.e2e.js
// Run A, the microphone hears only room noise and keyboard clicks:
//   - pressing the mic and saying nothing sends nothing, and it stops listening by itself
//   - the mic button pressed before anything was said stops listening (it used to send)
//   - stopping Aeva's voice doesn't start listening for a reply
// Run B, it hears a spoken question (VOICE_CLIP) in a quiet room:
//   - the question is sent once, with only the speech in it (not 30 s), and written down
//   - listening after the answer: what the model ignores (<ignore/>) leaves no trace
// Run C, Basic mode (the model can't hear): the written-down words are sent as the question.

const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const ok = (m) => console.log(`ok - ${m}`);
const STT = process.env.PORTABLE_AI_STT_DIR;
const CLIP = process.env.VOICE_CLIP;
if (!STT || !CLIP) { console.log('skipped: set PORTABLE_AI_STT_DIR and VOICE_CLIP'); process.exit(0); }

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
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', PORTABLE_AI_STT_DIR: STT, ...env },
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
  // ---------- run A: room noise and keyboard clicks, nobody talking ----------
  let { app, win } = await launch('noise', room(12, 0.05, true));
  try {
    await win.evaluate(() => toggleMic());
    let maxLevel = 0;
    let s = null;
    for (let i = 0; i < 60; i++) {
      await win.waitForTimeout(250);
      s = await state(win);
      maxLevel = Math.max(maxLevel, Number(s.level) || 0);
      if (!s.listening) break;
    }
    assert.strictEqual(s.listening, false, 'it stopped listening by itself');
    assert.strictEqual(s.questions, 0, 'nothing was sent');
    assert.ok(maxLevel > 0, 'the level meter moved while listening');
    ok(`noise only: stopped listening by itself, nothing sent (the meter moved, up to ${maxLevel.toFixed(2)})`);

    // The mic button before anything was said: stops listening, sends nothing.
    await win.evaluate(() => toggleMic());
    await win.waitForTimeout(1500);
    assert.strictEqual((await state(win)).listening, true);
    await win.evaluate(() => toggleMic());
    await win.waitForTimeout(800);
    s = await state(win);
    assert.deepStrictEqual([s.listening, s.questions], [false, 0]);
    ok('the mic button before anything was said stops listening and sends nothing');

    // Conversation mode waiting for Aeva to finish speaking; the stop-voice button: no listening.
    await win.evaluate(() => { document.body.classList.add('speaking'); afterSpeech(() => listenFor('conversation')); });
    await win.waitForTimeout(500);
    await win.evaluate(() => document.getElementById('btn-hush').click());
    await win.waitForTimeout(1500);
    assert.strictEqual((await state(win)).listening, false);
    ok('stopping her voice does not start listening for a reply');
  } finally {
    await app.close();
  }

  // ---------- run B: a spoken question in a quiet room ----------
  const clip = readWav(CLIP);
  const sound = new Float32Array(16000 * 2 + clip.length + 16000 * 8);
  sound.set(room(2, 0.004), 0);
  sound.set(clip, 16000 * 2);
  sound.set(room(8, 0.004), 16000 * 2 + clip.length);
  ({ app, win } = await launch('speech', sound, { MOCK_FOLLOW_IGNORE: '1' }));
  try {
    if (process.env.VOICE_TRACE) await win.evaluate(() => { window.__trace = []; const h = listener.h.onLevel; listener.h.onLevel = (r, th, heard) => { const v = listener.capture && listener.capture.vad; window.__trace.push([r, th, v ? v.voice : 0, v ? v.sinceStrong : 0, v ? v.silenceMs : 0]); h(r, th, heard); }; });
    await win.evaluate(() => toggleMic());
    let s = null;
    for (let i = 0; i < 80; i++) {
      await win.waitForTimeout(250);
      s = await state(win);
      if (process.env.VOICE_DEBUG) console.log('  ', i * 250, JSON.stringify(s), JSON.stringify(await win.evaluate(() => ({ open: listener.open, ctx: listener.ctx && listener.ctx.state, ring: listener.ring.total, chunks: listener.capture && listener.capture.chunks.length, pending: listener.capture && listener.capture.pending, th: listener.capture && listener.capture.vad && listener.capture.vad.threshold(), last: listener.capture && listener.capture.chunks.length ? PaiListen.rmsOf(listener.capture.chunks[listener.capture.chunks.length - 1]) : null }))), await win.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ')));
      if (s.questions > 0 && (await win.evaluate(() => !current))) break;
    }
    const q = await win.evaluate(() => {
      const u = history.filter((m) => m.role === 'user');
      const a = history[history.length - 1];
      return { n: u.length, shown: u[0] && u[0].display && u[0].display.text, answer: a && a.role === 'assistant' ? (a.display ? a.display.text : a.parts[0].text) : '' };
    });
    assert.strictEqual(q.n, 1, 'sent once');
    // The accurate speech-to-text (Parakeet): only its words are sent. The fast one (Moonshine):
    // the recording too, and its length shows only the speech was sent (not 30 s).
    const fast = await win.evaluate(() => (app.stt && app.stt.kind) === 'fast');
    const secs = Number((q.answer.match(/audio: ([\d.]+) s/) || [])[1]);
    if (fast) assert.ok(secs > clip.length / 16000 && secs < clip.length / 16000 + 3, `the recording is the question, not 30 s (${secs} s)`);
    else assert.ok(!secs && q.shown && q.shown.split(/\s+/).length >= 2, `the words were sent, without the recording ("${q.shown}")`);
    console.log(`   written down: "${q.shown}"`);
    if (process.env.VOICE_TRACE) fs.writeFileSync(process.env.VOICE_TRACE, JSON.stringify(await win.evaluate(() => window.__trace)));
    if (process.env.VOICE_DEBUG) console.log('   timing:', await win.evaluate(() => JSON.stringify({ vt: voiceTiming, last: window.lastVoiceTiming, hasLog: typeof pai.voiceLog, svr: settings.speakVoiceReplies, sa: settings.speakAnswers, fn: typeof logVoiceTiming, src: String(pai.onChat).length })));
    const t = await win.evaluate(() => window.lastVoiceTiming);
    assert.ok(t && t.sent >= 0, 'the timing was measured');
    console.log(`   after the speaker stopped: recording closed ${Math.round(t.closed)} ms, sent ${Math.round(t.sent)} ms, written down ${Math.round(t.written)} ms, first words ${Math.round(t.words)} ms (stand-in model)`);
    assert.ok(t.written != null && t.written <= t.sent + 1, 'written down (and checked) before it was sent');
    ok(fast ? `a spoken question was sent once (${secs} s of audio for a ${(clip.length / 16000).toFixed(1)} s question) and written down` : 'a spoken question was sent once, as the written-down words');

    // Listening after the answer picks up the same sound again (the file loops); the model is
    // told it was picked up without a button and ignores it here: nothing is added.
    await win.evaluate(() => listenFor('conversation'));
    for (let i = 0; i < 80; i++) {
      await win.waitForTimeout(250);
      if (!(await win.evaluate(() => listener.listening || Boolean(current) || document.body.classList.contains('transcribing')))) break;
    }
    await win.waitForTimeout(500);
    const n = await win.evaluate(() => history.length);
    assert.strictEqual(n, 2, 'nothing added for the ignored follow-up');
    ok('a follow-up the model ignores (not meant for Aeva) leaves no trace');
  } finally {
    await app.close();
  }
  // ---------- run C: a model that can't hear (Qwen3.5 9B): the written-down words are the question ----------
  ({ app, win } = await launch('basic', sound, {}, true));
  try {
    assert.strictEqual(await win.evaluate(() => Boolean(app.features && app.features.voice)), false, 'this model can\'t hear');
    await win.evaluate(() => toggleMic());
    for (let i = 0; i < 80; i++) {
      await win.waitForTimeout(250);
      if ((await state(win)).questions > 0 && (await win.evaluate(() => !current))) break;
    }
    const q = await win.evaluate(() => history.filter((m) => m.role === 'user').map((m) => m.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ')));
    assert.strictEqual(q.length, 1, 'sent once');
    assert.ok(q[0].trim().split(/\s+/).length >= 2, `words were written down: "${q[0]}"`);
    console.log(`   the question sent: "${q[0]}"`);
    ok('a model that can\'t hear (Qwen3.5 9B): the speech-to-text words were sent as the question, once');
  } finally {
    await app.close();
  }
  // ---------- run D: talking over her ----------
  // The question, then (while she gives a long answer) the same voice again: she ducks, stops,
  // and the new question tells the model what the user heard of the answer.
  const sound2 = new Float32Array(16000 * 1 + clip.length + 16000 * 4 + clip.length + 16000 * 10);
  sound2.set(room(1, 0.004), 0);
  sound2.set(clip, 16000);
  sound2.set(room(4, 0.004), 16000 + clip.length);
  sound2.set(clip, 16000 * 5 + clip.length);
  sound2.set(room(10, 0.004), 16000 * 5 + clip.length * 2);
  ({ app, win } = await launch('interrupt', sound2, { MOCK_TTS_REAL: '1', MOCK_LONG_VOICE: '1' }, false, true));
  try {
    for (let i = 0; i < 40 && !(await win.evaluate(() => app.voice && app.voice.ready)); i++) await win.waitForTimeout(250);
    await win.evaluate(() => {
      window.__ducks = 0;
      const d = speaker.duck.bind(speaker);
      speaker.duck = (on) => { if (on) window.__ducks++; d(on); };
    });
    await win.evaluate(() => toggleMic());
    let r = null;
    for (let i = 0; i < 120; i++) {
      await win.waitForTimeout(250);
      r = await win.evaluate(() => ({ users: history.filter((m) => m.role === 'user').length, busy: Boolean(current), speaking: document.body.classList.contains('speaking') }));
      if (r.users >= 2 && !r.busy) break;
    }
    const got = await win.evaluate(() => ({
      notes: history.filter((m) => m.role === 'user').map((m) => m.parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ')),
      answers: history.filter((m) => m.role === 'assistant').map((m) => (m.display ? m.display.text : m.parts[0].text)),
      ducks: window.__ducks,
      timing: window.lastVoiceTiming,
    }));
    assert.strictEqual(got.notes.length, 2, `two questions: the first and the one that interrupted (${JSON.stringify(r)})`);
    assert.match(got.notes[1], /interrupted your previous answer/);
    const heard = (got.notes[1].match(/heard it up to: "([^"]*)"/) || [])[1] || '';
    assert.ok(heard && !/sentence number 9/.test(heard), `only what was spoken before the interruption: "${heard}"`);
    assert.match(got.answers[1], /you stopped me after/);
    assert.ok(got.ducks >= 1, 'her voice dipped first');
    console.log(`   the model was told the user heard: "${heard.slice(-70)}"`);
    console.log(`   first answer: first sound ${Math.round(got.timing.sound || -1)} ms after the speaker stopped (stand-in model and voice)`);
    ok('talking over her: her voice dipped, she stopped, and the model knew what had been heard');
  } finally {
    await app.close();
  }
  console.log('all voice checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
