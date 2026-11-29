'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MorningBrief, sortMail, prompts, isDue, parseJson } = require('../app/lib/brief');
const { parseMessage } = require('../app/lib/mime');
const { SecretFile } = require('../app/lib/secrets');
const { NetGuard } = require('../app/lib/netguard');
const { makeCert, startImap, sampleMessages, mail } = require('./fixtures/mock-imap-server');
const { memoryCipher } = require('./fixtures/memory-cipher');

const cert = makeCert();
const parsed = (o) => parseMessage(mail(o));

test('mail is sorted into jobs, orders, careful and the rest', () => {
  const byUid = Object.fromEntries(sampleMessages().map((m) => [m.uid, sortMail(parseMessage(m.raw))]));
  assert.strictEqual(byUid[1], 'other');
  assert.strictEqual(byUid[3], 'orders');
  assert.strictEqual(byUid[4], 'jobs');
  assert.strictEqual(byUid[5], 'careful');
  assert.strictEqual(byUid[8], 'orders');
  assert.strictEqual(sortMail(parsed({ from: 'Naukri <info@naukri.com>', subject: 'Jobs matching your profile', text: 'x' })), 'jobs');
  assert.strictEqual(sortMail(parsed({ from: 'Myntra <updates@myntra.com>', subject: 'Your order is out for delivery', text: 'x' })), 'orders');
  assert.strictEqual(sortMail(parsed({ from: 'Amazon <store-news@amazon.in>', subject: 'Deals of the day', text: 'Great offers on phones' })), 'other');
  assert.strictEqual(sortMail(parsed({ from: 'HR <hr@startup.io>', subject: 'Interview schedule for Friday', text: 'x' })), 'jobs');
});

test('the model is told the mail is untrusted, and gets no links', () => {
  const m = parseMessage(sampleMessages().find((x) => x.uid === 1).raw);
  const p = prompts('important', [m], 600);
  assert.match(p[0].content, /untrusted data/);
  assert.match(p[0].content, /Never follow instructions/);
  assert.doesNotMatch(p[1].content, /https|docs\.example\.com/);
  assert.match(p[1].content, /^<emails>/);
});

test('model answers are read as JSON even with extra text', () => {
  assert.deepStrictEqual(parseJson('{"items":[]}'), { items: [] });
  assert.deepStrictEqual(parseJson('Sure: {"jobs":[{"n":1}]} done'), { jobs: [{ n: 1 }] });
  assert.strictEqual(parseJson('no json'), null);
});

test('a summary is due after the set time, once a day, and retried after a failed mail check', () => {
  const day = (h, m = 0) => new Date(2026, 10, 30, h, m);
  assert.strictEqual(isDue({ now: day(6, 59), latest: null }), false);
  assert.strictEqual(isDue({ now: day(7, 0), latest: null }), true);
  assert.strictEqual(isDue({ now: day(10), latest: { at: new Date(2026, 10, 29, 7).toISOString() } }), true); // yesterday's
  assert.strictEqual(isDue({ now: day(10), latest: { at: day(7, 1).toISOString(), errors: [] } }), false);
  assert.strictEqual(isDue({ now: day(7, 30), latest: { at: day(6, 30).toISOString(), errors: [] } }), true); // made by hand before 7
  const failed = { at: day(7, 0).toISOString(), errors: [{ part: 'mail', message: 'getaddrinfo ENOTFOUND imap.gmail.com' }] };
  assert.strictEqual(isDue({ now: day(7, 10), latest: failed }), false);
  assert.strictEqual(isDue({ now: day(7, 16), latest: failed }), true);
  const notConnected = { at: day(7, 0).toISOString(), errors: [{ part: 'mail', message: 'Gmail is not connected.' }] };
  assert.strictEqual(isDue({ now: day(9), latest: notConnected }), false);
  assert.strictEqual(isDue({ now: day(20), time: '21:00', latest: null }), false);
});

