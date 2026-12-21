'use strict';
// Bugs found by reading Aeva's own log and code (18 December 2026), each kept from coming back.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MorningBrief } = require('../app/lib/brief');
const { AutomationRunner } = require('../app/lib/automation-runner');
const A = require('../app/lib/automations');
const { Actions } = require('../app/lib/actions');
const { retryOf } = require('../app/lib/retry');
const t = (role, text) => ({ role, parts: [{ type: 'text', text }] });

test('morning summary: mails the model\'s answer leaves out or cuts off are shown by subject, never dropped', async () => {
  const mails = Array.from({ length: 10 }, (_, i) => ({ subject: `Mail ${i + 1}`, text: 'hello', from: { name: 'A', address: 'a@x.co' }, date: '', open: '' }));
  const all = (text) => [...text.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1]));
  const row = (n) => ({ n, important: true, category: 'people', summary: `About ${n}` });
  // Cut off whenever more than 4 mails are asked about at once.
  let b = new MorningBrief({ chat: async (m) => { const ns = all(m[1].content); const s = JSON.stringify({ items: ns.map(row) }); return ns.length > 4 ? s.slice(0, -20) : s; } });
  let rows = await b.ask('important', mails);
  assert.deepStrictEqual(rows.map((r) => r.mail.subject), mails.map((m) => m.subject));
  assert.ok(rows.every((r) => r.summary), 'asked again in smaller parts');
  // Never usable: all of them, by subject.
  b = new MorningBrief({ chat: async () => '' });
  rows = await b.ask('important', mails);
  assert.strictEqual(rows.length, 10);
  assert.ok(rows.every((r) => r.important && r.summary === ''));
  // One left out of a good answer.
  b = new MorningBrief({ chat: async (m) => JSON.stringify({ items: all(m[1].content).filter((n) => n !== 3).map(row) }) });
  rows = await b.ask('important', mails);
  assert.ok(rows.some((r) => r.mail.subject === 'Mail 3'));
});

test('automations: a digest that failed or was cut short today is made again when Aeva starts', async () => {
  for (const [last, again] of [['running', true], ['offline', true], ['ok', false]]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-resume-'));
    const store = new A.Automations({ dataDir: dir });
    const a = store.save({ kind: 'digest', topics: ['AR'], time: '08:00' });
    store.update(a.id, { lastRun: new Date(2026, 11, 18, 8, 0, 30).toISOString(), lastResult: last });
    let calls = 0;
    let saved = {};
    const r = new AutomationRunner({ automations: store, store: { read: () => saved, write: (x) => { saved = x; } }, now: () => new Date(2026, 11, 18, 10, 0), gmail: () => null, papers: async () => [],
      lookup: async () => { calls++; return { note: 'n', sources: [{ n: 1, title: 't', url: 'u' }] }; }, write: async () => '## AR\n- x [1]' });
    r.checkDue(); await new Promise((x) => setImmediate(x)); await r.queue;
    r.checkDue(); await new Promise((x) => setImmediate(x)); await r.queue;
    assert.strictEqual(calls, again ? 1 : 0, last);
  }
});

test('cancel the timer: reminders stay, unless there is no timer', async () => {
  const a = new Actions({ platform: 'darwin', run: async () => '' });
  a.addTimer({ minutes: 5 });
  a.addReminder({ when: 'back', text: 'call Sam' });
  const [ok, msg] = a.cancelTimer('');
  assert.ok(ok);
  assert.match(msg, /1 timer/);
  assert.deepStrictEqual(a.list().map((x) => x.text), ['call Sam']);
  assert.strictEqual(a.cancelTimer('')[0], true);
  assert.strictEqual(a.list().length, 0);
  a.stopAll();
});

test('"try again" said twice asks the real question both times', () => {
  const h = [t('user', 'Who wrote Dune?'), t('assistant', 'x'), t('user', 'Try again'), t('assistant', 'y'), t('user', 'try again')];
  const texts = retryOf(h).pop().parts.map((p) => p.text);
  assert.ok(texts.includes('Who wrote Dune?'), texts.join(' | '));
});

test('a reminder that went off is saved as gone, so it does not come back as "missed" after a restart', async () => {
  const a = new Actions({ platform: 'darwin', run: async () => '' });
  let saved = null;
  a.on('change', (l) => { saved = l; });
  a.restore([{ kind: 'remind', text: 'call Sam', due: Date.now() + 30 }]);
  assert.strictEqual(saved.length, 1);
  await new Promise((r) => setTimeout(r, 80));
  assert.deepStrictEqual(saved, []);
});

test('the date given with web results is the local one, also just after midnight', () => {
  const { formatNote } = require('../app/lib/websearch');
  const { localDay } = require('../app/lib/brief');
  for (const d of [new Date(2026, 11, 18, 0, 30), new Date(2026, 11, 18, 23, 30)]) assert.match(formatNote('q', [{ n: 1, title: 't', url: 'u' }], '', d), new RegExp(`searched on ${localDay(d)}`));
});

test('research: the results are cut to what the model can read', async () => {
  const { Research } = require('../app/lib/research');
  let size = 0;
  let list = [];
  const r = new Research({ store: { read: () => list, write: (l) => { list = l; } }, maxTokens: () => 4096,
    lookup: async (q, first) => ({ note: `head\n\n[${first}] T (u)\n${'x'.repeat(20000)}`, sources: [{ n: first, title: 'T', url: 'u' }] }),
    write: async (m, max) => { if (max === 150) return '{"queries":["a","b"]}'; size = m.reduce((n, x) => n + x.content.length, 0); return 'ok [1]'; } });
  const out = await r.start('topic').done;
  assert.strictEqual(out.ok, true);
  assert.ok(size < (4096 - 900) * 2.8, String(size));
});
