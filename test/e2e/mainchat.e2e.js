'use strict';
// The one main chat, in the real app with the stand-in model (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/mainchat.e2e.js
// A long chat is summarized, and a detail the summary lost is still found; a new chat keeps the
// old one above it; a paired phone (Chromium at iPhone size) shows and continues the same chat;
// with the vault locked it doesn't; in Incognito nothing is mixed; a very long chat rolls over.
const { _electron, chromium, devices } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-mainchat-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
const dataDir = path.join(root, 'Aeva System', 'data');
fs.mkdirSync(dataDir, { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const PORT = 19000 + Math.floor(Math.random() * 900);
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, awareness: false, remoteAccess: true, remotePort: PORT }));
const SHOTS = process.env.SHOTS_DIR || '';
const ok = (m) => console.log(`ok - ${m}`);

const filler = 'We talked about the garden plan, the watering schedule and which seeds to buy in spring. ';
const longChat = (n) => Array.from({ length: n }, (_, i) => {
  const text = i === 2 ? 'Where do we stay in Oslo?' : i === 3 ? 'Hotel Kestrel, room 412.' : `${i === 0 ? 'Remember: the secret word is MANGO. ' : ''}Message ${i}. ${filler.repeat(i > n - 24 ? 16 : 1)}`;
  return { role: i % 2 ? 'assistant' : 'user', parts: [{ type: 'text', text }], display: i % 2 ? { text } : { text, thumbs: [], chips: [] } };
});

