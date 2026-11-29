'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Actions, parseWhen, encodePs } = require('../app/lib/actions');
const DoTags = require('../app/renderer/dotags');

function setup(platform, results = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-home-'));
  const calls = [];
  const opened = [];
  const a = new Actions({
    platform,
    home,
    run: async (cmd, args, opts) => {
      calls.push({ cmd, args, arg: opts && opts.env ? opts.env.AEVA_ARG : undefined });
      const r = results[cmd];
      return typeof r === 'function' ? r(args) : r || { code: 0, stdout: '', stderr: '' };
    },
    openPath: async (p) => { opened.push(p); return ''; },
    openExternal: async (u) => { opened.push(u); },
  });
  return { a, home, calls, opened };
}
const psScript = (call) => Buffer.from(call.args[call.args.length - 1], 'base64').toString('utf16le');

test('tags: parsed in order, unknown actions dropped, lookups found, shown and stripped', () => {
  const text = 'Opening Safari. <do action="open_app" name="Safari"/> And <do action="rm_rf" path="/"/> a timer <do action=\'timer\' minutes=10 label="Tea"></do>';
  const list = DoTags.parse(text);
  assert.deepStrictEqual(list, [{ action: 'open_app', name: 'Safari' }, { action: 'timer', minutes: '10', label: 'Tea' }]);
  assert.strictEqual(DoTags.findLookup(text), null);
  const look = DoTags.findLookup('Let me look. <do action="find_file" query="budget"/> ignored');
  assert.strictEqual(look.action.query, 'budget');
  assert.strictEqual('Let me look. <do action="find_file" query="budget"/>'.length, look.end);
  const shown = DoTags.display(text, { results: [{ ok: true }, { ok: false, label: 'An action' }, { ok: false }] }); // one result per tag
  assert.ok(shown.includes('🚀 Open Safari ✓'), shown);
  assert.ok(shown.includes('Timer “Tea”: 10 minutes ✗'), shown);
  assert.ok(!/<do/.test(shown));
  assert.strictEqual(DoTags.display('Opening <do action="open_a', { streaming: true }).trim(), 'Opening');
  assert.ok(!/<do|Safari"/.test(DoTags.strip(text)));
});

test('the voice never reads a tag', () => {
  const { SentenceStream } = require('../app/renderer/speech');
  const s = new SentenceStream((t) => DoTags.strip(t));
  const answer = 'Opening Safari now. <do action="open_app" name="Safari"/> Your timer is set. <do action="timer" minutes="5"/>';
  const out = [];
  for (let i = 1; i <= answer.length; i += 5) out.push(...s.push(answer.slice(0, i)));
  out.push(...s.push(answer, true));
  assert.deepStrictEqual(out, ['Opening Safari now.', 'Your timer is set.']);
});

test('Mac: apps, music, volume use open and osascript with fixed scripts', async () => {
  const { a, calls } = setup('darwin', { osascript: { code: 0, stdout: 'Spotify\n', stderr: '' } });
  assert.strictEqual((await a.perform({ action: 'open_app', name: 'Visual Studio Code' })).ok, true);
  assert.deepStrictEqual(calls[0], { cmd: 'open', args: ['-a', 'Visual Studio Code'], arg: undefined });
  const m = await a.perform({ action: 'media', command: 'next' });
  assert.strictEqual(m.message, 'next in Spotify');
  assert.ok(calls[1].args[1].includes('tell application "Spotify" to next track'));
  await a.perform({ action: 'volume', level: '40' });
  assert.deepStrictEqual(calls[2].args, ['-e', 'set volume output volume 40']);
  await a.perform({ action: 'volume', mute: 'true' });
  assert.deepStrictEqual(calls[3].args, ['-e', 'set volume with output muted']);
  await a.perform({ action: 'volume', change: 'down' });
  assert.ok(calls[4].args[1].includes('- 10'));
});

test('Mac: a refused Apple Event says where to allow it', async () => {
  const { a } = setup('darwin', { osascript: { code: 1, stdout: '', stderr: 'execution error: Not authorized to send Apple events to Music. (-1743)' } });
  const r = await a.perform({ action: 'media', command: 'play' });
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /Privacy & Security > Automation/);
});

