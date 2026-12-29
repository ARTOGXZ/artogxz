'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../app/lib/mainchat');
const R = require('../app/renderer/compact');
const { Memory } = require('../app/lib/memory');

const u = (text, extra = {}) => ({ role: 'user', parts: [{ type: 'text', text }], display: { text, thumbs: [], chips: [] }, ...extra });
const a = (text, extra = {}) => ({ role: 'assistant', parts: [{ type: 'text', text }], display: { text }, ...extra });

function fakeVault(files = {}) {
  const map = new Map(Object.entries(files));
  return {
    files: map, unlocked: true,
    find: (rel) => (map.has(rel) ? { rel } : null),
    list: (prefix) => [...map.keys()].filter((k) => k.startsWith(prefix)).map((rel, i) => ({ rel, mtime: 1000 + i })),
    readText: async (rel) => (map.has(rel) ? map.get(rel) : null),
    writeText: async (rel, t) => { map.set(rel, t); },
  };
}

test('main chat: the exchanges behind the newest summary can be looked up', () => {
  const h = [u('Where do we stay?'), a('Hotel Kestrel, room 412.'), u('unanswered'), { role: 'compact', text: 'Trip plan.', count: 3 }, u('And food?'), a('Thai.'), u('ok?')];
  const c = R.forModel(h);
  assert.deepStrictEqual(c.earlier, [{ q: 'Where do we stay?', a: 'Hotel Kestrel, room 412.' }]);
  assert.strictEqual(c.history.length, 3);
  assert.deepStrictEqual(R.forModel([u('x')]).earlier, []);
});

test('main chat: what lies far behind the newest summary rolls into the saved chats', () => {
  const old = Array.from({ length: 170 }, (_, i) => (i % 2 ? a(`a${i}`) : u(`q${i}`)));
  const h = [...old, { role: 'compact', text: 'S', count: 170 }, u('new'), a('yes')];
  const r = R.roll(h);
  assert.strictEqual(r.old.length, 130);
  assert.strictEqual(r.kept[0].display.text, 'q130', 'the last 40 stay on screen, from a question on');
  const c = R.forModel(r.kept);
  assert.deepStrictEqual([c.summary, c.count, c.history.length], ['S', 170, 2], 'the summary and its count stay');
  assert.strictEqual(R.roll(old), null, 'never what no summary stands for');
  assert.strictEqual(R.roll(r.kept), null);
});

