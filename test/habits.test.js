'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Habits, keyOf } = require('../app/lib/habits');
const { command } = require('../app/renderer/incognito');
const { NetGuard } = require('../app/lib/netguard');

// A stand-in vault: the same readText/writeText the real one has.
function fakeVault() {
  const files = new Map();
  return { unlocked: true, files, readText: async (p) => (files.has(p) ? files.get(p) : null), writeText: async (p, t) => { files.set(p, t); } };
}
const at = (day, hour) => new Date(2026, 11, day, hour, 10);

test('habits: only the action and a short target are kept, nothing private', () => {
  assert.strictEqual(keyOf({ action: 'open_app', name: 'Spotify' }), 'Spotify');
  assert.strictEqual(keyOf({ action: 'open_url', url: 'https://www.crunchyroll.com/watch/x?y=1' }), 'crunchyroll.com');
  assert.strictEqual(keyOf({ action: 'timer', minutes: '25', label: 'Focus on the tax letter' }), '25 min');
  for (const a of [{ action: 'find_file', query: 'tax 2026' }, { action: 'open_file', path: '/Users/a/secret.pdf' }, { action: 'copy', text: 'hi' },
    { action: 'browser_type', n: 2, text: 'me@x.com' }, { action: 'calendar_add', title: 'Doctor' }]) assert.strictEqual(keyOf(a), '', a.action);
});

test('habits: three times in a month is a habit, with its usual time', async () => {
  let now = at(1, 9);
  const v = fakeVault();
  const h = new Habits({ vault: v, now: () => now });
  for (const d of [1, 2, 3, 4]) { now = at(d, 9); await h.record({ action: 'open_app', name: 'Spotify' }); }
  now = at(5, 21); await h.record({ action: 'timer', minutes: 25 });
  now = at(6, 10);
  const p = await h.patterns();
  assert.strictEqual(p.length, 1, JSON.stringify(p));
  assert.match(p[0].text, /^opens the app Spotify \(4 times in the last 30 days, usually around 09:00/);
  const block = await h.patternsBlock();
  assert.match(block, /The user opens the app Spotify/);
  assert.match(block, /never list these habits unless the user asks/);
  assert.ok(v.files.has('.app/habits.json'), 'kept in the vault');
  assert.doesNotMatch(v.files.get('.app/habits.json'), /label|Focus/);
});

test('habits: nothing kept when turned off, in Incognito, or with the vault locked; forget clears it', async () => {
  const v = fakeVault();
  let on = false;
  const h = new Habits({ vault: v, enabled: () => on });
  assert.strictEqual(await h.record({ action: 'open_app', name: 'Mail' }), false);
  on = true;
  v.unlocked = false;
  assert.strictEqual(await h.record({ action: 'open_app', name: 'Mail' }), false);
  assert.deepStrictEqual(await h.patterns(), []);
  v.unlocked = true;
  for (let i = 0; i < 3; i++) await h.record({ action: 'open_app', name: 'Mail' });
  assert.strictEqual((await h.patterns()).length, 1);
  await h.forgetAll();
  assert.deepStrictEqual(await h.patterns(), []);
  on = false;
  assert.strictEqual(await h.patternsBlock(), '');
});

test('incognito: the phrases, typed or said, and what is not one', () => {
  for (const t of ['Aeva, incognito mode', 'Eva incognito mode.', 'go incognito', 'Turn on incognito mode please', 'incognito']) assert.strictEqual(command(t), 'on', t);
  for (const t of ['Aeva, exit incognito mode', 'incognito mode off', 'leave incognito', 'turn off incognito mode']) assert.strictEqual(command(t), 'off', t);
  for (const t of ['what is incognito mode?', 'open incognito mode in Chrome', 'how do I go incognito on my phone', '']) assert.strictEqual(command(t), '', t);
});

test('incognito: browser visits and searches are not written to network.log; refusals still are', () => {
  const g = new NetGuard();
  let quiet = true;
  g.quiet = () => quiet;
  g.record('browser', 'example.com', true);
  g.record('search', 'html.duckduckgo.com', true);
  g.record('browser', 'evil.example', false, 'not allowed');
  assert.deepStrictEqual(g.recent.map((e) => e.host), ['evil.example']);
  quiet = false;
  g.record('browser', 'example.com', true);
  assert.strictEqual(g.recent.length, 2);
});

test('habits: actions recorded at the same moment are all kept', async () => {
  const { Habits } = require('../app/lib/habits');
  let stored = '[]';
  const vault = { unlocked: true, readText: async () => { await new Promise((r) => setTimeout(r, 5)); return stored; }, writeText: async (_f, t) => { await new Promise((r) => setTimeout(r, 5)); stored = t; } };
  const h = new Habits({ vault, enabled: () => true });
  await Promise.all([h.record({ action: 'open_app', name: 'Spotify' }), h.record({ action: 'open_app', name: 'Notes' }), h.record({ action: 'dark_mode', mode: 'on' })]);
  assert.strictEqual(JSON.parse(stored).length, 3);
});
