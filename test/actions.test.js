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
  const docs = path.join(home, 'Documents');
  fs.mkdirSync(docs);
  fs.writeFileSync(path.join(docs, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(docs, 'run.command'), 'x');
  fs.mkdirSync(path.join(docs, 'Thing.app', 'Contents'), { recursive: true });
  fs.writeFileSync(path.join(docs, 'Thing.app', 'Contents', 'Info.plist'), 'x');
  assert.strictEqual((await a.perform({ action: 'open_file', path: '/etc/hosts' })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: path.join(home, '..', '..', 'etc', 'hosts') })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: path.join(docs, 'run.command') })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: path.join(docs, 'Thing.app') })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: path.join(docs, 'missing.txt') })).ok, false);
  assert.strictEqual((await a.perform({ action: 'open_file', path: 'notes.txt' })).ok, false); // relative
  assert.deepStrictEqual(opened, []);
  const ok = await a.perform({ action: 'open_file', path: path.join(docs, 'notes.txt') });
  assert.strictEqual(ok.ok, true);
  assert.strictEqual(opened.length, 1);
  assert.strictEqual((await a.perform({ action: 'open_url', url: 'https://example.com/a?b=1' })).ok, true);
  assert.strictEqual(opened[1], 'https://example.com/a?b=1');
  assert.strictEqual((await a.perform({ action: 'open_url', url: 'https://user:pw@example.com/' })).ok, false, 'no credentials in addresses');
  fs.rmSync(home, { recursive: true, force: true });
});

test('allow list: only files in the user\'s own folders open; not the rest of the home folder, hidden files or links out', async () => {
  const { a, home, opened } = setup('darwin');
  const docs = path.join(home, 'Documents');
  fs.mkdirSync(path.join(docs, '.secret'), { recursive: true });
  fs.mkdirSync(path.join(home, '.ssh'));
  fs.mkdirSync(path.join(home, 'Library', 'Preferences'), { recursive: true });
  fs.mkdirSync(path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'), { recursive: true });
  fs.writeFileSync(path.join(home, '.ssh', 'id_ed25519'), 'key');
  fs.writeFileSync(path.join(home, 'Library', 'Preferences', 'x.plist'), 'x');
  fs.writeFileSync(path.join(home, 'loose.txt'), 'x');
  fs.writeFileSync(path.join(docs, '.secret', 'a.txt'), 'x');
  fs.writeFileSync(path.join(docs, '.env'), 'x');
  fs.writeFileSync(path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'plan.pdf'), 'x');
  fs.symlinkSync(path.join(home, '.ssh'), path.join(docs, 'keys')); // a link from Documents to ~/.ssh
  const refused = async (p, why) => {
    const r = await a.perform({ action: 'open_file', path: p });
    assert.strictEqual(r.ok, false, p);
    if (why) assert.match(r.message, why);
  };
  await refused(path.join(home, '.ssh', 'id_ed25519'), /only files in Documents/);
  await refused(path.join(home, 'Library', 'Preferences', 'x.plist'));
  await refused(path.join(home, 'loose.txt'));
  await refused(path.join(docs, '.secret', 'a.txt'), /hidden/);
  await refused(path.join(docs, '.env'), /hidden/);
  await refused(path.join(docs, 'keys', 'id_ed25519'));
  await refused('~/.ssh/id_ed25519');
  assert.deepStrictEqual(opened, []);
  const icloud = await a.perform({ action: 'open_file', path: path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'plan.pdf') });
  assert.strictEqual(icloud.ok, true, 'iCloud Drive is one of the places');
  // preview() makes the same checks, and names the file and folder for the Confirm card.
  assert.deepStrictEqual(await a.preview({ action: 'open_file', path: path.join(home, '.ssh', 'id_ed25519') }), { ok: false, message: 'only files in Documents, iCloud Drive can be opened' });
  const p = await a.preview({ action: 'open_file', path: path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'plan.pdf') });
  assert.deepStrictEqual(p, { ok: true, text: 'Open “plan.pdf” (in iCloud Drive)' });
  fs.rmSync(home, { recursive: true, force: true });
});

