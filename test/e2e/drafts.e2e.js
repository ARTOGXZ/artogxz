'use strict';
// End-to-end test of email and WhatsApp drafts in the real app (not part of `npm test`). Run like
// test/e2e/browser.e2e.js; needs openssl (stand-in Gmail). Checks: a drafted email shows as an
// editable card; Send sends the edited text from Gmail (stand-in SMTP) and it is in Activity;
// "Open in Gmail" and a WhatsApp draft's "Open in WhatsApp" open in Aeva's browser with the text.
// The web is a stand-in: no page is fetched from Google or WhatsApp (Gmail sends anyone who isn't
// signed in on to accounts.google.com, so the real site can't be used here).
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { makeCert, startImap } = require('../fixtures/mock-imap-server');
const { startSmtp } = require('../fixtures/mock-smtp-server');

const electronPath = require('../helpers/electron-path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-browser-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');

const page = fs.readFileSync(path.join(REPO, 'test/fixtures/browser-form.html'));
const downloads = path.join(root, 'Downloads');
const searched = [];
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/ddg')) { searched.push(new URL(req.url, 'http://x').searchParams.get('q')); res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<div class="result"><h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Far">AR news</a></h2><a class="result__snippet">A new AR headset.</a></div>'); return; }
  if (req.url.startsWith('/arxiv')) { res.writeHead(200, { 'Content-Type': 'application/atom+xml' }); res.end('<feed><entry><id>http://arxiv.org/abs/2612.00001v1</id><published>2026-12-05T00:00:00Z</published><title>Fast Splats for AR</title><summary>Rendering is faster.</summary><author><name>A. Rao</name></author></entry></feed>'); return; }
  if (req.url.startsWith('/download')) { // a file the page offers as a download
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="report.txt"', 'Content-Length': 11 });
    res.end('hello world');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(page);
});

const ok = (m) => console.log(`ok - ${m}`);

async function launch() {
  const app = await _electron.launch({
    executablePath: electronPath,
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', PORTABLE_AI_DOWNLOADS_DIR: downloads },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  await win.waitForTimeout(1500);
  await win.evaluate(() => openPanelAndFocus());
  await win.waitForTimeout(500);
  return { app, win };
}

// Every https page in Aeva's browser is answered here with an empty page.
const standInWeb = (app) => app.evaluate(({ session }) => {
  session.fromPartition('aeva-browser').protocol.handle('https', () => new Response('<!doctype html><title>stand-in</title>', { headers: { 'Content-Type': 'text/html' } }));
});
// The address of the page in Aeva's browser, once it is on that site (or the last one seen).
async function paneAt(win, host) {
  let url = '';
  for (let i = 0; i < 60; i++) {
    url = (await win.evaluate(() => pai.browserState())).url;
    if (URL.canParse(url) && new URL(url).hostname === host) break;
    await win.waitForTimeout(250);
  }
  assert.ok(URL.canParse(url), `Aeva's browser opened a page (its address: "${url}")`);
  return new URL(url);
}

const bounds = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'Aeva').getBounds());
// The page in the pane, read directly by the test (Aeva has no such access).
const inPane = (app, code) => app.evaluate(({ webContents }, c) => {
  const wc = webContents.getAllWebContents().find((w) => /127\.0\.0\.1/.test(w.getURL()));
  return wc ? wc.executeJavaScript(c) : null;
}, code);

async function ask(win, text) {
  await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
  for (let i = 0; i < 120; i++) {
    if (await win.evaluate(() => !current)) break;
    await win.waitForTimeout(250);
  }
  return win.evaluate(() => {
    const last = history[history.length - 1];
    return { text: last.display ? last.display.text : '', actions: last.actions || [] };
  });
}

