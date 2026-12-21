'use strict';
// End-to-end test of the morning summary's widgets (not part of `npm test`); needs openssl:
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/brief-widgets.e2e.js
// Checks: the at-a-glance tiles; the Inbox widget lists the newest mails (not Promotions or
// Social) with unread dots, opens one in place, marks it read and archives it in Gmail (stand-in),
// never deletes, and offers no Reply on a suspicious mail; the News widget shows local headlines
// for the city set in Settings and world headlines, and opens one in Aeva's browser; with the
// vault locked the inbox isn't read at all.
const { _electron, chromium, devices } = require('playwright');
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { makeCert, startImap, sampleMessages } = require('../fixtures/mock-imap-server');
const { SecretFile } = require('../../app/lib/secrets');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-widgets-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
const PHONE_PORT = 19000 + Math.floor(Math.random() * 900);
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({
  hideIp: false, factCheck: false, webSearch: false, briefTime: '23:59', liveInternet: true, remoteAccess: true, remotePort: PHONE_PORT,
  manualLocation: { city: 'Bengaluru', region: 'Karnataka', country: 'India', countryCode: 'IN', lat: 12.97, lon: 77.59, timezone: 'Asia/Kolkata' },
}));

const key = crypto.createHash('sha256').update('e2e-key').digest();
const cipher = {
  available: () => true,
  encrypt(str) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); const body = Buffer.concat([c.update(str, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); },
  decrypt(b) { const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); },
};
const now = new Date();
new SecretFile({ dir: dataDir, name: 'brief', cipher }).set('latest', {
  at: now.toISOString(),
  important: [{ from: 'Priya Rao', address: 'priya@acme-design.com', subject: 'Contract for the logo project', summary: 'Sign the contract by Wednesday.', category: 'people', date: now.toISOString(), open: null }],
  jobs: [], orders: [{ item: 'Logitech MX Master 3S', from: 'Amazon', status: 'Out for delivery', open: null }], careful: [],
  calendar: [{ title: 'Design review', start: now.toISOString(), end: new Date(now.getTime() + 3600000).toISOString() }], errors: [], counts: { mails: 6 }, seconds: 1,
});

// Stand-in Google News.
const newsAsked = [];
const rss = (items) => `<?xml version="1.0"?><rss><channel>${items.map(([t, s, u]) => `<item><title>${t} - ${s}</title><link>${u}</link><pubDate>${now.toUTCString()}</pubDate><source url="https://x">${s}</source></item>`).join('')}</channel></rss>`;
const news = http.createServer((req, res) => {
  newsAsked.push(req.url);
  res.writeHead(200, { 'Content-Type': 'application/rss+xml' });
  if (req.url.startsWith('/rss/search')) res.end(rss([['Metro line opens in Bengaluru', 'The Hindu', 'https://example.org/metro'], ['Rain expected this weekend', 'Deccan Herald', 'https://example.org/rain']]));
  else res.end(rss([['Leaders meet for climate talks', 'Reuters', 'https://example.org/climate'], ['Markets rise in Asia', 'BBC', 'https://example.org/markets']]));
});

const ok = (m) => console.log(`ok - ${m}`);
const wait = async (win, fn, arg, ms = 8000) => {
  for (let i = 0; i < ms / 100; i++) { if (await win.evaluate(fn, arg)) return true; await win.waitForTimeout(100); }
  return false;
};

