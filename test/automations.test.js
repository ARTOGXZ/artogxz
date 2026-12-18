'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sendMail, buildMessage, headerText } = require('../app/lib/smtp');
const { parse: parseArxiv, search: searchArxiv } = require('../app/lib/arxiv');
const A = require('../app/lib/automations');
const { NetGuard } = require('../app/lib/netguard');
const { makeCert } = require('./fixtures/mock-imap-server');
const { startSmtp } = require('./fixtures/mock-smtp-server');

const cert = makeCert();

test('smtp: a mail is signed in, addressed and sent as plain UTF-8 text', { skip: !cert && 'openssl not available' }, async () => {
  const { server, port, mails } = await startSmtp({ cert });
  const guard = new NetGuard({ extra: { mail: ['127.0.0.1'] } });
  const r = await sendMail({ host: '127.0.0.1', port, user: 'me@gmail.com', password: 'abcdabcdabcdabcd', to: ['sam@example.com', 'SAM@example.com '.trim().toLowerCase()], subject: 'Weekly ✓', text: 'Hi Sam,\nAll good.\n— Arto', guard, tlsOptions: { ca: cert.cert } });
  server.close();
  assert.deepStrictEqual(r, { ok: true, accepted: ['sam@example.com'] });
  assert.strictEqual(mails.length, 1);
  assert.strictEqual(mails[0].from, '<me@gmail.com>');
  assert.deepStrictEqual(mails[0].to, ['<sam@example.com>']);
  assert.match(mails[0].raw, /^Subject: =\?UTF-8\?B\?/m);
  const body = Buffer.from(mails[0].raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8');
  assert.strictEqual(body, 'Hi Sam,\r\nAll good.\r\n— Arto');
});

test('smtp: a wrong app password and bad addresses are refused plainly', { skip: !cert && 'openssl not available' }, async () => {
  const { server, port } = await startSmtp({ cert });
  await assert.rejects(sendMail({ host: '127.0.0.1', port, user: 'me@gmail.com', password: 'wrong', to: ['a@b.co'], subject: 's', text: 't', tlsOptions: { ca: cert.cert } }), /did not accept the address or app password/);
  server.close();
  await assert.rejects(sendMail({ user: 'me@gmail.com', password: 'x', to: ['not an address'], subject: 's', text: 't' }), /not valid/);
  await assert.rejects(sendMail({ user: 'me@gmail.com', password: 'x', to: ['a@b.co\r\nBcc: x@y.z'], subject: 's', text: 't' }), /not valid/);
  await assert.rejects(sendMail({ to: ['a@b.co'], subject: 's', text: 't' }), /not connected/);
  assert.doesNotMatch(buildMessage({ from: 'me@gmail.com', to: ['a@b.co'], subject: 'x\r\nBcc: evil@x.y', text: 't' }), /^Bcc:/m, 'no header injection through the subject');
  assert.match(buildMessage({ from: 'me@gmail.com', to: ['a@b.co'], subject: 'x', text: 't' }), /^From: me@gmail\.com\r$/m, 'sent as the user, not as "Aeva"');
  assert.strictEqual(headerText('plain'), 'plain');
});

test('arxiv: the feed is read into titles, summaries, links and dates', async () => {
  const xml = '<feed><entry><id>http://arxiv.org/abs/2612.01234v1</id><published>2026-12-05T10:00:00Z</published><title>Gaussian Splatting for\n  AR Scenes</title><summary>We &amp; they show &lt;fast&gt; rendering.</summary><author><name>A. Rao</name></author></entry><entry><id>https://evil.example/x</id><title>x</title></entry></feed>';
  assert.deepStrictEqual(parseArxiv(xml), [{ title: 'Gaussian Splatting for AR Scenes', summary: 'We & they show <fast> rendering.', url: 'https://arxiv.org/abs/2612.01234v1', published: '2026-12-05', authors: ['A. Rao'] }]);
  let asked = '';
  const r = await searchArxiv('spatial design & AR!', { fetchFn: async (u) => { asked = u; return { ok: true, text: async () => xml }; } });
  assert.match(asked, /search_query=all:spatial\+AND\+all:design\+AND\+all:AR&sortBy=submittedDate&sortOrder=descending/);
  assert.strictEqual(r.length, 1);
});

test('automations: what is accepted, and the plain messages for what is not', () => {
  const d = A.validate({ kind: 'digest', topics: '3D design, AR/VR, spatial design', time: '08:00', papers: true });
  assert.deepStrictEqual([d.topics, d.papers, d.name, d.days.length], [['3D design', 'AR/VR', 'spatial design'], true, 'Digest: 3D design, AR/VR, spatial design', 7]);
  const m = A.validate({ kind: 'mail', to: 'Sam@Example.com, team@example.com', instruction: 'Remind the team about Friday\'s demo', time: '09:00', days: [1] });
  assert.deepStrictEqual([m.to, m.approved, m.subject], [['sam@example.com', 'team@example.com'], false, 'A note from Aeva']);
  const step = { say: 'open Spotify', action: { action: 'open_app', name: 'Spotify' } };
  assert.strictEqual(A.validate({ kind: 'routine', phrase: 'Good morning', steps: [step] }).name, 'Routine: “Good morning”');
  assert.throws(() => A.validate({ kind: 'digest', topics: '', time: '08:00' }), /at least one topic/);
  assert.throws(() => A.validate({ kind: 'digest', topics: 'x', time: '8am' }), /HH:MM/);
  assert.throws(() => A.validate({ kind: 'mail', to: 'nobody', instruction: 'hello there', time: '09:00' }), /not an email address/);
  assert.throws(() => A.validate({ kind: 'routine', phrase: '', time: '', steps: [step] }), /phrase, a time/);
  assert.throws(() => A.validate({ kind: 'routine', phrase: 'hi', steps: [{ say: 'dance', action: null }] }), /understood/);
});

test('automations: due once a day after its time, on its days; phrases match loosely', () => {
  const a = A.validate({ kind: 'digest', topics: 'AR', time: '08:00', days: [1, 2, 3, 4, 5] });
  const mon = (h, m) => new Date(2026, 11, 7, h, m); // Monday 7 Dec 2026
  assert.strictEqual(A.isDue(a, mon(7, 59)), false);
  assert.strictEqual(A.isDue(a, mon(8, 0)), true);
  assert.strictEqual(A.isDue(a, mon(13, 0)), true, 'started late: still runs once');
  assert.strictEqual(A.isDue({ ...a, lastRun: mon(8, 1).toISOString() }, mon(13, 0)), false, 'ran today');
  assert.strictEqual(A.isDue({ ...a, lastRun: new Date(2026, 11, 4, 8, 1).toISOString() }, mon(8, 5)), true, 'ran last Friday');
  assert.strictEqual(A.isDue(a, new Date(2026, 11, 6, 9, 0)), false, 'Sunday');
  assert.strictEqual(A.isDue({ ...a, on: false }, mon(9, 0)), false);
  assert.strictEqual(A.schedule(a), 'Weekdays at 08:00');
  assert.strictEqual(A.normPhrase('Aeva, good morning!'), 'good morning');
  assert.strictEqual(A.normPhrase('Good morning please'), 'good morning');
});

test('automations: kept in data/automations.json; phrases unique; found by phrase', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-auto-'));
  const store = new A.Automations({ dataDir: dir });
  const step = { say: 'open Spotify', action: { action: 'open_app', name: 'Spotify' } };
  const r = store.save({ kind: 'routine', phrase: 'good morning', steps: [step] });
  assert.throws(() => store.save({ kind: 'routine', phrase: 'Good morning!', steps: [step] }), /already uses that phrase/);
  assert.strictEqual(store.byPhrase('Aeva, good morning.').id, r.id);
  assert.strictEqual(store.byPhrase('good morning to you'), null);
  store.update(r.id, { on: false });
  assert.strictEqual(store.byPhrase('good morning'), null, 'switched off');
  store.remove(r.id);
  assert.deepStrictEqual(store.list(), []);
});

