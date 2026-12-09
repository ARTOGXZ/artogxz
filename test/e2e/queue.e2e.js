'use strict';
// End-to-end test of follow-ups typed while Aeva answers (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/queue.e2e.js
// Computer: while an answer is being written, Enter queues what was typed (the button reads
// "Send after this answer"); queued messages show faded and go one by one, in order, when she
// finishes, each with the previous answers in its history; × takes one back to the box; "Send now"
// stops the answer and sends it. Phone: the same with the real phone page.
const { _electron, chromium } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RemoteServer } = require('../../app/lib/remote');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-queue-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false }));

const ok = (m) => console.log(`ok - ${m}`);

async function desktop() {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '60' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  try {
    for (let i = 0; i < 80; i++) {
      if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
      await win.waitForTimeout(500);
    }
    await win.waitForTimeout(1000);
    await win.evaluate(() => openPanelAndFocus());
    const type = (t) => win.evaluate((x) => { const i = document.querySelector('#input'); i.value = x; i.dispatchEvent(new Event('input')); }, t);
    const enter = () => win.evaluate(() => document.querySelector('#input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));

    await type('first question'); await enter();
    await win.waitForTimeout(300);
    assert.ok(await win.evaluate(() => Boolean(current)), 'answering');
    assert.strictEqual(await win.evaluate(() => document.querySelector('#btn-send').getAttribute('aria-label')), 'Stop', 'empty box: Stop');
    await type('second question');
    assert.strictEqual(await win.evaluate(() => document.querySelector('#btn-send').getAttribute('aria-label')), 'Send after this answer');
    await enter();
    await type('third question');
    await win.evaluate(() => document.querySelector('#btn-send').click());
    await type('take me back'); await enter();
    let s = await win.evaluate(() => ({ q: [...document.querySelectorAll('.msg.queued .bubble')].map((b) => b.textContent), box: document.querySelector('#input').value, answering: Boolean(current) }));
    assert.deepStrictEqual(s, { q: ['second question', 'third question', 'take me back'], box: '', answering: true }, JSON.stringify(s));
    ok('while answering: Enter and the button queue what was typed (shown faded); an empty box still stops');

    await win.evaluate(() => [...document.querySelectorAll('.msg.queued')].pop().querySelector('button[aria-label="Take it back to edit"]').click());
    assert.strictEqual(await win.evaluate(() => document.querySelector('#input').value), 'take me back');
    await type('');
    ok('× takes a queued message back into the box');

    for (let i = 0; i < 200; i++) {
      if (await win.evaluate(() => !current && history.filter((m) => m.role === 'user').length === 3)) break;
      await win.waitForTimeout(250);
    }
    const h = await win.evaluate(() => history.map((m) => `${m.role}: ${(m.display && m.display.text || '').slice(0, 300)}`));
    assert.strictEqual(h.length, 6, h.join('\n'));
    assert.match(h[1], /^assistant: You said: \*\*first question\*\*/);
    assert.match(h[2], /^user: second question/);
    assert.match(h[3], /You said: \*\*second question\*\* \(parts: text;.* messages: 4;/, 'sent with the earlier question and answer');
    assert.match(h[5], /You said: \*\*third question\*\*/);
    assert.strictEqual(await win.evaluate(() => document.querySelectorAll('.msg.queued').length), 0);
    ok('the queued messages went one by one, in order, each after the answer before it');

    // "Send now": stops the answer and sends the queued one at once.
    await type('a long one'); await enter();
    await win.waitForTimeout(400);
    await type('changed my mind'); await enter();
    await win.evaluate(() => document.querySelector('.msg.queued .queued-bar button').click());
    for (let i = 0; i < 120; i++) {
      if (await win.evaluate(() => !current && history.some((m) => m.role === 'user' && m.display && m.display.text === 'changed my mind') && history[history.length - 1].role === 'assistant')) break;
      await win.waitForTimeout(250);
    }
    const tail = await win.evaluate(() => history.slice(-4).map((m) => ({ role: m.role, text: (m.display && m.display.text || '').slice(0, 40), stopped: Boolean(m.stopped) })));
    assert.ok(tail[1].stopped, `the long answer was stopped: ${JSON.stringify(tail)}`);
    assert.deepStrictEqual([tail[2].role, tail[2].text], ['user', 'changed my mind']);
    assert.match(tail[3].text, /You said: \*\*changed my mind/);
    ok('"Send now" stops the answer and sends the queued message');
  } finally {
    await app.close();
  }
}

async function phone() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-queue-phone-'));
  const chats = [];
  const srv = new RemoteServer({
    dataDir: dir,
    staticDir: path.join(REPO, 'app', 'renderer'),
    handlers: {
      state: () => ({ name: 'Aeva', phase: 'ready', model: 'Gemma 4 E4B', mode: 'Standard', photos: true, files: true, maxFileChars: 12000, voice: { ready: false }, vault: 'none', live: {} }),
      chat: async ({ history, reply }) => {
        chats.push(history);
        const q = history[history.length - 1].parts.find((p) => p.type === 'text').text;
        for (const w of `Answer to ${q}, slowly written.`.split(' ')) { reply({ type: 'delta', content: `${w} ` }); await new Promise((r) => setTimeout(r, 150)); }
        reply({ type: 'done', tokensPerSecond: 10 });
      },
      tts: async () => ({ wav: Buffer.from('RIFF') }),
    },
  });
  const port = await srv.start(0);
  const base = `http://127.0.0.1:${port}`;
  const res = await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', Origin: base }, body: JSON.stringify({ code: srv.currentCode().value }) });
  const [name, value] = res.headers.get('set-cookie').split(';')[0].split('=');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addCookies([{ name, value, url: base }]);
  await ctx.addInitScript(() => { try { localStorage.setItem('aeva-speak', 'false'); } catch { /* none */ } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(base);
    await page.waitForSelector('#input');
    await page.waitForTimeout(500);
    await page.fill('#input', 'one');
    await page.click('#btn-send');
    await page.waitForTimeout(300);
    await page.fill('#input', 'two');
    assert.strictEqual(await page.getAttribute('#btn-send', 'aria-label'), 'Send after this answer');
    await page.click('#btn-send');
    await page.fill('#input', 'three');
    await page.press('#input', 'Enter');
    assert.deepStrictEqual(await page.$$eval('.msg.queued .bubble', (n) => n.map((x) => x.textContent)), ['two', 'three']);
    await page.screenshot({ path: path.join(dir, 'phone-queue.png') });
    ok('phone: what is typed while Aeva answers is queued (shown faded)');
    for (let i = 0; i < 100 && chats.length < 3; i++) await page.waitForTimeout(200);
    await page.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 });
    assert.strictEqual(chats.length, 3);
    assert.deepStrictEqual(chats.map((h) => h.length), [1, 3, 5], 'each sent with the answers before it');
    assert.strictEqual(chats[2][chats[2].length - 1].parts[0].text, 'three');
    assert.strictEqual(await page.$$eval('.msg.queued', (n) => n.length), 0);
    assert.deepStrictEqual(errors, []);
    ok('phone: they go one by one, in order, after each answer');
  } finally {
    await browser.close();
    await srv.stop();
  }
}

(async () => {
  await desktop();
  await phone();
  console.log('all queue checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
