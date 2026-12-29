'use strict';
// End-to-end test of automatic chat compaction (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/compact.e2e.js
// A long saved chat (about 10,000 tokens). Checks: asked online (Claude, a 150,000-token
// context here) nothing is summarized; asked on this computer (8,192 tokens), the older part is
// summarized by the local model first, a line marks it, the answer gets the summary and only the
// newest messages; the next question reuses it; it is saved; switched off, nothing is summarized.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mock = require('../fixtures/mock-claude-server');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-compact-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data', 'chats'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, awareness: false }));

const filler = 'We talked about the garden plan, the watering schedule and which seeds to buy in spring. ';
const long = [];
for (let i = 0; i < 24; i++) {
  const text = `${i === 0 ? 'Remember: the secret word is MANGO. ' : ''}Message ${i}. ${filler.repeat(16)}`;
  long.push(i % 2 ? { role: 'assistant', parts: [{ type: 'text', text }], display: { text } } : { role: 'user', parts: [{ type: 'text', text }], display: { text, thumbs: [], chips: [] } });
}
fs.writeFileSync(path.join(dataDir, 'chats', 'current.json'), JSON.stringify(long));

const ok = (m) => console.log(`ok - ${m}`);

async function launch(env = {}) {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '1', PORTABLE_AI_COMPACT_MS: '300', ...env },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  await win.waitForTimeout(1200);
  await win.evaluate(() => openPanelAndFocus());
  return { app, win };
}

async function ask(win, text) {
  await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
  for (let i = 0; i < 160; i++) {
    if (await win.evaluate(() => !current)) break;
    await win.waitForTimeout(250);
  }
  return win.evaluate(() => {
    const last = history[history.length - 1];
    return { text: last && last.display ? last.display.text : '', roles: history.map((m) => m.role), lines: [...document.querySelectorAll('.msg.compact summary')].map((s) => s.textContent) };
  });
}

(async () => {
  const { server, port, requests } = await mock.start();
  let marks = 0;
  let { app, win } = await launch({ PORTABLE_AI_TEST_CLAUDE_URL: `http://127.0.0.1:${port}` });
  try {
    assert.strictEqual(await win.evaluate(() => history.length), 24, 'the long chat is loaded');

    // Online (Claude): the whole chat fits; nothing is summarized.
    await win.evaluate(() => pai.cloud('setKey', { provider: 'claude', key: 'test-key' }));
    let r = await ask(win, 'Ask Claude: what is the secret word?');
    assert.match(r.text, /^Claude says:/);
    assert.ok(!r.roles.includes('compact'), 'no summary for the online AI');
    const sent = requests.filter((q) => q.url.startsWith('/v1/messages')).pop().body;
    assert.ok(sent.messages.length >= 25, `all ${sent.messages.length} messages sent`);
    assert.ok(!/Summary of the earlier part/.test(sent.system));
    ok('online AI (150,000 tokens of room): the whole chat is sent, nothing summarized');

    // On this computer (8,192 tokens): answered at once, without waiting for a summary: the older
    // exchange that matches goes along, and the summary is made after the answer.
    r = await ask(win, 'what is the secret word?');
    assert.ok(!/\[\[summary/.test(r.text), 'no summary before the answer');
    for (let i = 0; i < 80 && !await win.evaluate(() => history.some((m) => m.role === 'compact')); i++) await win.waitForTimeout(250);
    ok('on this computer (8,192 tokens): the answer does not wait for a summary; it is made after it');
    r = await ask(win, 'what is the secret word now?');
    const at = r.roles.indexOf('compact');
    assert.ok(at > 0, `a summary marker: ${r.roles.join(',')}`);
    assert.strictEqual(r.roles[at + 1], 'user', 'the kept part starts at a question');
    assert.match(r.text, /\[\[summary of (\d+): Topic: a long test chat\. Facts: the secret word is MANGO/);
    const n = Number(r.text.match(/\[\[summary of (\d+)/)[1]);
    assert.strictEqual(n, at, 'every message before the marker is in the summary');
    const msgs = Number(r.text.match(/messages: (\d+)/)[1]);
    assert.ok(msgs < r.roles.length - at, `only the newest messages go to the model (${msgs})`);
    assert.strictEqual(r.lines.length, 1);
    assert.match(r.lines[0], new RegExp(`^${at} earlier messages summarized by Gemma 4 E4B`));
    const marker = await win.evaluate(() => history.find((m) => m.role === 'compact'));
    assert.match(marker.text, /It read \d+ questions/);
    ok(`on this computer (8,192 tokens): ${at} older messages summarized by the local model first; a line marks it; the answer reads the summary`);

    // The next question reuses the summary; no new one.
    r = await ask(win, 'and again?');
    assert.match(r.roles.join(','), /compact(,user,assistant)+$/, 'no summary was made before the answer');
    assert.match(r.text, /\[\[summary of \d+: Topic/);
    ok('the next question reuses the summary');
    await win.waitForTimeout(800);
    marks = await win.evaluate(() => history.filter((m) => m.role === 'compact').length);
  } finally {
    await app.close();
  }

  ({ app, win } = await launch());
  try {
    const roles = await win.evaluate(() => history.map((m) => m.role));
    assert.strictEqual(roles.filter((x) => x === 'compact').length, marks);
    assert.strictEqual(await win.evaluate(() => document.querySelectorAll('.msg.compact').length), marks);
    ok('saved with the chat: the line is there after a restart');

    // Switched off: a new long chat is trimmed as before, never summarized.
    await win.evaluate(() => saveSetting({ compactChats: false }));
    await win.evaluate((h) => { history = h; renderHistory(); }, long);
    const r = await ask(win, 'what is the secret word?');
    assert.ok(!r.roles.includes('compact'));
    assert.ok(!/\[\[summary/.test(r.text));
    ok('with "Summarize long chats" off, nothing is summarized');
  } finally {
    await app.close();
    server.close();
  }
  console.log('all compact checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
