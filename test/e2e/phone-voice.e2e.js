'use strict';
// Phone voice without speech-to-text, end to end in Chromium at iPhone size (not part of
// `npm test`). Run: NODE_PATH=<folder with playwright> node test/e2e/phone-voice.e2e.js
// The real phone server and page. A microphone can't be used here, so the page's own code
// turns one second of 16 kHz sound into the clip it would send, and sends it. Checks:
//   - speech-to-text off, model hears audio: the mic button is active; the recording reaches
//     the computer as a WAV clip in the question; older clips are sent as a note only
//   - neither: the mic button is shown greyed out and says why when tapped
//   - the server refuses a clip that isn't a WAV file

const { chromium } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RemoteServer } = require('../../app/lib/remote');

const ok = (m) => console.log(`ok - ${m}`);

async function serve(state) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-phone-voice-'));
  const chats = [];
  const srv = new RemoteServer({
    dataDir: dir,
    staticDir: path.join(__dirname, '..', '..', 'app', 'renderer'),
    handlers: {
      state: () => ({ name: 'Aeva', phase: 'ready', model: 'Gemma 4 E4B', mode: 'Standard', voice: { ready: false }, vault: 'none', live: {}, ...state }),
      chat: async ({ history, reply }) => { chats.push(history); reply({ type: 'delta', content: 'I heard you.' }); reply({ type: 'done' }); },
      tts: async () => ({ wav: Buffer.from('RIFF') }),
    },
  });
  const port = await srv.start(0);
  const base = `http://127.0.0.1:${port}`;
  const res = await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'iPhone', Origin: base }, body: JSON.stringify({ code: srv.currentCode().value }) });
  const [name, value] = res.headers.get('set-cookie').split(';')[0].split('=');
  return { srv, base, chats, cookie: { name, value, url: base } };
}

(async () => {
  const browser = await chromium.launch();

  // 1. Speech-to-text off, the model hears audio.
  let s = await serve({ stt: false, hearsAudio: true });
  let ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addCookies([s.cookie]);
  let page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(s.base);
  await page.waitForSelector('#btn-mic:not([hidden])');
  assert.strictEqual(await page.evaluate(() => document.getElementById('btn-mic').classList.contains('off')), false);
  ok('speech-to-text off but the model hears audio: the mic button is shown and active');

  // One second of a 440 Hz tone, at 48 kHz as a phone records it, through the page's own code.
  const sendClip = () => page.evaluate(async () => {
    const rate = 48000;
    const chunk = new Float32Array(rate);
    for (let i = 0; i < rate; i++) chunk[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate);
    const wav = wavFromPcm(await toPcm16k([chunk], rate));
    return send({ byVoice: true, audio: wav });
  });
  assert.strictEqual(await sendClip(), true);
  for (let i = 0; i < 40 && !s.chats.length; i++) await page.waitForTimeout(100);
  const q = s.chats[0][s.chats[0].length - 1];
  const clip = q.parts.find((p) => p.type === 'audio');
  assert.ok(clip, 'the question has the recording');
  const wav = Buffer.from(clip.data, 'base64');
  assert.strictEqual(wav.toString('ascii', 0, 4), 'RIFF');
  assert.strictEqual(wav.toString('ascii', 8, 12), 'WAVE');
  assert.deepStrictEqual([wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34)], [1, 16000, 16]); // mono, 16 kHz, 16-bit
  assert.strictEqual(wav.readUInt32LE(40), 32000); // one second
  assert.strictEqual(wav.length, 44 + 32000);
  await page.waitForSelector('.msg.user .doc-chip');
  assert.strictEqual(await page.textContent('.msg.user .doc-chip'), '🎤 Spoken question');
  ok(`the recording reached the computer as a WAV clip (mono, 16 kHz, 1.0 s, ${wav.length} bytes) and the chat shows "Spoken question"`);

  // A second spoken question: the first recording goes as a note only.
  await page.waitForFunction(() => !current);
  assert.strictEqual(await sendClip(), true);
  for (let i = 0; i < 40 && s.chats.length < 2; i++) await page.waitForTimeout(100);
  const h2 = s.chats[1];
  assert.strictEqual(h2[0].parts.some((p) => p.type === 'audio'), false);
  assert.ok(h2[0].parts.some((p) => p.type === 'text' && /spoken question, already answered/.test(p.text)));
  assert.ok(h2[h2.length - 1].parts.some((p) => p.type === 'audio'));
  ok('older recordings are sent as a note; only the newest question carries its recording');

  // The server refuses something that isn't a WAV clip.
  const bad = await page.evaluate(async () => (await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ history: [{ role: 'user', parts: [{ type: 'audio', data: 'AAAA' }, { type: 'text', text: 'hi' }] }] }) })).status);
  assert.strictEqual(bad, 200); // the bad part is dropped, the text still goes
  const last = s.chats[s.chats.length - 1];
  assert.strictEqual(last[0].parts.some((p) => p.type === 'audio'), false);
  ok('a clip that isn\'t a WAV file is dropped by the server');
  assert.deepStrictEqual(errors, []);
  await ctx.close();
  await s.srv.stop();

  // 2. Neither speech-to-text nor a model that hears: the button is shown and explains.
  s = await serve({ stt: false, hearsAudio: false });
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addCookies([s.cookie]);
  page = await ctx.newPage();
  await page.goto(s.base);
  await page.waitForSelector('#btn-mic:not([hidden])');
  assert.strictEqual(await page.evaluate(() => document.getElementById('btn-mic').classList.contains('off')), true);
  await page.click('#btn-mic');
  await page.waitForSelector('#mic-help:not([hidden])');
  assert.match(await page.textContent('#mic-help-body'), /Speech-to-text is off on the computer, and the model it runs now can't hear audio/);
  ok('with neither, the mic button is shown greyed out and tapping it says why and what to turn on');
  await ctx.close();
  await s.srv.stop();
  await browser.close();
  console.log('all phone voice checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