test('preview: what the user confirms for apps, web pages and shortcuts; nothing runs', async () => {
  const { a, calls, opened } = setup('darwin', { shortcuts: { code: 0, stdout: 'Focus On\nSend Report\n', stderr: '' } });
  assert.deepStrictEqual(await a.preview({ action: 'open_app', name: 'Safari' }), { ok: true, text: 'Open the app “Safari”' });
  assert.strictEqual((await a.preview({ action: 'open_app', name: 'x; rm -rf ~' })).ok, false);
  const u = await a.preview({ action: 'open_url', url: 'https://evil.example/?q=my%20calendar' });
  assert.deepStrictEqual(u, { ok: true, text: 'Open https://evil.example/?q=my%20calendar in your web browser' }, 'the whole address is shown');
  assert.strictEqual((await a.preview({ action: 'open_url', url: 'file:///etc/passwd' })).ok, false);
  assert.deepStrictEqual(await a.preview({ action: 'shortcut', name: 'send report' }), { ok: true, text: 'Run your shortcut “Send Report”' });
  assert.strictEqual((await a.preview({ action: 'shortcut', name: 'Erase Disk' })).ok, false);
  assert.strictEqual((await a.preview({ action: 'timer', minutes: 5 })).ok, false, 'only the ask-first actions');
  assert.ok(calls.every((c) => c.cmd === 'shortcuts' && c.args[0] === 'list'), 'only the list of shortcuts was read');
  assert.deepStrictEqual(opened, []);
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

test('reminders: cancelled by id, and restored after a restart (missed ones fire at once)', async () => {
  const { a } = setup('linux');
  const fired = [];
  a.on('timer', (t) => fired.push(t));
  const now = Date.now();
  a.restore([
    { kind: 'remind', text: 'Missed call', due: now - 3600 * 1000 },
    { kind: 'remind', text: 'Later', due: now + 3600 * 1000 },
    { kind: 'remind', text: 'Too old', due: now - 8 * 86400 * 1000 },
    { kind: 'timer', label: 'Tea', due: now + 1000 },
    null,
  ]);
  assert.deepStrictEqual(a.list().map((t) => t.text), ['Missed call', 'Later']);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(fired.map((t) => [t.text, t.missed]), [['Missed call', true]]);
  const [later] = a.list();
  assert.strictEqual(a.cancelId(later.id), true);
  assert.strictEqual(a.cancelId(later.id), false);
  assert.strictEqual(a.list().length, 0);
  a.stopAll();
});

test('reminder times: 24-hour, am/pm, dates, and the next such moment', () => {
  const now = new Date(2026, 10, 28, 15, 0).getTime();
  assert.strictEqual(parseWhen('17:30', now).getTime(), new Date(2026, 10, 28, 17, 30).getTime());
  assert.strictEqual(parseWhen('9:00', now).getTime(), new Date(2026, 10, 29, 9, 0).getTime()); // tomorrow
  assert.strictEqual(parseWhen('5:30 pm', now).getTime(), new Date(2026, 10, 28, 17, 30).getTime());
  assert.strictEqual(parseWhen('12 am', now).getTime(), new Date(2026, 10, 29, 0, 0).getTime());
  assert.strictEqual(parseWhen('2026-12-01 09:15', now).getTime(), new Date(2026, 11, 1, 9, 15).getTime());
  assert.strictEqual(parseWhen('2026-02-31 09:00', now), null); // no such day (not 3 March)
  assert.strictEqual(parseWhen('2026-12-01 24:10', now), null);
  assert.strictEqual(parseWhen('13 pm', now), null);
  assert.strictEqual(parseWhen('soon', now), null);
});

test('the model only gets the action rules when actions are on', () => {
  const { systemPrompt } = require('../app/lib/prompt');
  const base = { hw: { identity: { name: 'Mac mini' }, osName: 'macOS', totalRamGB: 16 }, plan: { tier: { label: 'Full' }, model: { name: 'Gemma 4 12B' }, tierId: 'full' }, inputs: ['text'] };
  assert.ok(!systemPrompt(base).includes('<do action='));
  const on = systemPrompt({ ...base, canAct: true, platform: 'darwin' });
  assert.ok(on.includes('<do action="open_app" name="Calculator"/>'));
  assert.match(on, /open any app on this computer by its name/);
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

test('Mac: Shortcuts run only by a name from the user\'s list', async () => {
  let list = 'Focus On\nFocus Off\nMorning Lights\n';
  const { a, calls } = setup('darwin', { shortcuts: (args) => (args[0] === 'list' ? { code: 0, stdout: list, stderr: '' } : { code: 0, stdout: '', stderr: '' }) });
  assert.deepStrictEqual(await a.loadShortcuts(), ['Focus On', 'Focus Off', 'Morning Lights']);
  const r = await a.perform({ action: 'shortcut', name: 'focus on' });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(calls.pop().args, ['run', 'Focus On']); // the exact name from the list
  const missing = await a.perform({ action: 'shortcut', name: 'Delete everything' });
  assert.strictEqual(missing.ok, false);
  assert.match(missing.message, /no shortcut called Delete everything/);
  assert.ok(!calls.some((c) => c.args[0] === 'run' && c.args[1] === 'Delete everything'));
  list += 'New One\n'; // made while Aeva runs: the list is read again
  assert.strictEqual((await a.perform({ action: 'shortcut', name: 'New One' })).ok, true);
  assert.strictEqual((await setup('win32').a.perform({ action: 'shortcut', name: 'x' })).ok, false);
});

test('copy puts text on the clipboard; nothing is typed into other apps', async () => {
  const copied = [];
  const { a } = setup('darwin');
  assert.strictEqual((await a.perform({ action: 'copy', text: 'x' })).ok, false); // no clipboard given
  a.clipboard = (t) => copied.push(t);
  const r = await a.perform({ action: 'copy', text: 'Hello Sam,\nsee you Friday.' });
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(copied, ['Hello Sam,\nsee you Friday.']);
  assert.strictEqual((await a.perform({ action: 'copy', text: '  ' })).ok, false);
  await a.perform({ action: 'copy', text: 'y'.repeat(6000) });
  assert.strictEqual(copied.pop().length, 5000);
});

test('Wi-Fi, dark mode and lock screen use fixed commands on each system', async () => {
  const ports = 'Hardware Port: Ethernet\nDevice: en0\n\nHardware Port: Wi-Fi\nDevice: en1\n';
  let mac = setup('darwin', { networksetup: (args) => (args[0] === '-listallhardwareports' ? { code: 0, stdout: ports, stderr: '' } : { code: 0, stdout: '', stderr: '' }) });
  assert.strictEqual((await mac.a.perform({ action: 'wifi', on: 'false' })).ok, true);
  assert.deepStrictEqual(mac.calls.pop().args, ['-setairportpower', 'en1', 'off']);
  mac = setup('darwin', { networksetup: { code: 0, stdout: 'Hardware Port: Ethernet\nDevice: en0\n', stderr: '' } });
  assert.match((await mac.a.perform({ action: 'wifi', on: 'true' })).message, /no Wi-Fi/);
  mac = setup('darwin', { networksetup: (args) => (args[0] === '-listallhardwareports' ? { code: 0, stdout: ports, stderr: '' } : { code: 0, stdout: 'You cannot set Wi-Fi power because all AirPort network services are disabled.', stderr: '' }) });
  assert.strictEqual((await mac.a.perform({ action: 'wifi', on: 'true' })).ok, false);
  assert.strictEqual((await setup('win32').a.perform({ action: 'wifi', on: 'true' })).ok, false);
  const lin = setup('linux');
  await lin.a.perform({ action: 'wifi', on: 'true' });
  assert.deepStrictEqual(lin.calls.pop(), { cmd: 'nmcli', args: ['radio', 'wifi', 'on'], arg: undefined });

  const dm = setup('darwin');
  await dm.a.perform({ action: 'dark_mode', mode: 'toggle' });
  assert.match(dm.calls.pop().args[1], /set dark mode to not dark mode$/);
  assert.strictEqual((await dm.a.perform({ action: 'dark_mode', mode: 'purple' })).ok, false);
  const dw = setup('win32', { 'powershell.exe': { code: 0, stdout: 'on\r\n', stderr: '' } });
  const w = await dw.a.perform({ action: 'dark_mode', mode: 'on' });
  assert.strictEqual(w.message, 'dark mode on');
  assert.strictEqual(dw.calls.pop().arg, 'on');
  const dl = setup('linux', { gsettings: (args) => ({ code: 0, stdout: args[0] === 'get' ? "'prefer-dark'\n" : '', stderr: '' }) });
  await dl.a.perform({ action: 'dark_mode', mode: 'toggle' });
  assert.deepStrictEqual(dl.calls.pop().args, ['set', 'org.gnome.desktop.interface', 'color-scheme', 'default']);

  for (const [platform, cmd] of [['darwin', 'pmset'], ['win32', 'rundll32.exe'], ['linux', 'loginctl']]) {
    const s = setup(platform);
    assert.strictEqual((await s.a.perform({ action: 'lock_screen' })).ok, true);
    assert.strictEqual(s.calls.pop().cmd, cmd);
  }
});

test('the new actions are parsed, described and offered only where they work', () => {
  const { actionRules } = require('../app/lib/prompt');
  const tags = DoTags.parse('<do action="shortcut" name="Focus On"/><do action="copy" text="hi"/><do action="wifi" on="false"/><do action="dark_mode" mode="on"/><do action="lock_screen"/>');
  assert.deepStrictEqual(tags.map((t) => DoTags.describe(t)), ['Run the shortcut “Focus On”', 'Copy “hi” to the clipboard', 'Wi-Fi off', 'Dark mode on', 'Lock the screen']);
  assert.strictEqual(DoTags.malformed('<do action="wifi"/>').length, 1);
  const mac = actionRules('darwin', ['Focus On']);
  assert.match(mac, /"Focus On"/);
  assert.match(mac, /action="wifi"/);
  assert.doesNotMatch(actionRules('darwin', []), /action="shortcut"/);
  assert.doesNotMatch(actionRules('win32', ['x']), /action="shortcut"|action="wifi"/);
  assert.match(actionRules('win32'), /action="lock_screen"/);
});

test('timers count by the clock: after the computer slept, they are set again from it', async () => {
  // A stand-in clock that jumps ahead, as after an hour of sleep (setTimeout doesn't count it).
  let clock = Date.now();
  const a = new Actions({ platform: 'linux', run: async () => ({ code: 0, stdout: '', stderr: '' }), openPath: async () => '', openExternal: async () => {}, now: () => clock });
  const fired = [];
  a.on('timer', (t) => fired.push(t.label));
  await a.perform({ action: 'timer', minutes: '30', label: 'Slept through' });
  await a.perform({ action: 'timer', minutes: '90', label: 'Later' });
  clock += 3600 * 1000;
  a.resync();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepStrictEqual(fired, ['Slept through']);
  assert.deepStrictEqual(a.list().map((t) => t.label), ['Later']);
  a.stopAll();
});