(async () => {
  const cert = makeCert();
  if (!cert) { console.log('skipped: openssl is needed'); return; }
  const messages = sampleMessages();
  const imap = await startImap({ cert, messages });
  await new Promise((r) => news.listen(0, '127.0.0.1', r));
  const caFile = path.join(root, 'ca.pem');
  fs.writeFileSync(caFile, cert.cert);
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: {
      ...process.env, PORTABLE_AI_ROOT: root, PORTABLE_AI_TEST_NO_LAUNCH: '1', MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2',
      PORTABLE_AI_IMAP_HOST: '127.0.0.1', PORTABLE_AI_IMAP_PORT: String(imap.port), PORTABLE_AI_IMAP_CA: caFile,
      PORTABLE_AI_NEWS: `http://127.0.0.1:${news.address().port}`,
    },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  try {
    for (let i = 0; i < 80; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(500); }
    await win.evaluate(() => openPanelAndFocus());
    assert.ok((await win.evaluate(() => pai.accounts('gmailConnect', 'me@gmail.com', 'abcdabcdabcdabcd'))).ok);
    await win.waitForTimeout(400);
    await win.evaluate(() => openBrief());
    assert.ok(await wait(win, () => document.querySelectorAll('#bs-mailbox .bs-mail').length > 0), 'the inbox loads');

    // At a glance.
    const tiles = await win.evaluate(() => [...document.querySelectorAll('.bs-glance .bs-gt')].map((t) => t.textContent));
    assert.ok(tiles.some((t) => /1event/.test(t)) && tiles.some((t) => /1need you/.test(t)) && tiles.some((t) => /1delivery/.test(t)), tiles.join(' | '));
    assert.ok(await win.evaluate(() => [...document.querySelectorAll('#brief-body > .bs-widget')].length >= 4), 'sections are widgets');
    ok(`at-a-glance tiles (${tiles.length}) and each section as a widget`);

    // The inbox: newest first, no Promotions or Social, unread dots.
    const rows = await win.evaluate(() => [...document.querySelectorAll('#bs-mailbox .bs-mail')].map((r) => ({ uid: Number(r.dataset.uid), unread: r.classList.contains('unread'), text: r.textContent })));
    assert.deepStrictEqual(rows.map((r) => r.uid).sort(), [1, 3, 4, 5, 7, 8], JSON.stringify(rows.map((r) => r.uid)));
    assert.ok(rows.every((r) => r.unread));
    assert.match(await win.evaluate(() => document.querySelector('#bs-mailbox .bs-title').textContent), /6 unread/);
    assert.strictEqual(await win.evaluate(() => [...document.querySelectorAll('#bs-mailbox .bs-mail')].filter((r) => !r.hidden).length), 4, 'four shown at first');
    await win.evaluate(() => document.querySelector('#bs-mailbox .bs-more').click());
    assert.strictEqual(await win.evaluate(() => [...document.querySelectorAll('#bs-mailbox .bs-mail')].filter((r) => !r.hidden).length), 6, 'Show 2 more shows the rest');
    ok('the Inbox widget lists the newest mails without Promotions or Social, all unread (6 unread)');

    // Open one in place.
    const row1 = '#bs-mailbox .bs-mail[data-uid="1"]';
    await win.click(row1);
    const opened = await win.evaluate((s) => { const r = document.querySelector(s); return { open: r.classList.contains('open'), text: r.querySelector('.bs-mail-text').textContent, visible: !r.querySelector('.bs-mail-more').hidden, buttons: [...r.querySelectorAll('.bs-actions button')].map((b) => b.textContent) }; }, row1);
    assert.ok(opened.open && opened.visible && /sign it by Wednesday/.test(opened.text), JSON.stringify(opened));
    assert.deepStrictEqual(opened.buttons, ['Reply', 'Mark read', 'Archive', 'Open in Gmail']);
    fs.writeFileSync(path.join(root, 'widgets-mail.png'), await win.screenshot());
    ok('a tap opens the mail in place, with Reply, Mark read, Archive and Open in Gmail');

    // A suspicious mail: a warning, no Reply.
    await win.click('#bs-mailbox .bs-mail[data-uid="5"]');
    const sus = await win.evaluate(() => { const r = document.querySelector('#bs-mailbox .bs-mail[data-uid="5"]'); return { warn: (r.querySelector('.bs-warn') || {}).textContent || '', buttons: [...r.querySelectorAll('.bs-actions button')].map((b) => b.textContent), oneOpen: document.querySelectorAll('#bs-mailbox .bs-mail.open').length }; });
    assert.ok(sus.warn && !sus.buttons.includes('Reply'), JSON.stringify(sus));
    assert.strictEqual(sus.oneOpen, 1, 'opening one closes the other');
    ok('a suspicious mail shows a warning and offers no Reply; one mail open at a time');

    // Mark read, then archive.
    await win.click(row1);
    await win.click(`${row1} .bs-actions button:nth-child(2)`);
    assert.ok(await wait(win, (s) => !document.querySelector(s).classList.contains('unread'), row1));
    assert.strictEqual(messages.find((m) => m.uid === 1).seen, true);
    assert.match(await win.evaluate(() => document.querySelector('#bs-mailbox .bs-title').textContent), /5 unread/);
    ok('Mark read marks it read in Gmail (stand-in): the dot goes, 5 unread');
    const archive = await win.evaluate((s) => [...document.querySelectorAll(`${s} .bs-actions button`)].find((b) => b.textContent === 'Archive') !== undefined, row1);
    assert.ok(archive);
    await win.evaluate((s) => [...document.querySelectorAll(`${s} .bs-actions button`)].find((b) => b.textContent === 'Archive').click(), row1);
    assert.ok(await wait(win, (s) => !document.querySelector(s), row1));
    assert.strictEqual(messages.find((m) => m.uid === 1).archived, true);
    assert.ok(!imap.log.some((l) => /EXPUNGE|\\Deleted|DELETE|MOVE|COPY/i.test(l)), imap.log.join('\n'));
    const again = await win.evaluate(() => pai.mailboxRecent());
    assert.ok(!again.mails.some((m) => m.uid === 1), 'gone from the inbox');
    ok('Archive takes it out of the inbox in Gmail (stand-in); nothing was deleted, moved or copied');
    assert.match((await win.evaluate(() => pai.mailboxAct(999, 'archive'))).error, /isn't in the list/);
    ok('only a mail that was shown can be acted on');

    // News.
    assert.ok(await wait(win, () => document.querySelectorAll('#bs-news .bs-news').length > 0), 'headlines load');
    await win.evaluate(() => document.querySelector('#bs-news .bs-seg-btn[data-tab="local"]').click());
    const local = await win.evaluate(() => ({ tab: document.querySelector('#bs-news .bs-seg-btn.on').textContent, items: [...document.querySelectorAll('#bs-news .bs-news')].map((r) => r.textContent) }));
    assert.strictEqual(local.tab, 'Bengaluru');
    assert.ok(/Metro line opens in Bengaluru/.test(local.items[0] + local.items[1]) && local.items.join('').includes('The Hindu'), JSON.stringify(local));
    assert.ok(!local.items.join('').includes(' - The Hindu'), 'the source is shown apart from the title');
    const q = new URL(newsAsked.find((u) => u.startsWith('/rss/search')), 'http://x').searchParams;
    assert.strictEqual(q.get('q'), 'Bengaluru when:1d');
    assert.strictEqual(q.get('gl'), 'IN');
    await win.evaluate(() => document.querySelector('#bs-news .bs-seg-btn[data-tab="world"]').click());
    const world = await win.evaluate(() => [...document.querySelectorAll('#bs-news .bs-news')].map((r) => r.textContent).join(' | '));
    assert.match(world, /Leaders meet for climate talks/);
    ok('News: local headlines for the city set in Settings (Bengaluru, India edition) and world headlines');
    await win.evaluate(() => document.querySelector('#bs-news').scrollIntoView({ block: 'center' }));
    await win.waitForTimeout(300);
    fs.writeFileSync(path.join(root, 'widgets-news.png'), await win.screenshot());
    await win.evaluate(() => document.querySelector('#bs-news .bs-news').click());
    fs.writeFileSync(path.join(root, 'widgets-top.png'), await win.screenshot());
    await win.waitForTimeout(1200);
    const st = await win.evaluate(() => pai.browserState());
    assert.ok(st.open !== false && /example\.org\/(climate|markets)/.test(st.url), JSON.stringify(st));
    assert.match((await win.evaluate(() => pai.openNews('https://evil.example/x'))).error, /Not a headline/);
    ok('a headline opens in Aeva\'s browser; an address that wasn\'t a headline is refused');

    // Close a widget after reading: hidden (with its tile) until the next summary.
    await win.evaluate(() => openBrief());
    await win.waitForTimeout(800);
    const vis = () => win.evaluate(() => ({ orders: !document.querySelector('#bs-orders').hidden, tile: !document.querySelector('.bs-gt[data-target="bs-orders"]').hidden, restore: (document.querySelector('.bs-restore:not([hidden])') || {}).textContent || '' }));
    assert.deepStrictEqual(await vis(), { orders: true, tile: true, restore: '' });
    await win.click('#bs-orders .bs-close');
    assert.deepStrictEqual(await vis(), { orders: false, tile: false, restore: 'Show 1 closed widget' });
    await win.evaluate(() => openBrief());
    await win.waitForTimeout(800);
    assert.deepStrictEqual(await vis(), { orders: false, tile: false, restore: 'Show 1 closed widget' }, 'still closed when opened again');
    fs.writeFileSync(path.join(root, 'widgets-closed.png'), await win.screenshot());
    await win.evaluate(() => document.querySelector('.bs-restore').click());
    assert.deepStrictEqual(await vis(), { orders: true, tile: true, restore: '' });
    await win.click('#bs-orders .bs-close');
    await win.evaluate(async () => { app.brief.at = new Date(Date.now() + 1000).toISOString(); openBrief(); });
    await win.waitForTimeout(800);
    assert.strictEqual((await vis()).orders, true, 'a new summary shows it again');
    assert.ok(await win.evaluate(() => document.querySelectorAll('#brief-body > .bs-widget[id] .bs-close').length >= 5), 'every widget has a close button');
    await win.click('.bs-clear-all');
    const cleared = await win.evaluate(() => ({ shown: [...document.querySelectorAll('#brief-body > .bs-widget[id]')].filter((w) => !w.hidden).length, done: !document.querySelector('.bs-cleared').hidden, glance: !document.querySelector('.bs-glance').hidden, all: !document.querySelector('.bs-clear-all').hidden }));
    assert.deepStrictEqual(cleared, { shown: 0, done: true, glance: false, all: false });
    fs.writeFileSync(path.join(root, 'widgets-cleared.png'), await win.screenshot());
    await win.evaluate(() => document.querySelector('.bs-restore').click());
    assert.ok(await win.evaluate(() => [...document.querySelectorAll('#brief-body > .bs-widget[id]')].every((w) => !w.hidden)));
    ok('each widget closes with ×, stays closed until the next summary; "Show 1 closed widget" brings it back; Clear all closes them all ("All cleared"), Show brings them back');

    // "check mail" in the chat: read here and shown in the Inbox, not the Mail app.
    await win.evaluate(() => closeSheets());
    await win.waitForTimeout(400);
    await win.evaluate(() => { document.querySelector('#input').value = 'check mail'; send(); });
    for (let i = 0; i < 60; i++) { if (await win.evaluate(() => !current)) break; await win.waitForTimeout(200); }
    const said = await win.evaluate(() => { const m = history[history.length - 1]; return { text: m.display ? m.display.text : '', actions: m.actions || [] }; });
    assert.match(said.text, /^Your 5 newest mails are all unread, from Amazon\.in, LinkedIn Job Alerts, Amazon Security and 2 more\./, said.text);
    assert.ok(!said.actions.some((a) => a.action === 'open_app'), 'the Mail app is not opened');
    assert.ok(!/contract|delivered today/i.test(said.text), 'no subjects or text in the chat');
    assert.ok(await wait(win, () => !document.querySelector('#sheet-brief').hidden && document.querySelectorAll('#bs-mailbox .bs-mail').length > 0), 'the summary opens at the Inbox');
    ok(`"check mail" reads Gmail here and opens the Inbox widget, not the Mail app: "${said.text.slice(0, 60)}…"`);

    // The phone: the same widgets, from the computer.
    let pinfo = null;
    for (let i = 0; i < 40 && !(pinfo && pinfo.code); i++) { pinfo = await win.evaluate(() => pai.remote('info')); if (!pinfo.code) await win.waitForTimeout(250); }
    const browser = await chromium.launch();
    const phone = await (await browser.newContext({ ...devices['iPhone 13'] })).newPage();
    const perr = [];
    phone.on('pageerror', (e) => perr.push(e.message));
    try {
      await phone.goto(`http://127.0.0.1:${PHONE_PORT}/`);
      await phone.fill('#pair-code', pinfo.code);
      await phone.click('#pair-btn');
      await phone.waitForSelector('#input', { state: 'visible', timeout: 15000 });
      await phone.waitForSelector('#btn-brief', { state: 'visible', timeout: 15000 });
      await phone.click('#btn-brief');
      await phone.waitForSelector('#bs-mailbox .bs-mail', { timeout: 15000 });
      await phone.waitForSelector('#bs-news .bs-news', { timeout: 15000 });
      const p = await phone.evaluate(() => ({
        tiles: document.querySelectorAll('.bs-glance .bs-gt').length,
        widgets: [...document.querySelectorAll('#brief-body > .bs-widget[id]')].map((w) => w.id),
        closes: document.querySelectorAll('#brief-body .bs-close').length,
        unread: document.querySelector('#bs-mailbox .bs-title').textContent,
        news: [...document.querySelectorAll('#bs-news .bs-news')].map((r) => r.textContent).join(' | '),
        wide: document.documentElement.scrollWidth > window.innerWidth,
      }));
      assert.ok(p.tiles >= 3 && ['bs-today', 'bs-mailbox', 'bs-needs', 'bs-orders', 'bs-news'].every((id) => p.widgets.includes(id)) && p.closes >= 5, JSON.stringify(p));
      assert.ok(!p.wide, 'no sideways scrolling');
      assert.match(p.news, /Metro line opens in Bengaluru|Leaders meet/);
      await phone.screenshot({ path: path.join(root, 'phone-top.png') });
      // Open a mail and mark it read from the phone.
      const uid = await phone.evaluate(() => document.querySelector('#bs-mailbox .bs-mail.unread').dataset.uid);
      await phone.click(`#bs-mailbox .bs-mail[data-uid="${uid}"]`);
      assert.ok(await phone.evaluate((u) => !document.querySelector(`#bs-mailbox .bs-mail[data-uid="${u}"] .bs-mail-more`).hidden, uid));
      await phone.screenshot({ path: path.join(root, 'phone-mail.png') });
      await phone.evaluate((u) => [...document.querySelectorAll(`#bs-mailbox .bs-mail[data-uid="${u}"] .bs-actions button`)].find((b) => b.textContent === 'Mark read').click(), uid);
      for (let i = 0; i < 40 && !messages.find((m) => m.uid === Number(uid)).seen; i++) await phone.waitForTimeout(100);
      assert.strictEqual(messages.find((m) => m.uid === Number(uid)).seen, true);
      // Close one, then Clear all.
      await phone.click('#bs-orders .bs-close');
      assert.ok(await phone.evaluate(() => document.querySelector('#bs-orders').hidden && document.querySelector('.bs-gt[data-target="bs-orders"]').hidden));
      await phone.click('.bs-clear-all');
      assert.ok(await phone.evaluate(() => !document.querySelector('.bs-cleared').hidden && [...document.querySelectorAll('#brief-body > .bs-widget[id]')].every((w) => w.hidden)));
      await phone.screenshot({ path: path.join(root, 'phone-cleared.png') });
      await phone.click('.bs-restore');
      await phone.evaluate(() => document.querySelector('#bs-news').scrollIntoView());
      await phone.waitForTimeout(300);
      await phone.screenshot({ path: path.join(root, 'phone-news.png') });
      assert.deepStrictEqual(perr, []);
      ok(`phone: tiles, widgets (${p.widgets.length}) with ×, Inbox (${p.unread.replace(/^Inbox/, '')}) read and marked read from the phone, News, Clear all`);
    } finally {
      await browser.close();
    }

    // Locked: the inbox isn't read.
    const before = imap.log.length;
    assert.ok(!(await win.evaluate(() => pai.vault('create', 'correct horse battery'))).error);
    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(400);
    assert.deepStrictEqual(await win.evaluate(() => pai.mailboxRecent()), { locked: true });
    assert.match((await win.evaluate(() => pai.mailboxAct(3, 'read'))).error, /Unlock/);
    await win.evaluate(() => { closeSheets(); document.querySelector('#input').value = 'any new mail?'; send(); });
    for (let i = 0; i < 60; i++) { if (await win.evaluate(() => !current)) break; await win.waitForTimeout(200); }
    assert.match(await win.evaluate(() => history[history.length - 1].display.text), /only while your vault is unlocked/);
    assert.strictEqual(imap.log.length, before, 'no connection to Gmail while locked');
    await win.evaluate(() => openBrief());
    await win.waitForTimeout(600);
    const lockedPage = await win.evaluate(() => ({ mailbox: Boolean(document.querySelector('#bs-mailbox')), news: Boolean(document.querySelector('#bs-news')), text: document.querySelector('#brief-body').innerText }));
    assert.ok(!lockedPage.mailbox && lockedPage.news && !/Priya|Contract/.test(lockedPage.text), JSON.stringify(lockedPage));
    ok('vault locked: no inbox and "any new mail?" asks to unlock (Gmail isn\'t even contacted); headlines still shown');
    console.log(`all widget checks passed (screenshots in ${root})`);
  } finally {
    await app.close();
    imap.server.close();
    news.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