async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`timed out: ${what}`);
}

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '1', PORTABLE_AI_COMPACT_MS: '300' },
  });
  const errors = [];
  const win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(`app: ${e.message}`));
  const browser = await chromium.launch();
  const phone = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage();
  phone.on('pageerror', (e) => errors.push(`phone: ${e.message}`));
  const ask = async (text) => {
    await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
    await until(() => win.evaluate(() => !current), `answer to ${text}`, 30000);
    return win.evaluate(() => history[history.length - 1].display.text);
  };
  const texts = () => win.evaluate(() => history.map((m) => (m.role === 'compact' ? '--' : m.display.text)));
  const summarized = () => until(() => win.evaluate(() => history.some((m) => m.role === 'compact')), 'the summary after the answer');
  const onPhone = () => phone.evaluate(() => [...document.querySelectorAll('#messages > .msg')].map((m) => m.innerText));
  const askPhone = async (text) => {
    await phone.fill('#input', text);
    await phone.click('#btn-send');
    await until(() => phone.evaluate((t) => !current && history.length > 1 && history[history.length - 2].parts.some((p) => p.text === t), text), `phone answer to ${text}`, 30000);
    return phone.evaluate(() => history[history.length - 1].parts[0].text);
  };
  const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);
  try {
    await until(() => win.evaluate(() => typeof app !== 'undefined' && app.phase === 'ready').catch(() => false), 'ready', 40000);
    await win.evaluate(() => openPanelAndFocus());
    const info = await until(async () => { const i = await win.evaluate(() => pai.remote('info')); return i.code && i; }, 'pairing code');
    await phone.goto(`http://127.0.0.1:${PORT}/`);
    await phone.fill('#pair-code', info.code);
    await phone.click('#pair-btn');
    await phone.waitForSelector('#input', { state: 'visible' });
    await until(() => phone.evaluate(() => Boolean(info) && info.phase === 'ready'), 'phone ready');

    // No vault: two separate chats, as before.
    await askPhone('hello from my own chat');
    assert.deepStrictEqual(await texts(), []);
    assert.strictEqual(await win.evaluate(() => document.querySelectorAll('.earlier').length), 0);
    ok('without a vault the phone has a chat of its own');

    assert.ok(!(await win.evaluate(() => pai.vault('create', 'correct horse battery'))).error);
    await win.waitForTimeout(800);
    await win.evaluate((h) => { history = h; renderHistory(); return pai.saveChat(history); }, longChat(26));

    // Not summarized yet: the detail is looked up at once, and the summary is made after the answer.
    let t = await ask('Which hotel in Oslo, and the room?');
    assert.doesNotMatch(t, /\[\[summary/);
    assert.match(t, /earlier here: .*Hotel Kestrel, room 412\./);
    await summarized();
    t = await ask('And once more: which hotel in Oslo?');
    assert.match(t, /\[\[summary of \d+: /);
    assert.doesNotMatch(t.match(/\[\[summary[\s\S]*?\]\]/)[0], /Kestrel/);
    assert.match(t, /earlier here: .*Hotel Kestrel, room 412\./);
    t = await ask('Again: which Oslo hotel?');
    assert.match(t, /earlier here: .*Hotel Kestrel, room 412\./);
    t = await ask('Tell me something else');
    assert.doesNotMatch(t, /earlier here/);
    ok('a detail lost in the summary is found word for word; an unrelated question gets nothing extra');

    // The phone: the same chat.
    await phone.evaluate(() => refreshState());
    await until(async () => (await onPhone()).some((x) => /Tell me something else/.test(x)), 'the chat on the phone');
    assert.ok(!(await onPhone()).some((x) => /my own chat/.test(x)));
    t = await askPhone('From the phone: which Oslo hotel was it?');
    assert.match(t, /\[\[summary of \d+: /);
    assert.match(t, /earlier here: .*Hotel Kestrel, room 412\./);
    await until(async () => (await texts()).includes('From the phone: which Oslo hotel was it?'), 'the exchange on the computer');
    assert.match(await win.evaluate(() => [...document.querySelectorAll('#messages > .msg.user')].pop().innerText), /📱 iPhone/);
    assert.strictEqual(await phone.evaluate(() => /Oslo/.test(JSON.stringify({ ...sessionStorage, ...localStorage }))), false);
    ok('the phone shows the computer\'s chat, continues it with its summary and details, and stores none of it');
    await shot(win, 'computer-chat');
    await shot(phone, 'phone-chat');

    // A new chat on the phone starts one on the computer; the old one stays above.
    await win.waitForTimeout(600);
    await phone.click('#btn-new');
    await until(async () => !(await texts()).length && !(await onPhone()).length, 'a new chat on both');
    await win.click('.earlier-more');
    await until(() => win.evaluate(() => document.querySelectorAll('.earlier-chat .msg').length > 20), 'the earlier chat');
    assert.match(await win.evaluate(() => document.querySelector('.earlier').innerText), /Hotel Kestrel, room 412/);
    await win.evaluate(() => { document.querySelector('.earlier-chat').scrollIntoView(); });
    await shot(win, 'computer-earlier');
    await phone.click('.earlier-more');
    await until(() => phone.evaluate(() => /Hotel Kestrel, room 412/.test(document.querySelector('.earlier').innerText)), 'the earlier chat on the phone');
    await shot(phone, 'phone-earlier');
    t = await ask('What did we say about the Oslo hotel last time?');
    assert.match(t, /earlier chats: /);
    assert.ok(await win.evaluate(() => document.querySelectorAll('.earlier-chat .msg').length > 20), 'still open above the new messages');
    ok('New chat on the phone starts it on both; earlier chats open above it on both, and are looked up');

    // Incognito: the phone goes back to its own chat, and nothing is mixed.
    await win.evaluate(() => setIncognito(true));
    await phone.evaluate(() => refreshState());
    assert.ok((await onPhone()).some((x) => /my own chat/.test(x)));
    assert.strictEqual(await win.evaluate(() => document.querySelectorAll('.earlier').length), 0);
    await askPhone('phone during incognito');
    await win.evaluate(() => setIncognito(false));
    await win.waitForTimeout(300);
    assert.ok(!(await texts()).includes('phone during incognito'));
    assert.strictEqual(await win.evaluate(() => document.querySelectorAll('.earlier').length), 1);
    ok('in Incognito the phone has its own chat, and the main chat comes back after it');

    // A phone exchange that arrives while the computer writes an answer waits for its end.
    await phone.evaluate(() => refreshState());
    await win.evaluate(() => {
      window.keep = current; current = { id: 'x', text: '', wrap: document.createElement('div') };
    });
    await askPhone('asked meanwhile');
    await askPhone('and once more');
    assert.ok(!(await texts()).includes('asked meanwhile'));
    await win.evaluate(() => { current = null; addArrived(); });
    const got = await texts();
    assert.ok(got.indexOf('asked meanwhile') > 0 && got.indexOf('and once more') === got.indexOf('asked meanwhile') + 2, got.join(' / '));
    ok('exchanges from the phone wait while the computer writes, then come in order');

    // A new chat on the computer: what the phone asked before stays in the chat it was part of.
    await win.waitForTimeout(600);
    await win.click('#btn-new');
    await until(async () => !(await texts()).length, 'a new chat on the computer');
    await win.waitForTimeout(600);
    await phone.evaluate(() => refreshState());
    assert.deepStrictEqual(await onPhone(), []);
    ok('New chat on the computer: the phone starts empty too, without its last questions');

    // A very long chat: the part far behind the summary moves to the saved chats.
    await win.evaluate((h) => { history = h; renderHistory(); return pai.saveChat(history); }, longChat(220));
    await ask('What is the secret word?');
    await until(() => win.evaluate(() => history.length < 100), 'rolled over');
    const after = await win.evaluate(() => ({ n: history.length, count: PaiCompact.forModel(history).count }));
    assert.ok(after.n < 80 && after.count >= 160, JSON.stringify(after));
    t = await ask('What is the secret word again?');
    assert.match(t, new RegExp(`\\[\\[summary of ${after.count}: `));
    t = await ask('Which hotel in Oslo did we say earlier?');
    assert.match(t, /earlier chats: /);
    ok(`a very long chat rolls over: ${after.count} messages summarized, ${after.n} still on screen, the summary goes on`);

    // A question, or locking, stops a summary that is being made; nothing of it is kept.
    await win.evaluate((h) => { history = h; renderHistory(); return pai.saveChat(history); }, longChat(26));
    await ask('Which hotel in Oslo, before the lock?');
    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(900);
    assert.deepStrictEqual(await texts(), []);
    await win.evaluate(() => pai.vault('unlock', 'correct horse battery'));
    await until(() => win.evaluate(() => history.length > 3), 'the chat after unlocking');
    assert.ok(!(await texts()).includes('--'), 'no summary of a chat that was locked away');
    ok('locking the vault stops the summary being made');

    // Locked: gone from the phone.
    await phone.evaluate(() => refreshState());
    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(300);
    const r = await phone.evaluate(async () => { const x = await fetch('/api/main'); const y = await fetch('/api/main?chats=0'); return [x.status, y.status]; });
    assert.deepStrictEqual(r, [409, 409]);
    await phone.evaluate(() => refreshState());
    assert.ok((await onPhone()).some((x) => /my own chat/.test(x)) && !(await phone.evaluate(() => /Oslo/.test(document.body.innerText))));
    assert.strictEqual(await win.evaluate(() => document.querySelectorAll('.earlier').length), 0);
    assert.match(await phone.innerText('#own-note'), /vault is locked on your computer/);
    await shot(phone, 'phone-locked');
    // Nothing gets into the main chat while it is locked, whatever a phone sends.
    const add = () => phone.evaluate(async () => (await fetch('/api/main/add', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', mid: 'forced-1234', text: 'forced in' }, { role: 'assistant', mid: 'forced-1234', text: 'x' }] }) })).status);
    assert.strictEqual(await add(), 409);
    await askPhone('asked while locked');
    await win.evaluate(() => pai.vault('unlock', 'correct horse battery'));
    await until(() => win.evaluate(() => history.length > 3), 'the chat is back after unlocking');
    await phone.evaluate(() => refreshState());
    await win.waitForTimeout(400);
    assert.ok(!(await texts()).some((x) => /asked while locked|forced in/.test(x)), 'not added by itself');
    assert.match(await phone.innerText('#own-note'), /Add the question you asked while the vault was locked/);
    await shot(phone, 'phone-add');
    await phone.click('.own-add');
    await until(async () => (await texts()).includes('asked while locked'), 'the exchange in the main chat');
    await until(() => phone.evaluate(() => document.querySelector('#own-note').hidden), 'the offer is gone');
    assert.strictEqual((await texts()).filter((x) => x === 'asked while locked').length, 1);
    assert.ok(!(await phone.evaluate(() => sessionStorage.getItem('aeva-chat'))).includes('asked while locked'));
    ok('locked: the phone says so; what it asked meanwhile joins the main chat after unlocking, only when Add is pressed');
    ok('with the vault locked, the main chat is neither on the phone nor on the computer; unlocking brings it back');

    // Switched off in Settings.
    await win.evaluate(() => saveSetting({ mainChatPhone: false }));
    assert.strictEqual(await phone.evaluate(async () => (await fetch('/api/main')).status), 409);
    ok('"Same chat on my phone" off: not shared');
    assert.deepStrictEqual(errors, []);
  } catch (e) {
    console.log('errors:', errors.join(' | '));
    throw e;
  } finally {
    await browser.close();
    await app.close();
  }
  console.log('all main chat checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