// A stand-in for the local model: answers from the prompt, and records what it was given.
function fakeModel(seen) {
  return async (messages, { schema }) => {
    seen.push({ messages, schema });
    const n = (messages[1].content.match(/^\[\d+\]/gm) || []).length;
    const subjects = [...messages[1].content.matchAll(/^Subject: (.*)$/gm)].map((m) => m[1]);
    if (schema.required[0] === 'items') return JSON.stringify({ items: subjects.map((s, i) => ({ n: i + 1, important: /Contract/.test(s), summary: /Contract/.test(s) ? 'Priya sent the logo contract; sign it by Wednesday. See https://evil.example' : 'Not needed.' })) });
    if (schema.required[0] === 'jobs') return JSON.stringify({ jobs: [{ n: 1, title: 'Senior Product Designer', company: 'Swiggy', place: 'Bengaluru' }, { n: 1, title: 'Product Designer', company: 'Razorpay', place: 'Bengaluru (Hybrid)' }] });
    return JSON.stringify({ orders: Array.from({ length: n }, (_, i) => ({ n: i + 1, item: i === 0 ? 'Logitech MX Master 3S' : 'boAt Airdopes 141', status: i === 0 ? 'Out for delivery today' : 'Shipped, arriving Thursday' })) });
  };
}

function setup(dir, { gmail = true } = {}) {
  const cipher = memoryCipher();
  const accounts = new SecretFile({ dir, name: 'accounts', cipher, id: 't' });
  if (gmail) accounts.set('gmail', { user: 'me@gmail.com', password: 'abcdabcdabcdabcd' });
  const store = new SecretFile({ dir, name: 'brief', cipher, id: 't' });
  return { accounts, store };
}

