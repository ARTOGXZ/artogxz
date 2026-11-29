'use strict';
// Things Aeva can do on the computer, when the model writes a <do> tag (see
// renderer/dotags.js). Only this fixed list exists; there is no way to run other
// commands. Nothing here changes or deletes the user's files.
//
//   open_app      Mac: open -a NAME. Windows: Start-Process, else a Start menu shortcut,
//                 else a Store app with that name. Linux: gtk-launch.
//   open_url      http and https only, in the default browser
//   open_file     a file or folder inside the user's home folder; programs and scripts
//                 are refused
//   find_file     files whose name contains the words, inside the home folder (Mac:
//                 Spotlight; Windows and Linux: a search of the usual folders). The model
//                 gets the paths and can then open one.
//   timer, remind, cancel_timer   kept by the app while it runs (lost if it quits)
//   media         play, pause, toggle, next, previous. Mac: Spotify if it is running,
//                 otherwise Music. Windows: the media keys. Linux: playerctl.
//   volume        level 0-100, up, down, mute. Windows has no exact level: it presses
//                 the volume keys (2% each).
//
// Commands are run with execFile (no shell); values are passed as arguments or, for
// PowerShell, in an environment variable, so a name can't become a command.

const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');
const DoTags = require('../renderer/dotags');

// Opening these would run a program or script.
const BLOCKED = new Set(['app', 'exe', 'bat', 'cmd', 'com', 'command', 'sh', 'bash', 'zsh', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh',
  'msi', 'msp', 'scr', 'pif', 'cpl', 'hta', 'jar', 'pkg', 'mpkg', 'dmg', 'scpt', 'applescript', 'workflow', 'action', 'lnk', 'url', 'reg',
  'py', 'pl', 'rb', 'php', 'tool', 'terminal', 'inf', 'appimage', 'desktop', 'run', 'bin', 'deb', 'rpm', 'iso']);

