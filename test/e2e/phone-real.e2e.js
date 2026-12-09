'use strict';
// The phone page against the REAL app (not part of `npm test`): Electron runs Aeva with Phone &
// iPad on and the stand-in model; Chromium at iPhone size pairs with the code Aeva shows, asks a
// question, then sends a photo with a question, and must get an answer each time.
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/phone-real.e2e.js
const { _electron, chromium, devices } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const http = require('http');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-phone-real-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
const ok = (m) => console.log(`ok - ${m}`);
const PORT = 18000 + Math.floor(Math.random() * 1000);

// A real PNG photo (64 x 48, orange), as a phone would pick.
function png(w, h) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 255; raw[o + 1] = 164; raw[o + 2] = 46; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// A stand-in for the search service, for the background research.
const search = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<div class="result"><h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fp">Printers</a></h2><a class="result__snippet">A printer.</a></div>');
});

(async () => {
  await new Promise((r) => search.listen(0, '127.0.0.1', r));
  const photo = path.join(root, 'photo.png');
  fs.writeFileSync(photo, png(4032, 3024)); // a full-size phone photo (12 MP)
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: true, remoteAccess: true, remotePort: PORT }));
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '60', PORTABLE_AI_SEARCH_DDG: `http://127.0.0.1:${search.address().port}/ddg` },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('app pageerror:', e.message));
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  let info = null;
  for (let i = 0; i < 40 && !(info && info.code); i++) { info = await win.evaluate(() => pai.remote('info')); if (!info.code) await win.waitForTimeout(250); }
  assert.ok(info && info.on && info.code, JSON.stringify(info));
  ok(`Phone & iPad is on (port ${info.port}), pairing code shown`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'] });
  const phone = await ctx.newPage();
  const errors = [];
  phone.on('pageerror', (e) => errors.push(e.message));
  phone.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await phone.goto(`http://127.0.0.1:${PORT}/`);
    await phone.fill('#pair-code', info.code);
    await phone.click('#pair-btn');
    await phone.waitForSelector('#input', { state: 'visible', timeout: 15000 });
    ok('the phone paired with the code');

    const lastAnswer = () => phone.evaluate(() => { const a = [...document.querySelectorAll('.msg.assistant')].pop(); return a ? a.textContent : ''; });
    const waitAnswer = async (re) => {
      let t = '';
      for (let i = 0; i < 80; i++) { t = await lastAnswer(); if (re.test(t)) return t; await phone.waitForTimeout(250); }
      return t;
    };
    await phone.fill('#input', 'hello from the phone');
    await phone.click('#btn-send');
    let a = await waitAnswer(/You said: hello from the phone/);
    assert.match(a, /You said: hello from the phone/, `no answer: "${a}" errors: ${errors.join(' | ')}`);
    ok('a typed question gets an answer on the phone');

    await phone.setInputFiles('#file', photo);
    await phone.waitForTimeout(800);
    await phone.fill('#input', 'what is in this photo');
    await phone.click('#btn-send');
    // The stand-in model drops the question words when a photo follows them; what matters here is
    // that an answer came back and the model got the photo.
    a = await waitAnswer(/parts: [^;]*image_url/);
    assert.match(a, /^You said: .*\(parts: [^;]*image_url/, `no answer with the photo: "${a}" errors: ${errors.join(' | ')}`);
    const sent = await phone.evaluate(() => { const m = [...document.querySelectorAll('.msg.user img')].pop(); return m ? [m.naturalWidth, m.naturalHeight] : null; });
    assert.ok(sent && Math.max(...sent) === 1280, `the photo was made smaller on the phone: ${JSON.stringify(sent)}`);
    ok('a full-size photo is made smaller on the phone (1280 px), reaches the model, and gets an answer');
    // Questions first: background research is running on the computer when the phone asks.
    await win.evaluate(() => { openPanelAndFocus(); document.querySelector('#input').value = 'look into the best 3D printers under 500 dollars and let me know'; send(); });
    const logFile = path.join(dataDir, 'logs', 'aeva.log');
    const log = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '');
    for (let i = 0; i < 40 && !/\[research\] started/.test(log()); i++) await phone.waitForTimeout(250);
    await phone.waitForTimeout(300); // the research is planning its searches with the model now
    const asked = Date.now();
    await phone.fill('#input', 'are you there');
    await phone.click('#btn-send');
    a = await waitAnswer(/You said: are you there/);
    assert.match(a, /You said: are you there/, a);
    let paused = /\[engine\] background work paused for a question/.test(log());
    ok(`with background research running, the phone's question was answered in ${((Date.now() - asked) / 1000).toFixed(1)} s${paused ? ' (the research paused for it)' : ' (the research was between model steps)'}`);
    for (let i = 0; i < 240 && !/\[research\] (done|didn't work)/.test(log()); i++) await phone.waitForTimeout(500);
    assert.match(log(), /\[research\] done, \d+ sources/, 'the research finished afterwards');
    ok('the research finished afterwards');
    paused = /\[engine\] background work paused for a question/.test(log());
    if (!paused) console.log('  note: the research was not mid-call when the question came, so pausing was not exercised this run');

    // Before pairing, the page asks the computer and gets 401 (not paired): expected.
    assert.deepStrictEqual(errors.filter((e) => !/status of 401/.test(e)), [], 'no errors on the phone page');
  } finally {
    await browser.close();
    await app.close();
    search.close();
  }
  console.log('all real-phone checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