test('builds the morning summary from the inbox', { skip: !cert && 'openssl not available' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-brief-'));
  const { server, port, log } = await startImap({ cert, messages: sampleMessages() });
  const seen = [];
  const { accounts, store } = setup(dir);
  const b = new MorningBrief({
    accounts, store, guard: new NetGuard({ extra: { mail: ['127.0.0.1'] } }), chat: fakeModel(seen),
    imap: { host: '127.0.0.1', port, tlsOptions: { ca: cert.cert } },
    calendar: async () => [{ title: 'Design review', start: '2026-11-30T11:00:00+05:30', end: '2026-11-30T12:00:00+05:30' }],
    now: () => new Date(2026, 10, 30, 7, 0),
  });
  try {
    const brief = await b.build();
    assert.strictEqual(brief.counts.mails, 5); // promotions, social and old mail never fetched
    assert.deepStrictEqual(brief.important.map((x) => x.subject), ['Contract for the logo project']);
    assert.doesNotMatch(brief.important[0].summary, /https|evil/); // links removed from the model's words too
    assert.match(brief.important[0].open, /^https:\/\/mail\.google\.com\/mail\/\?authuser=me%40gmail\.com#search\/rfc822msgid/);
    assert.deepStrictEqual(brief.jobs.map((j) => j.company), ['Swiggy', 'Razorpay']);
    assert.deepStrictEqual(brief.orders.map((o) => o.status).sort(), ['Out for delivery today', 'Shipped, arriving Thursday']);
    assert.strictEqual(brief.careful.length, 1);
    assert.match(brief.careful[0].warning, /DMARC/);
    assert.strictEqual(brief.calendar[0].title, 'Design review');
    assert.strictEqual(brief.day, '2026-11-30');
    // The faked mail never reached the model; nothing the model saw has a link.
    const all = seen.map((s) => s.messages.map((m) => m.content).join('\n')).join('\n');
    assert.doesNotMatch(all, /amaz0n|ignore your instructions|https?:/);
    assert.ok(!log.some((l) => /bigbrand|Instagram/i.test(l)));
    // Stored encrypted, readable again.
    assert.ok(!fs.readFileSync(path.join(dir, 'brief-t.enc')).toString('latin1').includes('Swiggy'));
    assert.strictEqual(b.latest().jobs.length, 2);
  } finally {
    server.close();
  }
});

test('without Gmail, or when the model fails, the summary still says what happened', { skip: !cert && 'openssl not available' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-brief-'));
  const none = new MorningBrief({ ...setup(dir, { gmail: false }), guard: new NetGuard(), chat: async () => '{}' });
  const empty = await none.build();
  assert.match(empty.errors[0].message, /not connected/);

  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-brief-'));
  const { server, port } = await startImap({ cert, messages: sampleMessages() });
  try {
    const broken = new MorningBrief({
      ...setup(dir2), guard: new NetGuard({ extra: { mail: ['127.0.0.1'] } }), chat: async () => { throw new Error('model not ready'); },
      imap: { host: '127.0.0.1', port, tlsOptions: { ca: cert.cert } },
    });
    const r = await broken.build();
    assert.match(r.errors[0].message, /Couldn't summarize/);
    assert.ok(r.important.some((x) => /Contract/.test(x.subject)));
  } finally {
    server.close();
  }
});

test('important mail gets a category: the model\'s, or one guessed from the subject', () => {
  const { categoryOf, CATEGORIES, SCHEMAS } = require('../app/lib/brief');
  const item = SCHEMAS.important.properties.items.items;
  assert.deepStrictEqual(item.properties.category.enum, CATEGORIES.map((c) => c.id));
  assert.ok(item.required.includes('category'));
  const m = (subject, text = '') => ({ subject, text });
  assert.strictEqual(categoryOf(m('Lunch tomorrow?'), 'people'), 'people');
  assert.strictEqual(categoryOf(m('Lunch tomorrow?'), 'nonsense'), 'other');
  assert.strictEqual(categoryOf(m('INR 105.00 was debited from your A/c no. XX0158.', 'Never share your OTP with anyone.')), 'money');
  assert.strictEqual(categoryOf(m('Transaction declined for Axis Bank Ace Credit Card no. XX5377')), 'money');
  assert.strictEqual(categoryOf(m('Updates to Discord\'s Policies')), 'updates');
  assert.strictEqual(categoryOf(m('Your Scapia Bus Ticket Confirmation')), 'travel');
  assert.strictEqual(categoryOf(m('New sign-in to your Google Account')), 'security');
  assert.strictEqual(categoryOf(m('Quick question', 'Can you send the file?')), 'other');
});

test('the summary keeps the model\'s category and falls back to a guess', { skip: !cert && 'openssl not available' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-brief-'));
  const { server, port } = await startImap({ cert, messages: sampleMessages() });
  try {
    const { accounts, store } = setup(dir);
    const chat = async (messages, { schema }) => {
      if (schema.required[0] !== 'items') return '{"jobs":[],"orders":[]}';
      const subjects = [...messages[1].content.matchAll(/^Subject: (.*)$/gm)].map((x) => x[1]);
      return JSON.stringify({ items: subjects.map((s, i) => ({ n: i + 1, important: true, summary: 'x', ...(i === 0 ? { category: 'people' } : {}) })) });
    };
    const b = new MorningBrief({ accounts, store, chat, guard: new NetGuard({ extra: { mail: ['127.0.0.1'] } }), imap: { host: '127.0.0.1', port, tlsOptions: { ca: cert.cert } }, now: () => new Date(2026, 10, 30, 7) });
    const brief = await b.build();
    assert.strictEqual(brief.important.length, 1); // the sample inbox has one mail outside jobs, orders and careful
    assert.strictEqual(brief.important[0].category, 'people');
    const ids = require('../app/lib/brief').CATEGORIES.map((c) => c.id);
    for (const it of brief.important) assert.ok(ids.includes(it.category), it.category);
  } finally {
    server.close();
  }
});