(async () => {
  const cert = makeCert();
  if (!cert) { console.log('skipped: openssl not available'); return; }
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const imap = await startImap({ cert });
  const smtp = await startSmtp({ cert });
  const ca = path.join(root, 'ca.pem');
  fs.writeFileSync(ca, cert.cert);
  Object.assign(process.env, { PORTABLE_AI_IMAP_HOST: '127.0.0.1', PORTABLE_AI_IMAP_PORT: String(imap.port), PORTABLE_AI_IMAP_CA: ca, PORTABLE_AI_SMTP_HOST: '127.0.0.1', PORTABLE_AI_SMTP_PORT: String(smtp.port) });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false }));
  const { app, win } = await launch();
  await standInWeb(app);
  assert.ok((await win.evaluate(() => pai.accounts('gmailConnect', 'me@gmail.com', 'abcdabcdabcdabcd'))).ok);
  await win.waitForTimeout(500);
  win.on('dialog', (d) => d.accept());

  const e = await ask(win, 'write an email to sam@example.com about the review on Friday');
  assert.match(e.text, /<message_draft kind="email" to="sam@example.com"/);
  const shown = await win.evaluate(() => document.querySelector('.msg:last-child .bubble').textContent);
  assert.match(shown, /Email: “Friday review”, drafted below/);
  assert.strictEqual(await win.evaluate(() => document.querySelector('.msg:last-child .message-card input').value), 'sam@example.com', 'an address the user gave is kept');
  assert.doesNotMatch(shown, /See you at the review/);
  const card = '.msg:last-child .message-card';
  assert.strictEqual(await win.evaluate((c) => document.querySelector(`${c} textarea`).value, card), 'Hi Sam,\n\nSee you at the review on Friday at 3.\n\nArto');
  ok('a drafted email shows as an editable card; the chat shows one line, not the text');
  fs.writeFileSync(path.join(root, 'draft.png'), await win.screenshot());

  await win.evaluate((c) => { const t = document.querySelector(`${c} textarea`); t.value += '\nPS: bring the slides.'; t.dispatchEvent(new Event('change')); }, card);
  await win.click(`${card} .btn:not(.ghost)`);
  for (let i = 0; i < 40 && !smtp.mails.length; i++) await win.waitForTimeout(250);
  assert.strictEqual(smtp.mails.length, 1);
  assert.deepStrictEqual(smtp.mails[0].to, ['<sam@example.com>']);
  const sentBody = Buffer.from(smtp.mails[0].raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8');
  assert.match(sentBody, /PS: bring the slides\.$/);
  await win.waitForTimeout(400);
  assert.match(await win.evaluate((c) => document.querySelector(c).textContent, card), /✓ Sent to sam@example\.com/);
  const act = await win.evaluate(() => pai.activityLog('list'));
  assert.match(act[0].label, /^Send an email to sam@example\.com: Friday review/);
  ok('Send sent the edited email from Gmail (stand-in), the card says so, and it is in Activity');

  // No address given: the one the model made up is dropped, and the gaps it left are listed.
  await ask(win, 'write a mail to manager for a sick leave due to headache');
  const inv = await win.evaluate(() => { const c = document.querySelector('.msg:last-child .message-card'); return { to: c.querySelector('input').value, text: c.innerText, line: document.querySelector('.msg:last-child .bubble').textContent }; });
  assert.strictEqual(inv.to, '');
  assert.match(inv.text, /You didn't give an address, so I left it empty rather than guess/);
  assert.match(inv.text, /Fill in: \[Manager's Name\], \[Your Name\]/);
  assert.doesNotMatch(inv.line, /cred\.com|manager@/);
  ok('an address the user never gave (the model wrote your_manager@cred.com) is left empty, with a note; the gaps are listed');

  const e2 = await ask(win, 'write an email to sam@example.com about the review on Friday');
  await win.click('.msg:last-child .message-card .btn.ghost');
  const g = await paneAt(win, 'mail.google.com');
  assert.strictEqual(g.hostname, 'mail.google.com');
  assert.strictEqual(g.searchParams.get('to'), 'sam@example.com');
  ok('"Open in Gmail" opened the compose page in Aeva\'s browser, filled in');

  await ask(win, 'draft a whatsapp to Ravi on +91 98765 43210 saying I am late');
  await win.click('.msg:last-child .message-card .btn:not(.ghost)');
  const w = await paneAt(win, 'web.whatsapp.com');
  assert.deepStrictEqual([w.hostname, w.pathname, w.searchParams.get('phone'), w.searchParams.get('text')], ['web.whatsapp.com', '/send', '919876543210', 'Running 10 minutes late!']);
  assert.strictEqual(smtp.mails.length, 1, 'nothing else was sent');
  ok('"Open in WhatsApp" opened WhatsApp Web in Aeva\'s browser with the number and the message; nothing sent by itself');
  await app.close();
  server.close(); imap.server.close(); smtp.server.close();
  console.log(`all draft checks passed (screenshot in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