test('main chat: a question about an old detail gets that exchange word for word, without a vault', async () => {
  const locked = fakeVault();
  locked.unlocked = false;
  const m = new Memory({ vault: locked });
  const ex = [{ q: 'Where do we stay in Oslo?', a: 'Hotel Kestrel, room 412.' }, { q: 'Tell me a joke', a: 'A cat walks in.' }, { q: 'Budget?', a: `${'filler text here. '.repeat(200)} The Oslo hotel budget is 7,350 kroner.` }];
  const b = await m.earlierBlock('which hotel in Oslo was it?', ex, 'standard');
  assert.match(b, /^\[From the earlier part of this chat, word for word/);
  assert.match(b, /room 412/);
  assert.match(b, /7,350 kroner/, 'a detail deep in a long answer is in the piece shown');
  assert.doesNotMatch(b, /joke/);
  assert.ok(b.indexOf('room 412') < b.indexOf('7,350'), 'in the order they were said');
  assert.strictEqual(await m.earlierBlock('write a poem about rain', ex, 'standard'), '');
  assert.strictEqual(await m.earlierBlock('hotel', [], 'standard'), '');
  assert.strictEqual(locked.files.size, 0, 'nothing written');
});

test('main chat: saved chats come back newest first, a few at a time; equal names do not overwrite', async () => {
  const v = fakeVault();
  let now = new Date(2026, 11, 1, 9, 0);
  const m = new Memory({ vault: v, now: () => now });
  const first = await m.archiveChat([u('Hello there'), a('Hi.\n\nSecond paragraph.')], null);
  const second = await m.archiveChat([u('Hello there'), a('Again.')], null);
  assert.notStrictEqual(first, second);
  for (let d = 2; d < 8; d++) { now = new Date(2026, 11, d, 9, 0); await m.archiveChat([u(`Day ${d}`), a('Yes.')], null); }
  const p = await m.earlierChats(0, 5);
  assert.deepStrictEqual([p.chats.length, p.next, p.more, p.chats[0].title, p.chats[0].when], [5, 5, true, 'Day 7', '2026-12-07 09:00']);
  const q = await m.earlierChats(p.next, 5);
  assert.deepStrictEqual([q.chats.length, q.more], [3, false]);
  assert.ok(q.chats.some((c) => c.messages.length === 2 && c.messages[1].text === 'Hi.\n\nSecond paragraph.'));
});

test('main chat: more than 60 saved chats are searched, by shared words', async () => {
  const files = {};
  files['Chats/2025-01/2025-01-01 09-00 Oslo.md'] = '# Oslo\n\n**You:** Which hotel in Oslo?\n\n**Aeva:** Hotel Kestrel.\n';
  for (let i = 0; i < 90; i++) files[`Chats/2026-01/2026-01-01 10-${String(i).padStart(2, '0')} c${i}.md`] = `# c${i}\n\n**You:** cats ${i}\n\n**Aeva:** meow\n`;
  const m = new Memory({ vault: fakeVault(files) });
  assert.match(await m.pastChatsBlock('which Oslo hotel did we say last time?', 'standard'), /Kestrel/);
});

test('main chat: a phone question is sent with the computer\'s chat, and comes back as an exchange for it', () => {
  const stored = [u('one'), a('two'), { role: 'compact', text: 'S', count: 2 }, u('three'), a('four <do action="volume" level="30"/>', { actions: [] })];
  const question = { role: 'user', parts: [{ type: 'text', text: 'File "a.txt":\n```\nx\n```' }, { type: 'text', text: 'five' }] };
  const c = M.conversation(stored, question);
  assert.strictEqual(c.sentFrom, 3);
  assert.deepStrictEqual(c.history.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.deepStrictEqual([c.summary.text, c.summary.count, c.summary.earlier.length], ['S', 2, 1]);
  const x = new M.Exchange({ stored, sentFrom: c.sentFrom, length: c.history.length, question, mid: 'mid-00000001', device: 'iPhone' });
  assert.strictEqual(x.event({ type: 'delta', content: 'six' }), null);
  assert.strictEqual(x.event({ type: 'compact', covers: 2, text: 'S2', count: 4 }), null);
  const done = x.event({ type: 'done', memory: [] });
  assert.deepStrictEqual(done.user.display, { text: 'five', thumbs: [], chips: ['📱 iPhone', '📄 a.txt'] });
  assert.strictEqual(done.assistant.display.text, 'six');
  assert.deepStrictEqual([done.base, done.compact.from, done.compact.covers], [5, 3, 2]);
  const y = new M.Exchange({ stored: [], sentFrom: 0, length: 1, question, mid: 'm', device: 'x' });
  assert.strictEqual(y.event({ type: 'done', ignored: true }), null);
  assert.strictEqual(y.event({ type: 'done', stopped: true }), null, 'stopped before a word: the phone takes the question back');
});

test('main chat: the phone\'s next question sees an exchange the computer has not saved yet', () => {
  let t = 0;
  const n = new M.Unsaved(() => t);
  n.add({ user: u('q', { mid: 'm1' }), assistant: a('r', { mid: 'm1' }) });
  assert.strictEqual(n.merge([u('a')]).length, 3);
  assert.strictEqual(n.merge([u('a'), u('q', { mid: 'm1' }), a('r', { mid: 'm1' })]).length, 3, 'saved now: not twice');
  assert.strictEqual(n.merge([u('a')]).length, 1);
  n.add({ user: u('q', { mid: 'm2' }), assistant: a('r', { mid: 'm2' }) });
  n.saved([u('q', { mid: 'm2' }), a('r', { mid: 'm2' })]);
  assert.strictEqual(n.merge([]).length, 0, 'saved, then a new chat: it does not come back in that one');
  n.add({ user: u('q', { mid: 'm3' }), assistant: a('r', { mid: 'm3' }) });
  t = 11 * 60 * 1000;
  assert.strictEqual(n.merge([]).length, 0, 'forgotten after 10 minutes');
});

test('main chat: what a phone is shown', () => {
  const many = Array.from({ length: 100 }, (_, i) => (i % 2 ? a(`a${i}`) : u(`q${i}`)));
  const r = M.forPhone([...many, { role: 'compact', text: 'S' }]);
  assert.deepStrictEqual([r.left, r.messages.length, r.messages[79].text], [20, 80, 'a99']);
  const [m] = M.forPhone([a('Done <do action="volume" level="30"/>', { memory: [{ memId: 'secret' }], actions: [{ ok: true, label: 'Volume 30' }] })]).messages;
  assert.doesNotMatch(m.text, /<do/);
  assert.ok(!('memory' in m));
});

test('main chat: with the embedding model, an old exchange is found by meaning; its vectors stay in memory', async () => {
  const v = fakeVault();
  const m = new Memory({ vault: v });
  const vec = (t) => [/(hotel|sleep|room)/i.test(t) ? 1 : 0, /(cat|joke)/i.test(t) ? 1 : 0, 0.1];
  let texts = 0;
  m.setEmbedder({ ready: () => true, embed: async (ts) => { texts += ts.length; return ts.map(vec); }, queryPrefix: 'q: ', documentPrefix: 'd: ', model: 'stand-in', minSimilarity: 0.6 });
  const ex = [{ q: 'Which hotel?', a: 'Kestrel.' }, { q: 'A joke', a: 'A cat walks in.' }];
  const b = await m.earlierBlock('Where do I sleep tonight?', ex, 'standard');
  assert.match(b, /Kestrel/);
  assert.doesNotMatch(b, /cat walks/);
  await m.earlierBlock('Where do I sleep tonight?', ex, 'standard');
  assert.strictEqual(texts, 4, 'the exchanges are read once');
  assert.strictEqual(v.files.size, 0);
});

test('main chat: a phone\'s own chat joins it as whole exchanges, without commands, buttons or files', () => {
  const mid = 'abcdef012345';
  const list = M.fromPhone([
    { role: 'assistant', text: 'no question before it' },
    { role: 'user', mid, text: 'What is <b>bold</b>?' }, { role: 'assistant', text: 'It is `<b>`. <do action="open_url" url="https://x.test"/><do<do>  action="lock_screen"/> <remember section="Personal">x</remember>' , actions: [{ id: 'evil' }], files: [1] },
    { role: 'user', mid: '../bad', text: 'bad id' }, { role: 'assistant', text: 'x' },
    { role: 'system', text: 'x' }, { role: 'user', mid: 'abcdef012346', text: 'unanswered' },
  ], { device: 'iPhone' });
  assert.strictEqual(list.length, 1);
  assert.deepStrictEqual(list[0].user.display.chips, ['📱 iPhone']);
  assert.strictEqual(list[0].user.display.text, 'What is <b>bold</b>?');
  assert.match(list[0].assistant.display.text, /^It is `<b>`\./);
  assert.doesNotMatch(list[0].assistant.display.text, /<do|<\/?remember/);
  assert.deepStrictEqual([list[0].assistant.actions, list[0].assistant.files, list[0].assistant.memory], [[], [], []]);
  assert.strictEqual(M.fromPhone(null).length, 0);
  assert.strictEqual(M.fromPhone(Array.from({ length: 400 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', mid: `phone-${i}-id`, text: 'x' }))).length, 40);
});