test('Windows: names go through an environment variable, never into the script', async () => {
  const { a, calls } = setup('win32');
  await a.perform({ action: 'open_app', name: 'Spotify' });
  assert.strictEqual(calls[0].cmd, 'powershell.exe');
  assert.strictEqual(calls[0].arg, 'Spotify');
  assert.ok(psScript(calls[0]).includes('$env:AEVA_ARG'));
  assert.ok(!psScript(calls[0]).includes('Spotify'));
  await a.perform({ action: 'media', command: 'toggle' });
  assert.strictEqual(calls[1].arg, String(0xB3));
  await a.perform({ action: 'volume', level: '30' });
  const keys = calls[2].arg.split(',');
  assert.strictEqual(keys.filter((k) => k === String(0xAE)).length, 50);
  assert.strictEqual(keys.filter((k) => k === String(0xAF)).length, 15);
  assert.strictEqual(encodePs('a'), Buffer.from('a', 'utf16le').toString('base64'));
});

test('refused: odd app names, non-web addresses, files outside home, programs', async () => {
  const { a, home, calls, opened } = setup('darwin');
  for (const name of ['Safari; rm -rf ~', '$(reboot)', 'a'.repeat(61), '']) {
    assert.strictEqual((await a.perform({ action: 'open_app', name })).ok, false, name);
  }
  assert.strictEqual(calls.length, 0);
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'ssh://x', 'not a url']) {
    assert.strictEqual((await a.perform({ action: 'open_url', url })).ok, false, url);
  }
  fs.writeFileSync(path.join(home, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(home, 'run.command'), 'x');
  fs.mkdirSync(path.join(home, 'Thing.app', 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(home, 'Thing.app', 'Contents', 'Info.plist'), 'x');
  assert.strictEqual((await a.perform({ action: 'open_file', path: '/etc/hosts' })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: path.join(home, '..', '..', 'etc', 'hosts') })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: path.join(home, 'run.command') })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: path.join(home, 'Thing.app') })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: path.join(home, 'missing.txt') })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: 'notes.txt' })).ok, false); // relative
  assert.deepStrictEqual(opened, []);
  const ok = await a.perform({ action: 'open_file', path: path.join(home, 'notes.txt') });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(opened.length, 1);
  assert.strictEqual((await a.perform({ action: 'open_url', url: 'https://example.com/a?b=1' })).ok, true);
  assert.strictEqual(opened[1], 'https://example.com/a?b=1');
  fs.rmSync(home, { recursive: true, force: true });
});

test('find_file: Spotlight on a Mac, only files in the home folder go back to the model', async () => {
  let home;
  const env = setup('darwin', {
    mdfind: () => ({ code: 0, stdout: `${home}/Documents/Budget 2026.xlsx\n/etc/budget\n${home}/Library/Caches/budget.db\n`, stderr: '' }),
  });
  home = env.home;
  fs.mkdirSync(path.join(home, 'Documents'));
  fs.writeFileSync(path.join(home, 'Documents', 'Budget 2026.xlsx'), 'x');
  const r = await env.a.lookup({ action: 'find_file', query: 'budget"; rm *' });
  assert.deepStrictEqual(env.calls[0].args, ['-onlyin', home, '-name', 'budget rm']);
  assert.deepStrictEqual(r.files, [fs.realpathSync(path.join(home, 'Documents', 'Budget 2026.xlsx'))]);
  assert.match(r.note, /1\. .*Budget 2026\.xlsx/);
  assert.ok(!r.note.includes('/etc/budget'));
  fs.rmSync(home, { recursive: true, force: true });
});

