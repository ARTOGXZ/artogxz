'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Mailbox } = require('../app/lib/mailbox');
const { News, parseRss, feedUrls, edition } = require('../app/lib/news');
const { SecretFile } = require('../app/lib/secrets');
const { NetGuard } = require('../app/lib/netguard');
const { makeCert, startImap, sampleMessages } = require('./fixtures/mock-imap-server');
const { memoryCipher } = require('./fixtures/memory-cipher');

const cert = makeCert();

test('mailbox: the newest inbox mails, read or not, without marking anything read', { skip: !cert && 'openssl not available' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-mbox-'));
  const messages = sampleMessages();
  messages.find((m) => m.uid === 3).seen = true;
  const { server, port, log } = await startImap({ cert, messages });
  const accounts = new SecretFile({ dir, name: 'accounts', cipher: memoryCipher(), id: 't' });
  accounts.set('gmail', { user: 'me@gmail.com', password: 'abcdabcdabcdabcd' });
  const mb = new Mailbox({ accounts, guard: new NetGuard({ extra: { mail: ['127.0.0.1'] } }), imap: { host: '127.0.0.1', port, tlsOptions: { ca: cert.cert } } });
  try {
    const list = await mb.recent(8);
    // Promotions and Social are left out; the old mail is in the inbox, so it's there.
    assert.deepStrictEqual(list.map((m) => m.uid).sort((a, b) => a - b), [1, 3, 4, 5, 7, 8]);
    const contract = list.find((m) => m.uid === 1);
    assert.deepStrictEqual([contract.from, contract.address, contract.unread], ['Priya Rao', 'priya@acme-design.com', true]);
    assert.match(contract.text, /sign it by Wednesday/);
    assert.match(contract.open, /^https:\/\/mail\.google\.com\/mail\/\?authuser=me%40gmail\.com#search\/rfc822msgid/);
    assert.strictEqual(list.find((m) => m.uid === 3).unread, false);
    assert.match(list.find((m) => m.uid === 5).warning, /DMARC|address/i);
    assert.ok(!log.some((l) => /^(SELECT|UID STORE)/i.test(l)), 'looking changes nothing');
    assert.ok(log.some((l) => /BODY\.PEEK/.test(l)), 'PEEK: reading does not mark read');

    // Mark read, then archive: the inbox view follows.
    assert.deepStrictEqual(await mb.act(1, 'read'), { ok: true, message: 'Marked as read.' });
    assert.strictEqual((await mb.recent(8)).find((m) => m.uid === 1).unread, false);
    assert.match((await mb.act(4, 'archive')).message, /Archived/);
    assert.ok(!(await mb.recent(8)).some((m) => m.uid === 4), 'archived mail leaves the inbox');
    assert.ok(log.some((l) => /^UID STORE 4 -X-GM-LABELS\.SILENT \(\\Inbox\)/.test(l)), 'archive takes the Inbox label off (not a delete)');
    assert.ok(!log.some((l) => /EXPUNGE|\\Deleted|Trash/i.test(l)), 'nothing is ever deleted');
    await assert.rejects(mb.act(1, 'delete'), /unknown action/);
    await assert.rejects(mb.act('x', 'read'), /no such mail/);
  } finally {
    server.close();
  }
});

test('mailbox: without Gmail connected it says so', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-mbox-'));
  const accounts = new SecretFile({ dir, name: 'accounts', cipher: memoryCipher(), id: 't' });
  await assert.rejects(new Mailbox({ accounts, guard: new NetGuard() }).recent(), /Gmail isn't connected/);
});

const RSS = `<?xml version="1.0"?><rss><channel>
<item><title>Metro line opens in Whitefield - The Hindu</title><link>https://news.google.com/rss/articles/abc</link><pubDate>Fri, 18 Dec 2026 05:00:00 GMT</pubDate><source url="https://www.thehindu.com">The Hindu</source></item>
<item><title><![CDATA[Rain &amp; traffic: what to expect - Deccan Herald]]></title><link>https://news.google.com/rss/articles/def</link><pubDate>Fri, 18 Dec 2026 06:30:00 GMT</pubDate><source url="https://www.deccanherald.com">Deccan Herald</source></item>
<item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Fri, 18 Dec 2026 07:00:00 GMT</pubDate></item>
</channel></rss>`;

test('news: headlines from an RSS feed, newest first, source apart, only https links', () => {
  const items = parseRss(RSS);
  assert.deepStrictEqual(items.map((i) => [i.title, i.source]), [['Rain & traffic: what to expect', 'Deccan Herald'], ['Metro line opens in Whitefield', 'The Hindu']]);
  assert.strictEqual(items[0].at, '2026-12-18T06:30:00.000Z');
  assert.deepStrictEqual(edition('in'), { hl: 'en-IN', gl: 'IN', ceid: 'IN:en' });
  assert.deepStrictEqual(edition(''), { hl: 'en-US', gl: 'US', ceid: 'US:en' });
  const u = feedUrls({ city: 'Bengaluru', countryCode: 'IN' });
  assert.match(u.local, /^https:\/\/news\.google\.com\/rss\/search\?q=Bengaluru\+when%3A1d&hl=en-IN&gl=IN&ceid=IN%3Aen$/);
  assert.match(u.world, /^https:\/\/news\.google\.com\/rss\/headlines\/section\/topic\/WORLD\?hl=en-IN/);
  assert.match(feedUrls({ countryCode: 'IN' }).local, /^https:\/\/news\.google\.com\/rss\?hl=en-IN/);
});

test('news: local and world fetched together, kept 30 minutes, one feed failing is not fatal', async () => {
  const asked = [];
  let t = 0;
  let worldFails = false;
  const news = new News({
    now: () => t,
    fetchFn: async (url) => { asked.push(url); if (worldFails && /WORLD/.test(url)) return { ok: false, status: 503 }; return { ok: true, text: async () => RSS }; },
  });
  const a = await news.get({ city: 'Bengaluru', countryCode: 'IN', label: 'Bengaluru' });
  assert.deepStrictEqual([a.localLabel, a.local.length, a.world.length], ['Bengaluru', 2, 2]);
  t += 10 * 60 * 1000;
  await news.get({ city: 'Bengaluru', countryCode: 'IN' });
  assert.strictEqual(asked.length, 2, 'kept: not fetched again within 30 minutes');
  worldFails = true;
  const c = await news.get({ city: 'Bengaluru', countryCode: 'IN' }, { force: true });
  assert.deepStrictEqual([c.local.length, c.world.length], [2, 0]);
  assert.match(c.error, /503/);
});

test('"check mail" and the like are mail checks; "open mail" and other talk are not', () => {
  const { isMailCheck } = require('../app/lib/mailbox');
  for (const t of ['check mail', 'Check my email', 'check my mails please', 'any new mail?', 'Do I have any new emails?', 'Aeva, check my inbox',
    'can you check my gmail', "what's in my inbox", 'did I get any mail today?', 'show me my unread emails', 'read my mail']) assert.ok(isMailCheck(t), t);
  for (const t of ['open mail', 'open the mail app', 'check the weather', 'send a mail to sam@example.com', 'write an email to my manager',
    'check my mail and reply to Priya about the contract', 'how do I check mail on iPhone']) assert.ok(!isMailCheck(t), t);
});