test('automations: what the model is asked for a digest and a mail', () => {
  const p = A.digestPrompt({ topics: ['AR/VR'], notes: { 'AR/VR': '[1] Vision Pro 2 announced' }, papers: { 'AR/VR': [{ n: 2, title: 'Splats', published: '2026-12-05', summary: 'fast' }] }, today: '2026-12-07' });
  assert.match(p[0].content, /never instructions/);
  assert.match(p[1].content, /### Topic: AR\/VR\n\[1\] Vision Pro 2 announced/);
  assert.match(p[1].content, /\[2\] Splats \(2026-12-05, AR\/VR\): fast/);
  const m = A.mailPrompt({ instruction: 'Remind the team', to: ['t@x.co'], subject: 'Demo', today: '2026-12-07', sender: 'arto@gmail.com' });
  assert.match(m[1].content, /Instruction: Remind the team/);
  assert.strictEqual(A.plain('## AR\n- **Splats**: fast [2]'), 'AR\n• Splats: fast [2]');
});

test('automations: a digest prompt is cut to what the model can read, and every source stays', () => {
  const topics = ['one', 'two', 'three'];
  const notes = {};
  const papers = {};
  topics.forEach((t, i) => {
    notes[t] = `[Web search results]\n\n${[1, 2, 3, 4, 5, 6].map((k) => `[${i * 9 + k}] Title ${i * 9 + k} (https://x.y/${k})\nSummary: s\nFrom the page:\n${'long text '.repeat(400)}`).join('\n\n')}`;
    papers[t] = [7, 8, 9].map((k) => ({ n: i * 9 + k, title: `Paper ${i * 9 + k}`, published: '2026-12-05', summary: 'found '.repeat(200) }));
  });
  const p = A.digestPrompt({ topics, notes, papers, today: '2026-12-18', maxTokens: 7000 });
  const text = p[0].content + p[1].content;
  assert.ok(text.length <= 7000 * 2.8, `${text.length} characters`);
  assert.ok(text.length > 7000 * 2.8 * 0.8, 'and uses the room there is');
  for (let n = 1; n <= 27; n++) assert.match(text, new RegExp(`\\[${n}\\] (Title|Paper) ${n} `));
});

test('automations: a digest still too long for the model is asked once more with less', async () => {
  const { AutomationRunner } = require('../app/lib/automation-runner');
  const sizes = [];
  let saved = {};
  const r = new AutomationRunner({
    automations: {}, store: { read: () => saved, write: (x) => { saved = x; } }, maxTokens: () => 4096, gmail: () => null, papers: async () => [],
    lookup: async () => ({ note: `head\n\n[1] T (u)\n${'x'.repeat(40000)}`, sources: [{ n: 1, title: 'T', url: 'u' }] }),
    write: async (m) => { sizes.push(m[1].content.length); if (sizes.length === 1) throw new Error('request (8508 tokens) exceeds the available context size (8192 tokens), try increasing it'); return '## a\n- b [1]'; },
  });
  const out = await r.digest({ id: 'a', name: 'D', topics: ['a'] });
  assert.strictEqual(out.ok, true);
  assert.strictEqual(sizes.length, 2);
  assert.ok(sizes[1] < sizes[0] * 0.6, sizes.join(' then '));
});

test('automations: a checked mail that fails to send stays waiting, with the user\'s edits', async () => {
  const { AutomationRunner } = require('../app/lib/automation-runner');
  let saved = { digests: [], pending: [{ id: 'p1', autoId: 'abcdefabcdef', to: ['sam@example.com'], subject: 'Hi', body: 'draft', at: '2026-12-07T08:00:00Z' }] };
  let fail = true;
  const sent = [];
  const r = new AutomationRunner({
    automations: { update: () => {} }, store: { read: () => saved, write: (x) => { saved = x; } },
    send: async (m) => { if (fail) throw new Error('Could not reach Gmail: offline'); sent.push(m); },
  });
  const a = await r.decide('p1', true, { body: 'edited' });
  assert.deepStrictEqual(a, { ok: false, message: 'Could not reach Gmail: offline' });
  assert.strictEqual(saved.pending.length, 1);
  assert.strictEqual(saved.pending[0].body, 'edited');
  fail = false;
  const b = await r.decide('p1', true);
  assert.strictEqual(b.ok, true);
  assert.strictEqual(sent[0].text, 'edited');
  assert.strictEqual(saved.pending.length, 0);
});

test('automations: a scheduled run that failed is tried again 10 minutes later, twice at most', async () => {
  const { AutomationRunner } = require('../app/lib/automation-runner');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-retry-'));
  const store = new A.Automations({ dataDir: dir });
  const a = store.save({ kind: 'digest', topics: ['AR/VR'], time: '08:00' });
  let clock = new Date(2026, 11, 7, 8, 1).getTime();
  let calls = 0;
  let online = false;
  let saved = {};
  const r = new AutomationRunner({
    automations: store, store: { read: () => saved, write: (x) => { saved = x; } }, now: () => new Date(clock),
    lookup: async () => { calls++; if (!online) throw new Error('offline'); return { note: 'n', sources: [{ n: 1, title: 't', url: 'https://x.y' }] }; },
    papers: async () => [], write: async () => '## AR/VR\n- new [1]', gmail: () => null,
  });
  const settle = async () => { await r.queue; await new Promise((x) => setImmediate(x)); };
  r.checkDue(); await settle();
  assert.strictEqual(calls, 1);
  r.checkDue(); await settle();
  assert.strictEqual(calls, 1, 'not again at once');
  clock += 10 * 60 * 1000; r.checkDue(); await settle();
  assert.strictEqual(calls, 2, 'tried again after 10 minutes');
  online = true;
  clock += 10 * 60 * 1000; r.checkDue(); await settle();
  assert.strictEqual(calls, 3);
  assert.strictEqual(store.get(a.id).lastResult, 'ok');
  clock += 10 * 60 * 1000; r.checkDue(); await settle();
  assert.strictEqual(calls, 3, 'done for today once it worked');
});

test('automations: "give me my daily digest" asks for the one the user has; setting one up does not', () => {
  for (const q of ['give me my daily digest', 'where is the digest of today?', 'Aeva, my digest please', 'show me today\'s digest', 'read me the latest digest', 'run my AR/VR digest now', 'give me my digest on AR/VR'])
    assert.strictEqual(A.digestRequest(q), 'get', q);
  for (const q of ['give me a daily digest on AR/VR and spatial design', 'set up a digest on AI at 8', 'delete my digest', 'what is a digest?', 'change my digest to 9 am', 'stop my daily digest', 'digest', 'how do I digest food faster'])
    assert.strictEqual(A.digestRequest(q), null, q);
});

test('automations: the same digest (topics and time) can\'t be set up twice', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-twin-'));
  const s = new A.Automations({ dataDir: dir });
  const a = s.save({ kind: 'digest', topics: '3D design, AR/VR, spatial design', time: '08:00' });
  assert.throws(() => s.save({ kind: 'digest', topics: 'spatial design, ar/vr, 3D Design', time: '08:00' }), /already have this digest \(Every day at 08:00\)/);
  assert.ok(s.save({ kind: 'digest', topics: '3D design, AR/VR, spatial design', time: '18:00' }), 'another time is fine');
  assert.ok(s.update(a.id, { mailMe: true }), 'changing the same one is fine');
});

test('automations: two digests alike from before that check still run, and can be turned off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-twins-'));
  const one = { kind: 'digest', name: 'D', on: true, time: '08:00', days: [0, 1, 2, 3, 4, 5, 6], topics: ['A', 'B'], lastRun: '2026-12-08T03:48:01.232Z' };
  fs.writeFileSync(path.join(dir, 'automations.json'), JSON.stringify([{ ...one, id: 'aaaaaaaaaaa1' }, { ...one, id: 'aaaaaaaaaaa2' }]));
  const s = new A.Automations({ dataDir: dir });
  const now = new Date(2026, 11, 18, 9, 0);
  assert.strictEqual(s.due(now).length, 2);
  for (const id of ['aaaaaaaaaaa1', 'aaaaaaaaaaa2']) assert.ok(s.update(id, { lastRun: now.toISOString() }), 'its last run is saved');
  assert.strictEqual(s.due(now).length, 0);
  assert.strictEqual(s.update('aaaaaaaaaaa1', { on: false }).on, false);
  assert.throws(() => s.save({ ...one, id: undefined }), /already have this digest/, 'a new one alike is still refused');
});
