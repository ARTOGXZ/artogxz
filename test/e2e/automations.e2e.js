'use strict';
// End-to-end test of automations in the real app (not part of `npm test`). Run like
// test/e2e/browser.e2e.js; needs openssl (stand-in Gmail over TLS). Stand-ins for Gmail (IMAP and
// SMTP), DuckDuckGo and arXiv run on this computer. Checks:
//   - a digest: searched per topic, papers from arXiv, written with sources, mailed to the user
//   - it runs by itself when due (the schedule)
//   - a scheduled mail to someone else waits for approval; Send sends it; with "send the next
//     ones by themselves" the next one goes without asking
//   - a routine: steps checked when saved, then run when its phrase is said in the chat
//   - "give me a daily digest on …" in the chat: set up after Confirm
//   - the Automations page shows them
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { makeCert, startImap } = require('../fixtures/mock-imap-server');
const { startSmtp } = require('../fixtures/mock-smtp-server');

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
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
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
  const base = `http://127.0.0.1:${server.address().port}`;
  const imap = await startImap({ cert });
  const smtp = await startSmtp({ cert });
  const ca = path.join(root, 'ca.pem');
  fs.writeFileSync(ca, cert.cert);
  Object.assign(process.env, {
    PORTABLE_AI_SEARCH_DDG: `${base}/ddg`, PORTABLE_AI_ARXIV: `${base}/arxiv`,
    PORTABLE_AI_IMAP_HOST: '127.0.0.1', PORTABLE_AI_IMAP_PORT: String(imap.port), PORTABLE_AI_IMAP_CA: ca,
    PORTABLE_AI_SMTP_HOST: '127.0.0.1', PORTABLE_AI_SMTP_PORT: String(smtp.port), PORTABLE_AI_AUTOMATION_TICK_MS: '1000',
  });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false }));
  const { app, win } = await launch();
  const A = (...args) => win.evaluate((x) => pai.automations(...x), args);
  const gm = await win.evaluate(() => pai.accounts('gmailConnect', 'me@gmail.com', 'abcdabcdabcdabcd'));
  assert.ok(gm.ok, JSON.stringify(gm));

  // A digest, run now: searched, papers, written with sources, mailed to the user.
  const d = (await A('save', { kind: 'digest', topics: 'AR/VR, spatial design', time: '23:59', papers: true, mailMe: true })).item;
  const r = await A('run', d.id);
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(searched.slice(0, 2).map((q) => q.replace(/ \d{4}$/, '')), ['AR/VR latest news', 'spatial design latest news']);
  const dg = await A('digest', r.digestId);
  assert.match(dg.markdown, /^## AR\/VR\n- Something new happened \[1\]\./);
  assert.match(dg.markdown, /## New research papers\n- \*\*Fast Splats for AR\*\*/);
  assert.ok(dg.sources.some((s) => s.paper && s.url === 'https://arxiv.org/abs/2612.00001v1'));
  assert.strictEqual(smtp.mails.length, 1);
  assert.deepStrictEqual(smtp.mails[0].to, ['<me@gmail.com>']);
  ok(`a digest: ${searched.length} web searches, a paper from arXiv, written with ${dg.sources.length} sources, and mailed to the user`);

  // Due by schedule: a digest whose time has passed today runs by itself.
  const now = new Date();
  const earlier = `${String(Math.max(0, now.getHours() - (now.getMinutes() ? 0 : 1))).padStart(2, '0')}:00`;
  const due = (await A('save', { kind: 'digest', topics: 'research papers on Gaussian splatting', time: earlier })).item;
  let ran = null;
  for (let i = 0; i < 60 && !(ran && ran.lastResult === 'ok'); i++) { await win.waitForTimeout(500); ran = (await A('list')).items.find((x) => x.id === due.id); }
  assert.strictEqual(ran.lastResult, 'ok', JSON.stringify(ran));
  ok(`a digest due at ${earlier} ran by itself`);

  // A scheduled mail to someone else: waits for approval, then Send; "the next ones by themselves".
  const m = (await A('save', { kind: 'mail', to: 'sam@example.com', subject: 'Design review', instruction: 'Remind Sam about Friday\'s review', time: '23:59' })).item;
  const m1 = await A('run', m.id);
  assert.ok(m1.pendingId, JSON.stringify(m1));
  assert.strictEqual(smtp.mails.length, 1, 'not sent yet');
  const list = await A('list');
  assert.match(list.pending[0].body, /Remind Sam about Friday's review/);
  const sent = await A('decide', m1.pendingId, true, true, `${list.pending[0].body}\n(edited)`);
  assert.ok(sent.ok, JSON.stringify(sent));
  assert.strictEqual(smtp.mails.length, 2);
  assert.deepStrictEqual(smtp.mails[1].to, ['<sam@example.com>']);
  assert.match(Buffer.from(smtp.mails[1].raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8'), /\(edited\)/);
  const m2 = await A('run', m.id);
  assert.ok(m2.ok && !m2.pendingId, JSON.stringify(m2));
  assert.strictEqual(smtp.mails.length, 3);
  ok('a mail to someone else waited for approval; Send sent the edited text; the next one went by itself');

  // A routine: the steps are understood when saved, then run on the phrase.
  const s1 = await A('understand', 'set a timer for 3 minutes');
  assert.deepStrictEqual(s1.action, { action: 'timer', minutes: 3, label: 'Tea' });
  const s2 = await A('understand', 'make my spatial design digest');
  assert.strictEqual(s2.action.action, 'digest');
  const bad = await A('understand', 'tell me a joke');
  assert.strictEqual(bad.action, null);
  const rt = await A('save', { kind: 'routine', phrase: 'good morning', steps: [{ say: 'set a timer for 3 minutes', action: s1.action }, { say: 'make my spatial design digest', action: s2.action }] });
  assert.ok(rt.item, JSON.stringify(rt));
  const g = await ask(win, 'Aeva, good morning');
  assert.match(g.text, /Running “Routine: “good morning””…/);
  assert.match(g.text, /- ✓ set a timer for 3 minutes\n- ✓ make my spatial design digest/);
  ok('a routine: steps understood when saved; "Aeva, good morning" ran them and said how each went');

  // From the chat: a digest the user asked for is set up at once (a small task, no Confirm).
  const c = await ask(win, 'give me a daily digest on AR/VR and spatial design');
  assert.strictEqual(c.actions[0] && c.actions[0].action, 'automation', c.text);
  assert.ok(!c.actions[0].pending && c.actions[0].ok, JSON.stringify(c.actions));
  assert.match(c.actions[0].message, /set up \(Weekdays at 08:00\)/);
  assert.ok((await A('list')).items.some((x) => x.kind === 'digest' && x.time === '08:00' && x.days.join() === '1,2,3,4,5'));
  ok('"give me a daily digest on …" in the chat: set up at once, no Confirm (weekdays at 08:00)');

  // The same digest again: not set up twice.
  const n0 = (await A('list')).items.length;
  const c2 = await ask(win, 'give me a daily digest on AR/VR and spatial design');
  assert.ok(c2.actions[0] && c2.actions[0].ok === false && /already have this digest/.test(c2.actions[0].message), JSON.stringify(c2.actions));
  assert.strictEqual((await A('list')).items.length, n0);
  ok('the same digest asked for again is not set up a second time');

  // "Give me my daily digest": today's, shown in the chat; no new automation, no new searches.
  // A digest set up after its time today runs once at once (lib/automations.js isDue): wait for
  // that run to end, or its searches would be counted below.
  // (It starts on the scheduler's next check, which can be a while on a busy computer: wait for
  // it to have run, not only for nothing to be running.)
  for (let i = 0; i < 480; i++) {
    const items = (await A('list')).items;
    const d = items.find((x) => x.kind === 'digest' && /AR\/VR/.test(JSON.stringify(x)));
    if (d && d.lastRun && !items.some((x) => x.running || x.lastResult === 'running')) break;
    await win.waitForTimeout(250);
  }
  const searchesBefore = searched.length;
  const g1 = await ask(win, 'give me my daily digest');
  assert.match(g1.text, /^\*\*Digest: AR\/VR, spatial design\*\* · today \d\d:\d\d( [AP]M)?\n\n##/, g1.text.slice(0, 200));
  assert.strictEqual(g1.actions.length, 0);
  assert.strictEqual((await A('list')).items.length, n0);
  assert.strictEqual(searched.length, searchesBefore, 'today\'s digest is shown, not made again');
  ok('"give me my daily digest": today\'s digest in the chat, nothing set up, nothing searched again');
  // "Where is the digest of today?": the same, not Google Maps.
  const g2 = await ask(win, 'where is the digest of today?');
  assert.match(g2.text, /^\*\*Digest: AR\/VR, spatial design\*\*/);
  assert.doesNotMatch(JSON.stringify(g2.actions) + ((await win.evaluate(() => pai.browserState())).url || ''), /maps/);
  ok('"where is the digest of today?": the digest, not a map search');
  // One not made yet today: made now, then shown.
  await A('save', { kind: 'digest', topics: 'robotics', time: '23:58' });
  const g3 = await ask(win, 'give me my robotics digest');
  assert.match(g3.text, /^\*\*Digest: robotics\*\* · today/, g3.text.slice(0, 200));
  assert.ok(searched.length > searchesBefore, 'searched for it now');
  ok('"give me my robotics digest" (none today yet): made now and shown');

  // The page.
  await win.evaluate(() => openSettings('automations'));
  await win.waitForTimeout(800);
  const page = await win.evaluate(() => document.querySelector('#automations-body').textContent);
  assert.match(page, /Your automations/);
  assert.match(page, /Recent digests/);
  fs.writeFileSync(path.join(root, 'automations.png'), await win.screenshot());
  ok('the Automations page lists them and the recent digests');
  await app.close();
  server.close(); imap.server.close(); smtp.server.close();
  console.log(`all automation checks passed (screenshot in ${root})`);
})().catch((e) => { console.error(e); server.close(); process.exit(1); });
