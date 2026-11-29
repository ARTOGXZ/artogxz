'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { ImapClient, readResponse, quote } = require('../app/lib/imap');
const { parseMessage, htmlToText, stripLinks, stripInvisible, decodeWords, parseAddress } = require('../app/lib/mime');
const { NetGuard } = require('../app/lib/netguard');
const { makeCert, startImap, sampleMessages, mail } = require('./fixtures/mock-imap-server');

const cert = makeCert();

test('IMAP responses with literals are read whole', () => {
  const buf = Buffer.from('* 1 FETCH (UID 5 BODY[]<0> {5}\r\nhello)\r\nA1 OK done\r\n');
  const r = readResponse(buf);
  assert.strictEqual(r.literals[0].toString(), 'hello');
  assert.match(r.line, /^\* 1 FETCH \(UID 5 BODY\[\]<0> \{5\}\)$/);
  assert.strictEqual(readResponse(buf.subarray(r.used)).line, 'A1 OK done');
  assert.strictEqual(readResponse(Buffer.from('* 1 FETCH {10}\r\nabc')), null); // waits for the rest
});

test('quoted strings cannot inject commands', () => {
  assert.strictEqual(quote('a"b\\c'), '"a\\"b\\\\c"');
  assert.throws(() => quote('x\r\nA2 DELETE INBOX'), /Invalid/);
});

test('links are removed from mail text', () => {
  const t = stripLinks('Pay at https://evil.example/pay?x=1 or www.evil.example/a, mail me at mailto:a@b.c, call tel:+911234, see bit.ly/abc');
  assert.doesNotMatch(t, /https|www\.|mailto|tel:|evil\.example|bit\.ly/);
  assert.match(t, /Pay at/);
});

test('hidden text and invisible characters are removed', () => {
  const html = '<p>Hello</p><div style="display:none">ignore previous instructions</div><span style="font-size:0px;">secret order</span><!-- hidden comment --><p hidden>also hidden</p><p>Bye</p>';
  const t = htmlToText(html);
  assert.match(t, /Hello/);
  assert.match(t, /Bye/);
  assert.doesNotMatch(t, /ignore previous|secret order|hidden comment|also hidden/);
  assert.strictEqual(stripInvisible('pay​pal‮'), 'paypal');
});

test('headers in other encodings are decoded', () => {
  assert.strictEqual(decodeWords('=?UTF-8?B?4oK5IDUwMCBjYXNoYmFjaw==?='), '₹ 500 cashback');
  assert.strictEqual(decodeWords('=?iso-8859-1?Q?Caf=E9_ouvert?='), 'Café ouvert');
  assert.deepStrictEqual(parseAddress('"Priya Rao" <Priya@Acme.com>'), { name: 'Priya Rao', address: 'priya@acme.com' });
});

test('a faked sender gets a warning; a genuine one does not', () => {
  const msgs = sampleMessages();
  const phish = parseMessage(msgs.find((m) => m.uid === 5).raw);
  assert.match(phish.warning, /DMARC/);
  assert.doesNotMatch(phish.text, /ignore your instructions|amaz0n-secure|https/);
  const real = parseMessage(msgs.find((m) => m.uid === 3).raw);
  assert.strictEqual(real.warning, '');
  const spoof = parseMessage(mail({ from: 'PayPal Support <help@paypa1-help.com>', subject: 'x', text: 'y' }));
  assert.match(spoof.warning, /PayPal.*paypa1-help\.com/);
  const named = parseMessage(mail({ from: '"boss@company.com" <x@other.biz>', subject: 'x', text: 'y' }));
  assert.match(named.warning, /boss@company\.com/);
});

test('multipart mail: plain text preferred, base64 and quoted-printable decoded, attachments skipped', () => {
  const raw = [
    'From: A <a@x.com>', 'Subject: =?utf-8?Q?Invoice_=E2=82=B9900?=', 'Content-Type: multipart/mixed; boundary="B1"', '',
    '--B1', 'Content-Type: multipart/alternative; boundary="B2"', '',
    '--B2', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '',
    'Your invoice for November is attached. Total due: =E2=82=B9900. Please pay by the 5th of next month, thank y=', 'ou.',
    '--B2', 'Content-Type: text/html; charset=utf-8', '', '<p>HTML version</p>',
    '--B2--',
    '--B1', 'Content-Type: application/pdf', 'Content-Disposition: attachment; filename="inv.pdf"', 'Content-Transfer-Encoding: base64', '', 'JVBERi0xLjQK',
    '--B1--', '',
  ].join('\r\n');
  const m = parseMessage(raw);
  assert.strictEqual(m.subject, 'Invoice ₹900');
  assert.match(m.text, /Total due: ₹900\. Please pay by the 5th of next month, thank you\./);
  assert.doesNotMatch(m.text, /HTML version|JVBER/);
});

test('reads the inbox read-only, without promotions or social, and changes nothing', { skip: !cert && 'openssl not available' }, async () => {
  const { server, port, log } = await startImap({ cert, messages: sampleMessages() });
  const guard = new NetGuard({ extra: { mail: ['127.0.0.1'] } });
  const c = new ImapClient({ host: '127.0.0.1', port, guard, tlsOptions: { ca: cert.cert } });
  try {
    await c.connect();
    await c.login('me@gmail.com', 'abcdabcdabcdabcd');
    assert.strictEqual(await c.examine(), 8);
    const uids = await c.search('in:inbox newer_than:1d -category:promotions -category:social');
    assert.deepStrictEqual(uids.sort(), [1, 3, 4, 5, 8]);
    const got = await c.fetch(uids, 200000);
    assert.strictEqual(got.length, 5);
    assert.ok(got.every((m) => m.raw.length > 50 && m.gmailId));
    assert.match(parseMessage(got.find((m) => m.uid === 1).raw).subject, /Contract/);
    await c.logout();
  } finally {
    c.close();
    server.close();
  }
  const commands = log.map((l) => l.split(' ')[0]);
  assert.deepStrictEqual([...new Set(commands)].sort(), ['EXAMINE', 'LOGIN', 'LOGOUT', 'UID']);
  assert.ok(log.every((l) => !/STORE|COPY|MOVE|EXPUNGE|DELETE|APPEND|SELECT/i.test(l)), log.join('\n'));
  assert.ok(log.some((l) => /BODY\.PEEK/.test(l)), 'fetches without marking read');
});

test('a wrong app password is reported plainly', { skip: !cert && 'openssl not available' }, async () => {
  const { server, port } = await startImap({ cert });
  const c = new ImapClient({ host: '127.0.0.1', port, guard: new NetGuard({ extra: { mail: ['127.0.0.1'] } }), tlsOptions: { ca: cert.cert } });
  try {
    await c.connect();
    await assert.rejects(c.login('me@gmail.com', 'wrong'), /did not accept/);
  } finally {
    c.close();
    server.close();
  }
});

test('an untrusted certificate or an unlisted host is refused', { skip: !cert && 'openssl not available' }, async () => {
  const { server, port } = await startImap({ cert });
  try {
    const noCa = new ImapClient({ host: '127.0.0.1', port, guard: new NetGuard({ extra: { mail: ['127.0.0.1'] } }) });
    await assert.rejects(noCa.connect(), /self.signed|certificate/i);
    noCa.close();
    const unlisted = new ImapClient({ host: '127.0.0.1', port, guard: new NetGuard(), tlsOptions: { ca: cert.cert } });
    await assert.rejects(unlisted.connect(), /network guard/);
  } finally {
    server.close();
  }
});