const APP_NAME = /^[\p{L}\p{N} .&'+()-]{1,60}$/u;
const MAX_TIMER_MS = 24 * 3600 * 1000;
const MAX_REMIND_MS = 7 * 24 * 3600 * 1000;

const MAC_MEDIA = { play: 'play', pause: 'pause', toggle: 'playpause', next: 'next track', previous: 'previous track' };
const WIN_KEYS = { toggle: 0xB3, play: 0xB3, pause: 0xB3, next: 0xB0, previous: 0xB1, mute: 0xAD, down: 0xAE, up: 0xAF };
const LINUX_MEDIA = { play: 'play', pause: 'pause', toggle: 'play-pause', next: 'next', previous: 'previous' };

const WIN_OPEN_APP = `$n = $env:AEVA_ARG
try { Start-Process -FilePath $n -ErrorAction Stop; exit 0 } catch {}
$dirs = @("$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs", "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs")
$l = Get-ChildItem -Path $dirs -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -like "*$n*" } | Sort-Object { $_.BaseName.Length } | Select-Object -First 1
if ($l) { Start-Process -FilePath $l.FullName; exit 0 }
$a = Get-StartApps | Where-Object { $_.Name -like "*$n*" } | Sort-Object { $_.Name.Length } | Select-Object -First 1
if ($a) { Start-Process ("shell:AppsFolder\\" + $a.AppID); exit 0 }
exit 2`;

const WIN_KEYS_SCRIPT = `Add-Type -Name K -Namespace AevaKeys -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'
foreach ($k in $env:AEVA_ARG.Split(',')) { [AevaKeys.K]::keybd_event([byte]$k, 0, 0, [UIntPtr]::Zero); [AevaKeys.K]::keybd_event([byte]$k, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 15 }`;

const WIN_FIND = `$q = $env:AEVA_ARG
$dirs = 'Desktop','Documents','Downloads','Pictures','Music','Videos','OneDrive' | ForEach-Object { Join-Path $env:USERPROFILE $_ } | Where-Object { Test-Path $_ }
Get-ChildItem -Path $dirs -Recurse -Depth 6 -Filter "*$q*" -ErrorAction SilentlyContinue | Select-Object -First 10 -ExpandProperty FullName`;

function macMediaScript(cmd) {
  return [
    'if application "Spotify" is running then',
    `  tell application "Spotify" to ${cmd}`,
    '  return "Spotify"',
    'else',
    `  tell application "Music" to ${cmd}`,
    '  return "Music"',
    'end if',
  ].join('\n');
}

const encodePs = (script) => Buffer.from(script, 'utf16le').toString('base64');

function bool(v) {
  return /^(true|1|yes|on)$/i.test(String(v));
}

// "17:30", "5:30 pm", "2026-12-01 09:00" -> the next such moment after now (local time).
function parseWhen(at, now) {
  const s = String(at || '').trim().toLowerCase();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ t](\d{1,2}):(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    if (m[3].startsWith('p') && h !== 12) h += 12;
    if (m[3].startsWith('a') && h === 12) h = 0;
  }
  if (h > 23 || min > 59) return null;
  const d = new Date(now);
  d.setHours(h, min, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d;
}

const fmtLeft = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

class Actions extends EventEmitter {
  // run(cmd, args, { env, timeout }) -> { code, stdout, stderr }
  constructor({ platform = process.platform, home = require('os').homedir(), run, openPath, openExternal, now = () => Date.now() }) {
    super();
    Object.assign(this, { platform, home: path.resolve(home), run, openPath, openExternal, now });
    this.timers = new Map(); // id -> { id, label, text, due, kind, handle }
    this.nextId = 1;
  }

  ps(script, arg, timeout = 15000) {
    return this.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(script)],
      { env: { ...process.env, AEVA_ARG: String(arg) }, timeout });
  }

  // Inside the home folder, after resolving . and .. (and symbolic links where they exist).
  insideHome(p) {
    let real = path.resolve(p);
    try { real = fs.realpathSync(real); } catch { /* checked for existence later */ }
    let home = this.home;
    try { home = fs.realpathSync(home); } catch { /* keep */ }
    const rel = path.relative(home, real);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? real : null;
  }

  // Carries out one action. Returns { action, label, ok, message }.
  async perform(a) {
    const label = DoTags.describe(a);
    const done = (ok, message) => ({ action: a.action, label, ok, message });
    try {
      switch (a.action) {
        case 'open_app': return done(...await this.openApp(a.name));
        case 'open_url': return done(...await this.openUrl(a.url));
        case 'open_file': return done(...await this.openFile(a.path));
        case 'timer': return done(...this.addTimer(a));
        case 'remind': return done(...this.addReminder(a));
        case 'cancel_timer': return done(...this.cancelTimer(a.label));
        case 'media': return done(...await this.media(a.command));
        case 'volume': return done(...await this.volume(a));
        case 'find_file': return done(true, 'searched');
        default: return done(false, 'unknown action');
      }
    } catch (err) {
      return done(false, err.message);
    }
  }

  // An action whose result the model needs (find_file): a note to continue from.
  async lookup(a) {
    if (a.action !== 'find_file') return { note: '[The app can only look up files.]', ok: false };
    const query = String(a.query || '').replace(/[*?"'`[\]{}<>|\\/:;$%^&~!]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!query) return { ok: false, note: '[File search: no name was given.]' };
    let files = [];
    let error = null;
    try {
      files = await this.findFiles(query);
    } catch (err) {
      error = err.message;
    }
    files = files.map((f) => this.insideHome(f)).filter(Boolean).slice(0, 10);
    const lines = [`[File search added by the app, for names containing "${query}"]`];
    if (error) lines.push(`The search did not work (${error}). Tell the user.`);
    else if (!files.length) lines.push('No files found in the home folder. Tell the user, and suggest other words if it makes sense.');
    else lines.push(...files.map((f, i) => `${i + 1}. ${f}`), 'To open one, write <do action="open_file" path="the full path"/>. Mention which file you opened.');
    return { ok: !error, files, note: lines.join('\n') };
  }

  async findFiles(query) {
    if (this.platform === 'darwin') {
      const r = await this.run('mdfind', ['-onlyin', this.home, '-name', query], { timeout: 8000 });
      return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean).filter((f) => !/\/(Library|\.Trash|node_modules)\//.test(f)).slice(0, 30);
    }
    if (this.platform === 'win32') {
      const r = await this.ps(WIN_FIND, query, 15000);
      return r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    }
    const r = await this.run('find', [this.home, '-maxdepth', '6', '-not', '-path', '*/.*', '-iname', `*${query}*`], { timeout: 10000 });
    return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 30);
  }

  async openApp(name) {
    const n = String(name || '').trim();
    if (!APP_NAME.test(n)) return [false, 'not a valid app name'];
    let r;
    if (this.platform === 'darwin') r = await this.run('open', ['-a', n], { timeout: 15000 });
    else if (this.platform === 'win32') r = await this.ps(WIN_OPEN_APP, n, 20000);
    else r = await this.run('gtk-launch', [n.toLowerCase().replace(/\s+/g, '-')], { timeout: 15000 });
    return r.code === 0 ? [true, `opened ${n}`] : [false, `couldn't find an app called ${n}`];
  }

  async openUrl(url) {
    let u;
    try { u = new URL(String(url || '')); } catch { return [false, 'not a valid web address']; }
    if (!['http:', 'https:'].includes(u.protocol)) return [false, 'only web pages (http and https) can be opened'];
    await this.openExternal(u.toString());
    return [true, `opened ${u.host}`];
  }

  async openFile(p) {
    const raw = String(p || '').replace(/^~(?=$|[\\/])/, this.home);
    if (!raw || !path.isAbsolute(raw)) return [false, 'needs the full path of a file'];
    const real = this.insideHome(raw);
    if (!real) return [false, 'only files in your home folder can be opened'];
    if (!fs.existsSync(real)) return [false, 'that file does not exist'];
    const ext = path.extname(real).slice(1).toLowerCase();
    if (BLOCKED.has(ext)) return [false, 'programs and scripts are not opened, for safety'];
    if (/\.app$/i.test(real) || fs.existsSync(path.join(real, 'Contents', 'Info.plist'))) return [false, 'programs are not opened, for safety'];
    const err = await this.openPath(real);
    return err ? [false, err] : [true, `opened ${path.basename(real)}`];
  }

  async media(command) {
    const cmd = String(command || '').toLowerCase();
    if (!MAC_MEDIA[cmd]) return [false, 'unknown music command'];
    if (this.platform === 'darwin') {
      const r = await this.run('osascript', ['-e', macMediaScript(MAC_MEDIA[cmd])], { timeout: 10000 });
      if (r.code === 0) return [true, `${cmd} in ${r.stdout.trim() || 'Music'}`];
      if (/-1743|not authori[sz]ed/i.test(r.stderr)) return [false, 'macOS did not allow Aeva to control the music app. Allow it in System Settings > Privacy & Security > Automation'];
      return [false, (r.stderr || 'the music app did not respond').trim().split('\n').pop()];
    }
    if (this.platform === 'win32') {
      const r = await this.ps(WIN_KEYS_SCRIPT, String(WIN_KEYS[cmd]));
      // Windows has one play/pause key, so play and pause both toggle.
      return r.code === 0 ? [true, ['play', 'pause'].includes(cmd) ? 'pressed play/pause' : `pressed ${cmd}`] : [false, 'the media key did not work'];
    }
    const r = await this.run('playerctl', [LINUX_MEDIA[cmd]], { timeout: 8000 });
    return r.code === 0 ? [true, cmd] : [false, 'no music player answered (playerctl is needed)'];
  }

  async volume(a) {
    const level = a.level != null && a.level !== '' ? Math.round(Number(a.level)) : null;
    if (level != null && !(level >= 0 && level <= 100)) return [false, 'the volume must be between 0 and 100'];
    const change = String(a.change || '').toLowerCase();
    const mute = a.mute != null ? bool(a.mute) : null;
    if (level == null && mute == null && !['up', 'down'].includes(change)) return [false, 'say a level, up, down or mute'];
    if (this.platform === 'darwin') {
      let script;
      if (mute != null) script = `set volume ${mute ? 'with' : 'without'} output muted`;
      else if (level != null) script = `set volume output volume ${level}`;
      else script = `set volume output volume ((output volume of (get volume settings)) ${change === 'up' ? '+' : '-'} 10)`;
      const r = await this.run('osascript', ['-e', script], { timeout: 8000 });
      return r.code === 0 ? [true, mute != null ? (mute ? 'muted' : 'unmuted') : level != null ? `volume ${level}%` : `volume ${change}`] : [false, 'the volume could not be changed'];
    }
    if (this.platform === 'win32') {
      let keys;
      if (mute != null) keys = [WIN_KEYS.mute];
      else if (level != null) keys = [...Array(50).fill(WIN_KEYS.down), ...Array(Math.round(level / 2)).fill(WIN_KEYS.up)];
      else keys = Array(5).fill(change === 'up' ? WIN_KEYS.up : WIN_KEYS.down);
      const r = await this.ps(WIN_KEYS_SCRIPT, keys.join(','), 20000);
      // The mute key toggles: Windows doesn't say which way it went.
      return r.code === 0 ? [true, mute != null ? 'pressed mute' : level != null ? `volume about ${level}%` : `volume ${change}`] : [false, 'the volume keys did not work'];
    }
    const arg = mute != null ? ['set-sink-mute', '@DEFAULT_SINK@', mute ? '1' : '0']
      : level != null ? ['set-sink-volume', '@DEFAULT_SINK@', `${level}%`] : ['set-sink-volume', '@DEFAULT_SINK@', change === 'up' ? '+10%' : '-10%'];
    const r = await this.run('pactl', arg, { timeout: 8000 });
    return r.code === 0 ? [true, 'volume changed'] : [false, 'the volume could not be changed (pactl is needed)'];
  }

  // ---------- timers and reminders ----------

  schedule(t) {
    const ms = t.due - this.now();
    t.handle = setTimeout(() => {
      this.timers.delete(t.id);
      this.emit('timer', { id: t.id, kind: t.kind, label: t.label, text: t.text });
    }, Math.max(0, ms));
    if (t.handle.unref) t.handle.unref();
    this.timers.set(t.id, t);
    this.emit('change', this.list());
  }

  addTimer(a) {
    const ms = ((Number(a.hours) || 0) * 3600 + (Number(a.minutes) || 0) * 60 + (Number(a.seconds) || 0)) * 1000;
    if (!(ms >= 1000) || ms > MAX_TIMER_MS) return [false, 'a timer can be from 1 second to 24 hours'];
    const label = String(a.label || '').trim().slice(0, 60);
    this.schedule({ id: this.nextId++, kind: 'timer', label, text: '', due: this.now() + ms });
    return [true, `set for ${fmtLeft(ms)}`];
  }

  addReminder(a) {
    const when = parseWhen(a.at, this.now());
    if (!when || Number.isNaN(when.getTime())) return [false, 'the time was not understood'];
    const ms = when.getTime() - this.now();
    if (ms <= 0 || ms > MAX_REMIND_MS) return [false, 'a reminder can be up to 7 days ahead'];
    const text = String(a.text || '').trim().slice(0, 200);
    this.schedule({ id: this.nextId++, kind: 'remind', label: '', text, due: when.getTime() });
    return [true, `set for ${when.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`];
  }

  cancelTimer(label) {
    const want = String(label || '').trim().toLowerCase();
    let n = 0;
    for (const t of [...this.timers.values()]) {
      if (want && !(t.label || t.text).toLowerCase().includes(want)) continue;
      clearTimeout(t.handle);
      this.timers.delete(t.id);
      n++;
    }
    if (n) this.emit('change', this.list());
    return n ? [true, `cancelled ${n}`] : [false, 'no such timer'];
  }

  list() {
    return [...this.timers.values()].sort((x, y) => x.due - y.due)
      .map((t) => ({ id: t.id, kind: t.kind, label: t.label, text: t.text, due: t.due }));
  }

  // For the model: what is running now.
  note() {
    const items = this.list();
    if (!items.length) return '';
    return `Timers and reminders running in the app: ${items.map((t) => (t.kind === 'timer'
      ? `timer${t.label ? ` "${t.label}"` : ''}, ${fmtLeft(t.due - this.now())} left`
      : `reminder "${t.text}" at ${new Date(t.due).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`)).join('; ')}`;
  }

  stopAll() {
    for (const t of this.timers.values()) clearTimeout(t.handle);
    this.timers.clear();
  }
}

// The fixed JSON format a broken tag is restated in (see repairPrompt). The engine turns
// it into a grammar, so the answer can only be one of these actions with valid values.
const ACTION_SCHEMA = {
  type: 'object',
  properties: {
    // Calendar changes are left out: a tag the app can't read is reported, not guessed.
    action: { type: 'string', enum: [...DoTags.ACTIONS.filter((x) => !DoTags.LOOKUPS.includes(x) && !DoTags.CONFIRM.includes(x)), 'none'] },
    name: { type: 'string', maxLength: 60 },
    url: { type: 'string', maxLength: 500 },
    path: { type: 'string', maxLength: 500 },
    hours: { type: 'integer', minimum: 0, maximum: 24 },
    minutes: { type: 'integer', minimum: 0, maximum: 1440 },
    seconds: { type: 'integer', minimum: 0, maximum: 86400 },
    label: { type: 'string', maxLength: 60 },
    at: { type: 'string', maxLength: 20 },
    text: { type: 'string', maxLength: 200 },
    command: { type: 'string', enum: ['play', 'pause', 'toggle', 'next', 'previous'] },
    level: { type: 'integer', minimum: 0, maximum: 100 },
    change: { type: 'string', enum: ['up', 'down'] },
    mute: { type: 'boolean' },
  },
  required: ['action'],
  additionalProperties: false,
};

// Messages asking the model to restate a tag it wrote wrongly. context: the answer around it.
function repairPrompt(raw, context) {
  return [
    {
      role: 'system',
      content: 'You restate one computer action as JSON. Actions: open_app (name), open_url (url), open_file (path), timer (hours, minutes, seconds, label), '
        + 'remind (at as HH:MM or YYYY-MM-DD HH:MM, text), cancel_timer (label), media (command), volume (level, or change, or mute). '
        + 'Keep the values the assistant meant. If it is not one of these actions, use {"action": "none"}.',
    },
    { role: 'user', content: `The assistant wrote: ${String(context).slice(0, 600)}\n\nThe action tag it meant to write: ${String(raw).slice(0, 300)}` },
  ];
}

// The model's JSON -> an action (as if from a tag), or null.
function fromJson(text) {
  let o;
  try { o = JSON.parse(String(text || '').trim()); } catch { return null; }
  if (!o || typeof o !== 'object' || !o.action || o.action === 'none') return null;
  const attrs = Object.entries(o).map(([k, v]) => `${k}="${String(v).replace(/"/g, "'")}"`).join(' ');
  const a = DoTags.toAction(attrs);
  if (!a || DoTags.LOOKUPS.includes(a.action) || DoTags.CONFIRM.includes(a.action)) return null;
  return DoTags.malformed(`<do ${attrs}/>`).length ? null : a;
}

module.exports = { ACTION_SCHEMA, repairPrompt, fromJson, Actions, parseWhen, BLOCKED, APP_NAME, macMediaScript, WIN_OPEN_APP, WIN_KEYS_SCRIPT, WIN_FIND, encodePs };