test('timers and reminders fire, can be cancelled, and are listed for the model', async () => {
  const { a } = setup('linux');
  const fired = [];
  a.on('timer', (t) => fired.push(t));
  assert.strictEqual((await a.perform({ action: 'timer', seconds: '1', label: 'Tea' })).ok, true);
  assert.strictEqual((await a.perform({ action: 'timer', minutes: '30', label: 'Laundry' })).ok, true);
  assert.strictEqual((await a.perform({ action: 'timer', hours: '25' })).ok, false);
  assert.strictEqual((await a.perform({ action: 'timer' })).ok, false);
  assert.match(a.note(), /timer "Tea", 1 s left; timer "Laundry", 30 min left/);
  assert.strictEqual((await a.perform({ action: 'cancel_timer', label: 'laundry' })).ok, true);
  assert.strictEqual(a.list().length, 1);
  await new Promise((r) => setTimeout(r, 1300));
  assert.deepStrictEqual(fired.map((t) => [t.kind, t.label]), [['timer', 'Tea']]);
  assert.strictEqual(a.note(), '');
  assert.strictEqual((await a.perform({ action: 'remind', at: '25:99', text: 'x' })).ok, false);
  assert.strictEqual((await a.perform({ action: 'remind', at: '17:30', text: 'Call Sam' })).ok, true);
  assert.match(a.note(), /reminder "Call Sam"/);
  a.stopAll();
});

test('reminder times: 24-hour, am/pm, dates, and the next such moment', () => {
  const now = new Date(2026, 10, 28, 15, 0).getTime();
  assert.strictEqual(parseWhen('17:30', now).getTime(), new Date(2026, 10, 28, 17, 30).getTime());
  assert.strictEqual(parseWhen('9:00', now).getTime(), new Date(2026, 10, 29, 9, 0).getTime()); // tomorrow
  assert.strictEqual(parseWhen('5:30 pm', now).getTime(), new Date(2026, 10, 28, 17, 30).getTime());
  assert.strictEqual(parseWhen('12 am', now).getTime(), new Date(2026, 10, 29, 0, 0).getTime());
  assert.strictEqual(parseWhen('2026-12-01 09:15', now).getTime(), new Date(2026, 11, 1, 9, 15).getTime());
  assert.strictEqual(parseWhen('13 pm', now), null);
  assert.strictEqual(parseWhen('soon', now), null);
});

test('the model only gets the action rules when actions are on', () => {
  const { systemPrompt } = require('../app/lib/prompt');
  const base = { hw: { identity: { name: 'Mac mini' }, osName: 'macOS', totalRamGB: 16 }, plan: { tier: { label: 'Full' }, model: { name: 'Gemma 4 12B' }, tierId: 'full' }, inputs: ['text'] };
  assert.ok(!systemPrompt(base).includes('<do action='));
  const on = systemPrompt({ ...base, canAct: true, platform: 'darwin' });
  assert.ok(on.includes('<do action="open_app" name="Safari"/>'));
  assert.ok(on.includes('(macOS)'));
});

test('a tag written wrongly is found, and its JSON restatement is checked', () => {
  const { fromJson, ACTION_SCHEMA, repairPrompt } = require('../app/lib/actions');
  const bad = DoTags.malformed('x <do action="open_ap" name="Safari"/> <do action="timer"/> <do action="open_app" name="Mail"/> <do action="volume"/>');
  assert.deepStrictEqual(bad.map((b) => b.raw), ['<do action="open_ap" name="Safari"/>', '<do action="timer"/>', '<do action="volume"/>']);
  assert.deepStrictEqual(fromJson('{"action":"open_app","name":"Safari"}'), { action: 'open_app', name: 'Safari' });
  assert.deepStrictEqual(fromJson('{"action":"volume","mute":true}'), { action: 'volume', mute: 'true' });
  assert.strictEqual(fromJson('{"action":"none"}'), null);
  assert.strictEqual(fromJson('{"action":"open_app"}'), null);        // still missing the name
  assert.strictEqual(fromJson('{"action":"find_file","query":"x"}'), null); // too late to look things up
  assert.strictEqual(fromJson('not json'), null);
  assert.ok(!ACTION_SCHEMA.properties.action.enum.includes('find_file'));
  assert.ok(ACTION_SCHEMA.properties.action.enum.includes('none'));
  const msgs = repairPrompt('<do action="open_ap"/>', 'Opening Safari.');
  assert.strictEqual(msgs.length, 2);
  // The chat shows one line per tag, matched to its result, even for an unknown action.
  const shown = DoTags.display('A <do action="dance"/> B <do action="open_app" name="Mail"/>', { results: [{ action: '', label: 'An action', ok: false }, { action: 'open_app', label: 'Open Mail', ok: true }] });
  assert.ok(shown.includes('⚙️ An action ✗') && shown.includes('🚀 Open Mail ✓'), shown);
});
