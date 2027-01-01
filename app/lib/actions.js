'use strict';
// Things Aeva can do on the computer, when the model writes a <do> tag (see
// renderer/dotags.js). Only this fixed list exists; there is no way to run other
// commands. Nothing here changes or deletes the user's files.
//
//   open_app      Mac: open -a NAME. Windows: Start-Process, else a Start menu shortcut,
//                 else a Store app with that name. Linux: gtk-launch.
//   open_url      http and https only, in the default browser
//   open_file     a file or folder in the user's own folders (Desktop, Documents, Downloads,
//                 Pictures, Music, Movies/Videos, OneDrive, iCloud Drive), not hidden ones;
//                 programs and scripts are refused
//   find_file     files whose name contains the words, inside the home folder (Mac:
//                 Spotlight; Windows and Linux: a search of the usual folders). The model
//                 gets the paths and can then open one.
//   timer, remind, cancel_timer   kept by the app while it runs (lost if it quits)
//   media         play, pause, toggle, next, previous. Mac: Spotify if it is running,
//                 otherwise Music. Windows: the media keys. Linux: playerctl.
//   volume        level 0-100, up, down, mute. Windows has no exact level: it presses
//                 the volume keys (2% each).
//   shortcut      Mac: runs one of the user's own Shortcuts (Shortcuts app) by its exact
//                 name, only if it is in their list. What it does is what the user built.
//   copy          puts text on the clipboard (instead of typing it into another app,
//                 which could land in a terminal and run)
//   wifi          on or off. Mac: networksetup. Linux: nmcli. Windows needs administrator
//                 rights for this, so it isn't offered there.
//   dark_mode     on, off or toggle. Mac: System Events. Windows: the theme registry
//                 values of the current user. Linux (GNOME): gsettings.
//   dictate       the window listens and writes the user's next words, exactly, into
//                 Documents/Aeva Notes/<date>.txt (lib/notes.js), then opens the note
//   new_chat      the window starts a new, empty chat once the answer has been spoken (the same
//                 as the new-chat button, including its question when the vault is locked)
//   lock_screen   Windows and Linux lock. A Mac turns the screen off, which locks it when
//                 the Mac asks for the password straight away (the usual setting).
//
// Asking first: open_app, open_url, open_file and shortcut are never carried out straight
// from the model's tag. preview() checks the request and says what would happen; main.js
// shows that with Confirm and Cancel, and perform() runs only after Confirm. A web page,
// search result, document or mail that slips an instruction to the model therefore can't
// open a link (which could carry data out in its address), a file or a program by itself.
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
  'py', 'pl', 'rb', 'php', 'tool', 'terminal', 'inf', 'appimage', 'desktop', 'run', 'bin', 'deb', 'rpm', 'iso',
  // Also run code or change the system when opened.
  'msc', 'scf', 'ws', 'wsc', 'chm', 'gadget', 'application', 'appref-ms', 'settingcontent-ms', 'library-ms', 'diagcab', 'mst', 'xbap',
  'ps1xml', 'psc1', 'psd1', 'vhd', 'vhdx', 'img', 'mobileconfig', 'prefpane', 'kext', 'plugin', 'saver', 'xpc', 'csh', 'ksh', 'fish', 'apk']);

const APP_NAME = /^[\p{L}\p{N} .&'+()-]{1,60}$/u;
const ASK_FIRST = ['open_app', 'open_url', 'open_file', 'shortcut'];
const MAX_TIMER_MS = 24 * 3600 * 1000;
const MAX_REMIND_MS = 7 * 24 * 3600 * 1000;

const MAC_MEDIA = { play: 'play', pause: 'pause', toggle: 'playpause', next: 'next track', previous: 'previous track' };
const WIN_KEYS = { toggle: 0xB3, play: 0xB3, pause: 0xB3, next: 0xB0, previous: 0xB1, mute: 0xAD, down: 0xAE, up: 0xAF };
const LINUX_MEDIA = { play: 'play', pause: 'pause', toggle: 'play-pause', next: 'next', previous: 'previous' };

// An app that is already open is brought to the front first (AppActivate matches the start
// of a window title); otherwise it is started.
const WIN_OPEN_APP = `$n = $env:AEVA_ARG
try { if ((New-Object -ComObject WScript.Shell).AppActivate($n)) { exit 0 } } catch {}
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

// Dark mode for the current Windows user: apps and the taskbar. AEVA_ARG: on, off or toggle.
const WIN_DARK = `$k = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
$m = $env:AEVA_ARG
if ($m -eq 'toggle') { $light = (Get-ItemProperty -Path $k -Name AppsUseLightTheme -ErrorAction SilentlyContinue).AppsUseLightTheme; $m = if ($light -eq 0) { 'off' } else { 'on' } }
$v = if ($m -eq 'on') { 0 } else { 1 }
Set-ItemProperty -Path $k -Name AppsUseLightTheme -Value $v -Type DWord
Set-ItemProperty -Path $k -Name SystemUsesLightTheme -Value $v -Type DWord
Write-Output $m`;

const SHORTCUT_NAME = /^[^\n\r\0]{1,100}$/;
const MAX_COPY = 5000;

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
// Reminders for a moment (see Actions.addReminder): app="Figma" or when="back".
const MAX_MOMENT_MS = 30 * 24 * 3600 * 1000; // kept for up to 30 days
const appKey = (s) => String(s || '').toLowerCase().replace(/\.(app|exe)$/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function triggerOf(a) {
  if (a.app && appKey(a.app)) return { app: String(a.app).trim().slice(0, 60) };
  if (/^(back|return|returns|i'?m back|come back)$/i.test(String(a.when || '').trim())) return { back: true };
  return null;
}
function momentWords(t) {
  return t.app ? `when you open ${t.app}` : 'when you are back at the computer';
}
function momentMatches(t, m) {
  if (t.back) return Boolean(m.back);
  if (!t.app || !m.app) return false;
  const want = appKey(t.app);
  const got = appKey(m.app);
  return Boolean(want && got && (got === want || got.startsWith(`${want} `) || want.startsWith(`${got} `)));
}

// "Remind me to export the icons when I open Figma", "remind me to call Sam when I'm back",
// "next time I open Notion, remind me about the budget". Read by the app itself (no model),
// so it works the same every time. Returns { text, app } or { text, back: true }, or null.
function momentReminder(text) {
  const t = String(text || '').trim().replace(/^(hey |ok |okay )?(aeva|eva|ava)[,!.]?\s+/i, '').replace(/^please\s+/i, '').replace(/[.!?]+$/, '').trim();
  const OPEN = "(?:open|start|launch|switch to|go (?:in)?to|get (?:in)?to|am in|'m in|use|am using|'m using)";
  const WHEN = '(?:when|once|as soon as|whenever|(?:the )?next time)';
  const clean = (s) => s.replace(/^(to|about|that)\s+/i, '').replace(/\s+(please|thanks)$/i, '').trim();
  let m = t.match(new RegExp(`^remind me (.+?),? ${WHEN} (?:i |i'm |i am )?${OPEN} (?:the )?(.+?)(?: app)?$`, 'i'));
  if (m && clean(m[1])) return { text: clean(m[1]), app: m[2].replace(/^(the|my) /i, '').trim() };
  m = t.match(new RegExp(`^${WHEN} i ${OPEN} (?:the )?(.+?)(?: app)?,? remind me (.+)$`, 'i'));
  if (m && clean(m[2])) return { text: clean(m[2]), app: m[1].replace(/^(the|my) /i, '').trim() };
  const BACK = "(?:i'?m back|i am back|i get back|i come back|i return|i'?m back at (?:my|the) (?:desk|computer))";
  m = t.match(new RegExp(`^remind me (.+?),? ${WHEN} ${BACK}$`, 'i'));
  if (m && clean(m[1])) return { text: clean(m[1]), back: true };
  m = t.match(new RegExp(`^${WHEN} ${BACK},? remind me (.+)$`, 'i'));
  if (m && clean(m[1])) return { text: clean(m[1]), back: true };
  return null;
}

function parseWhen(at, now) {
  const s = String(at || '').trim().toLowerCase();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ t](\d{1,2}):(\d{2})$/);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
    // Not a day that doesn't exist (2026-02-31 would become 3 March) or a time past 23:59.
    if (Number(m[4]) > 23 || Number(m[5]) > 59 || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
    return d;
  }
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
  constructor({ platform = process.platform, home = require('os').homedir(), run, openPath, openExternal, clipboard = null, now = () => Date.now() }) {
    super();
    Object.assign(this, { platform, home: path.resolve(home), run, openPath, openExternal, clipboard, now });
    this.shortcuts = []; // the user's Shortcuts (Mac), from loadShortcuts()
    this.timers = new Map(); // id -> { id, label, text, due, kind, handle }
    this.nextId = 1;
  }

  ps(script, arg, timeout = 15000) {
    return this.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePs(script)],
      { env: { ...process.env, AEVA_ARG: String(arg) }, timeout });
  }

  // The folders files may be opened from (the allow list): the user's own document folders.
  // Not the rest of the home folder, where settings, keys and app data live (~/.ssh,
  // ~/Library, AppData...). -> [{ name, dir }] of the ones that exist, symbolic links resolved.
  places() {
    const names = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Movies', 'Videos', 'Public'];
    if (this.platform === 'win32') names.push('OneDrive');
    const list = names.map((n) => ({ name: n, dir: path.join(this.home, n) }));
    if (this.platform === 'darwin') list.push({ name: 'iCloud Drive', dir: path.join(this.home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs') });
    return list.map((d) => {
      try { return { ...d, dir: fs.realpathSync(d.dir) }; } catch { return null; }
    }).filter(Boolean);
  }

  // The allowed place a (resolved) path is inside, or null.
  allowedPlace(real) {
    for (const d of this.places()) {
      const rel = path.relative(d.dir, real);
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return d;
    }
    return null;
  }

  // A hidden file or folder (".something") on the way from the place to the file.
  hiddenPart(real, place) {
    return path.relative(place.dir, real).split(/[\\/]/).some((seg) => seg.startsWith('.') && seg !== '.' && seg !== '..');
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

  // For the actions in ASK_FIRST: what the user is asked to confirm, after the same checks
  // perform() makes (so nothing that would be refused is offered). -> { ok, text } or { ok: false, message }
  async preview(a) {
    const no = (message) => ({ ok: false, message });
    try {
      if (a.action === 'open_app') {
        const n = String(a.name || '').trim();
        return APP_NAME.test(n) ? { ok: true, text: `Open the app “${n}”` } : no('not a valid app name');
      }
      if (a.action === 'open_url') {
        const u = this.webUrl(a.url);
        if (typeof u === 'string') return no(u);
        // The whole address, so anything carried in it is visible before it is sent.
        return { ok: true, text: `Open ${u.toString().slice(0, 500)} in ${a.app ? String(a.app).slice(0, 40) : 'your web browser'}` };
      }
      if (a.action === 'open_file') {
        const f = this.checkFile(a.path);
        if (typeof f === 'string') return no(f);
        return { ok: true, text: `Open “${path.basename(f.real)}” (in ${f.where})` };
      }
      if (a.action === 'shortcut') {
        const m = await this.findShortcut(a.name);
        return typeof m === 'string' ? no(m) : { ok: true, text: `Run your shortcut “${m.name}”` };
      }
    } catch (err) {
      return no(err.message);
    }
    return no('this action is not confirmed this way');
  }

  // Carries out one action. Returns { action, label, ok, message }.
  async perform(a) {
    const label = DoTags.describe(a);
    const done = (ok, message) => ({ action: a.action, label, ok, message });
    try {
      switch (a.action) {
        case 'open_app': return done(...await this.openApp(a.name));
        case 'open_url': return done(...await this.openUrl(a.url, a.app));
        case 'open_file': return done(...await this.openFile(a.path));
        case 'timer': return done(...this.addTimer(a));
        case 'remind': return done(...this.addReminder(a));
        case 'cancel_timer': return done(...this.cancelTimer(a.label));
        case 'media': return done(...await this.media(a.command));
        case 'volume': return done(...await this.volume(a));
        case 'find_file': return done(true, 'searched');
        case 'shortcut': return done(...await this.runShortcut(a.name));
        case 'copy': return done(...this.copy(a.text));
        case 'wifi': return done(...await this.wifi(a.on));
        case 'dark_mode': return done(...await this.darkMode(a.mode));
        case 'lock_screen': return done(...await this.lockScreen());
        // Carried out by the window: it listens and writes the words down (lib/notes.js).
        case 'dictate': return done(true, 'listening for the note');
        case 'new_chat': return done(true, 'starting a new chat');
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
    // Only files that may be opened: inside the allowed folders, not hidden.
    files = files.map((f) => this.insideHome(f)).filter((f) => {
      const where = f && this.allowedPlace(f);
      return where && !this.hiddenPart(f, where);
    }).slice(0, 10);
    const lines = [`[File search added by the app, for names containing "${query}"]`];
    if (error) lines.push(`The search did not work (${error}). Tell the user.`);
    else if (!files.length) lines.push(`No files found in ${this.places().map((d) => d.name).join(', ')}. Tell the user, and suggest other words if it makes sense.`);
    else lines.push(...files.map((f, i) => `${i + 1}. ${f}`), 'To open one, write <do action="open_file" path="the full path"/>. The user is asked to confirm before it opens.');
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

  // A URL object for an http(s) address, or the reason it can't be opened.
  webUrl(url) {
    let u;
    try { u = new URL(String(url || '')); } catch { return 'not a valid web address'; }
    if (!['http:', 'https:'].includes(u.protocol)) return 'only web pages (http and https) can be opened';
    if (u.username || u.password) return 'addresses with a user name or password in them are not opened';
    return u;
  }

  // app: a browser the user named ("in Safari"); on a Mac it opens there, elsewhere in the
  // default browser.
  async openUrl(url, app = '') {
    const u = this.webUrl(url);
    if (typeof u === 'string') return [false, u];
    if (app && this.platform === 'darwin' && APP_NAME.test(app)) {
      const r = await this.run('open', ['-a', app, u.toString()], { timeout: 15000 });
      return r.code === 0 ? [true, `opened ${u.host} in ${app}`] : [false, `couldn't open it in ${app}`];
    }
    await this.openExternal(u.toString());
    return [true, `opened ${u.host}`];
  }

  // The file the model asked for, if it may be opened: { real, where }, or the reason not.
  checkFile(p) {
    const raw = String(p || '').replace(/^~(?=$|[\\/])/, this.home);
    if (!raw || !path.isAbsolute(raw)) return 'needs the full path of a file';
    const real = this.insideHome(raw);
    if (!real) return 'only files in your home folder can be opened';
    if (!fs.existsSync(real)) return 'that file does not exist';
    const where = this.allowedPlace(real);
    if (!where) return `only files in ${this.places().map((d) => d.name).join(', ')} can be opened`;
    if (this.hiddenPart(real, where)) return 'hidden files and folders are not opened';
    const ext = path.extname(real).slice(1).toLowerCase();
    if (BLOCKED.has(ext)) return 'programs and scripts are not opened, for safety';
    if (/\.app$/i.test(real) || fs.existsSync(path.join(real, 'Contents', 'Info.plist'))) return 'programs are not opened, for safety';
    return { real, where: where.name };
  }

  async openFile(p) {
    const f = this.checkFile(p);
    if (typeof f === 'string') return [false, f];
    const err = await this.openPath(f.real);
    return err ? [false, err] : [true, `opened ${path.basename(f.real)}`];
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

  // ---------- shortcuts, clipboard and system settings ----------

  // The names of the user's Shortcuts (Mac). Kept for the model's instructions.
  async loadShortcuts() {
    if (this.platform !== 'darwin') return [];
    try {
      const r = await this.run('shortcuts', ['list'], { timeout: 15000 });
      if (r.code === 0) this.shortcuts = r.stdout.split('\n').map((s) => s.trim()).filter((s) => SHORTCUT_NAME.test(s)).slice(0, 60);
    } catch { /* no Shortcuts app (macOS before 12) */ }
    return this.shortcuts;
  }

  // The user's shortcut with this name ({ name }), or the reason there is none.
  async findShortcut(name) {
    if (this.platform !== 'darwin') return 'Shortcuts are only on a Mac';
    const want = String(name || '').trim().toLowerCase();
    if (!want) return 'no shortcut name';
    let match = this.shortcuts.find((s) => s.toLowerCase() === want);
    if (!match) {
      await this.loadShortcuts(); // made since Aeva started?
      match = this.shortcuts.find((s) => s.toLowerCase() === want);
    }
    return match ? { name: match } : `there is no shortcut called ${String(name).trim()} in the Shortcuts app`;
  }

  async runShortcut(name) {
    const m = await this.findShortcut(name);
    if (typeof m === 'string') return [false, m];
    const match = m.name;
    const r = await this.run('shortcuts', ['run', match], { timeout: 120000 });
    return r.code === 0 ? [true, `ran ${match}`] : [false, (r.stderr || 'the shortcut stopped with an error').trim().split('\n').pop()];
  }

  copy(text) {
    const t = String(text == null ? '' : text);
    if (!t.trim()) return [false, 'nothing to copy'];
    if (!this.clipboard) return [false, 'the clipboard is not available'];
    this.clipboard(t.slice(0, MAX_COPY));
    return [true, t.length > MAX_COPY ? `copied the first ${MAX_COPY} characters` : 'copied; paste it with ⌘V or Ctrl+V'];
  }

  async wifi(on) {
    if (on == null || on === '') return [false, 'say on or off'];
    const want = bool(on);
    if (this.platform === 'darwin') {
      const ports = await this.run('networksetup', ['-listallhardwareports'], { timeout: 8000 });
      const m = ports.stdout.match(/Hardware Port: (?:Wi-Fi|AirPort)\s*\nDevice: (\S+)/);
      if (!m) return [false, 'this Mac has no Wi-Fi'];
      const r = await this.run('networksetup', ['-setairportpower', m[1], want ? 'on' : 'off'], { timeout: 10000 });
      return r.code === 0 && !/error|not/i.test(r.stdout + r.stderr) ? [true, `Wi-Fi ${want ? 'on' : 'off'}`] : [false, (r.stderr || r.stdout || 'Wi-Fi could not be switched').trim()];
    }
    if (this.platform === 'win32') return [false, 'Windows needs administrator rights to switch Wi-Fi; use the network button on the taskbar'];
    const r = await this.run('nmcli', ['radio', 'wifi', want ? 'on' : 'off'], { timeout: 10000 });
    return r.code === 0 ? [true, `Wi-Fi ${want ? 'on' : 'off'}`] : [false, 'Wi-Fi could not be switched (NetworkManager is needed)'];
  }

  async darkMode(mode) {
    const m = String(mode || '').toLowerCase();
    if (!['on', 'off', 'toggle'].includes(m)) return [false, 'say on, off or toggle'];
    if (this.platform === 'darwin') {
      const value = m === 'toggle' ? 'not dark mode' : String(m === 'on');
      const r = await this.run('osascript', ['-e', `tell application "System Events" to tell appearance preferences to set dark mode to ${value}`], { timeout: 10000 });
      if (r.code === 0) return [true, m === 'toggle' ? 'switched the appearance' : `dark mode ${m}`];
      if (/-1743|not authori[sz]ed/i.test(r.stderr)) return [false, 'macOS did not allow Aeva to change the appearance. Allow it in System Settings > Privacy & Security > Automation (System Events)'];
      return [false, 'the appearance could not be changed'];
    }
    if (this.platform === 'win32') {
      const r = await this.ps(WIN_DARK, m, 15000);
      return r.code === 0 ? [true, `dark mode ${r.stdout.trim() || m}`] : [false, 'the theme could not be changed'];
    }
    let dark = m === 'on';
    if (m === 'toggle') {
      const cur = await this.run('gsettings', ['get', 'org.gnome.desktop.interface', 'color-scheme'], { timeout: 5000 });
      dark = !/prefer-dark/.test(cur.stdout);
    }
    const r = await this.run('gsettings', ['set', 'org.gnome.desktop.interface', 'color-scheme', dark ? 'prefer-dark' : 'default'], { timeout: 5000 });
    return r.code === 0 ? [true, `dark mode ${dark ? 'on' : 'off'}`] : [false, 'the appearance could not be changed (GNOME is needed)'];
  }

  async lockScreen() {
    if (this.platform === 'darwin') {
      const r = await this.run('pmset', ['displaysleepnow'], { timeout: 5000 });
      return r.code === 0 ? [true, 'screen off; it locks if your Mac asks for the password right away (System Settings > Lock Screen)'] : [false, 'the screen could not be turned off'];
    }
    if (this.platform === 'win32') {
      const r = await this.run('rundll32.exe', ['user32.dll,LockWorkStation'], { timeout: 5000 });
      return r.code === 0 ? [true, 'locked'] : [false, 'the computer could not be locked'];
    }
    const r = await this.run('loginctl', ['lock-session'], { timeout: 5000 });
    return r.code === 0 ? [true, 'locked'] : [false, 'the screen could not be locked'];
  }

  // ---------- timers and reminders ----------

  schedule(t) {
    if (t.trigger) { // goes off at a moment, not a time (fireMoment)
      this.timers.set(t.id, t);
      this.emit('change', this.list());
      return;
    }
    const ms = t.due - this.now();
    t.handle = setTimeout(() => {
      this.timers.delete(t.id);
      this.emit('change', this.list()); // saved as gone: else it came back as "missed" after a restart
      this.emit('timer', { id: t.id, kind: t.kind, label: t.label, text: t.text, ...(t.due < this.now() - 60000 ? { missed: true } : {}) });
    }, Math.max(0, ms));
    if (t.handle.unref) t.handle.unref();
    this.timers.set(t.id, t);
    this.emit('change', this.list());
  }

  // After the computer slept: a countdown (setTimeout) stops while a Mac sleeps, so each timer
  // and reminder is set again from the clock. One that came due during sleep goes off now.
  resync() {
    for (const t of this.timers.values()) {
      if (t.trigger) continue;
      clearTimeout(t.handle);
      this.schedule(t);
    }
  }

  addTimer(a) {
    const ms = ((Number(a.hours) || 0) * 3600 + (Number(a.minutes) || 0) * 60 + (Number(a.seconds) || 0)) * 1000;
    if (!(ms >= 1000) || ms > MAX_TIMER_MS) return [false, 'a timer can be from 1 second to 24 hours'];
    const label = String(a.label || '').trim().slice(0, 60);
    this.schedule({ id: this.nextId++, kind: 'timer', label, text: '', due: this.now() + ms });
    return [true, `set for ${fmtLeft(ms)}`];
  }

  addReminder(a) {
    // A reminder for a moment instead of a time: when an app is opened, or when the user is
    // back at the computer (main.js calls fireMoment). Kept until it goes off or is cancelled.
    const trigger = triggerOf(a);
    if (trigger) {
      if (trigger.app && this.platform !== 'darwin') return [false, 'reminders for when you open an app work on a Mac only'];
      const text = String(a.text || '').trim().slice(0, 200);
      if (!text) return [false, 'there was nothing to remind about'];
      this.schedule({ id: this.nextId++, kind: 'remind', label: '', text, due: null, trigger, created: this.now() });
      return [true, `set for ${momentWords(trigger)}`];
    }
    const when = parseWhen(a.at, this.now());
    if (!when || Number.isNaN(when.getTime())) return [false, 'the time was not understood'];
    const ms = when.getTime() - this.now();
    if (ms <= 0 || ms > MAX_REMIND_MS) return [false, 'a reminder can be up to 7 days ahead'];
    const text = String(a.text || '').trim().slice(0, 200);
    this.schedule({ id: this.nextId++, kind: 'remind', label: '', text, due: when.getTime() });
    return [true, `set for ${when.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`];
  }

  cancelTimer(label) {
    let want = String(label || '').trim().toLowerCase().replace(/^(the|my|all( (of )?(the|my))?|every|both)\s+/, '').trim();
    const all = [...this.timers.values()];
    // A kind instead of a name ("reminder", "all timers"): every one of that kind.
    const kind = { timer: 'timer', timers: 'timer', reminder: 'remind', reminders: 'remind' }[want] || '';
    const named = kind && !all.some((t) => (t.label || t.text || '').toLowerCase().includes(want));
    if (named || /^(all|everything|them all|all of them)$/.test(want)) want = '';
    // "Cancel the timer" names none: the timers, not the reminders too (those only when there is
    // no timer it could mean).
    const only = named ? kind : !want && !String(label || '').trim().match(/^(all|everything)/i) && all.some((t) => t.kind === 'timer') ? 'timer' : '';
    const gone = { timer: 0, remind: 0 };
    for (const t of all) {
      if (only ? t.kind !== only : want && !(t.label || t.text).toLowerCase().includes(want)) continue;
      clearTimeout(t.handle);
      this.timers.delete(t.id);
      gone[t.kind]++;
    }
    if (!gone.timer && !gone.remind) return [false, 'no such timer'];
    this.emit('change', this.list());
    const kept = all.length - gone.timer - gone.remind;
    const say = (n, word) => (n ? [`${n} ${word}${n > 1 ? 's' : ''}`] : []);
    return [true, `cancelled ${[...say(gone.timer, 'timer'), ...say(gone.remind, 'reminder')].join(' and ')}${only && kept ? `; ${say(kept, 'reminder')[0]} kept` : ''}`];
  }

  // A moment came: an app was opened ({ app: 'Figma' }) or the user came back ({ back: true }).
  // The reminders waiting for it go off, as a timed one would. Returns how many.
  fireMoment(m) {
    let n = 0;
    for (const t of [...this.timers.values()]) {
      if (!t.trigger || !momentMatches(t.trigger, m)) continue;
      this.timers.delete(t.id);
      this.emit('timer', { id: t.id, kind: 'remind', label: '', text: t.text, reason: t.trigger.app ? `You opened ${t.trigger.app}.` : 'Welcome back.' });
      n++;
    }
    if (n) this.emit('change', this.list());
    return n;
  }

  // Cancel one timer or reminder by its id (the start screen's reminder list).
  cancelId(id) {
    const t = this.timers.get(Number(id));
    if (!t) return false;
    clearTimeout(t.handle);
    this.timers.delete(t.id);
    this.emit('change', this.list());
    return true;
  }

  // Reminders saved before the app quit. Ones that came due while it was closed
  // (up to 7 days ago) fire at once, marked missed; timers are not brought back.
  restore(saved) {
    const now = this.now();
    for (const r of Array.isArray(saved) ? saved : []) {
      if (r && r.kind === 'remind' && r.trigger && (r.trigger.app || r.trigger.back) && now - Number(r.created || now) < MAX_MOMENT_MS) {
        const trigger = r.trigger.app ? { app: String(r.trigger.app).slice(0, 60) } : { back: true };
        this.schedule({ id: this.nextId++, kind: 'remind', label: '', text: String(r.text || '').slice(0, 200), due: null, trigger, created: Number(r.created) || now });
        continue;
      }
      const due = Number(r && r.due);
      if (!r || r.kind !== 'remind' || !Number.isFinite(due) || due < now - MAX_REMIND_MS || due > now + MAX_REMIND_MS) continue;
      this.schedule({ id: this.nextId++, kind: 'remind', label: '', text: String(r.text || '').slice(0, 200), due });
    }
  }

  list() {
    const at = (t) => (t.due == null ? Infinity : t.due);
    return [...this.timers.values()].sort((x, y) => at(x) - at(y))
      .map((t) => ({ id: t.id, kind: t.kind, label: t.label, text: t.text, due: t.due, ...(t.trigger ? { trigger: t.trigger, created: t.created, when: momentWords(t.trigger) } : {}) }));
  }

  // For the model: what is running now.
  note() {
    const items = this.list();
    if (!items.length) return '';
    return `Timers and reminders running in the app: ${items.map((t) => (t.kind === 'timer'
      ? `timer${t.label ? ` "${t.label}"` : ''}, ${fmtLeft(t.due - this.now())} left`
      : t.trigger ? `reminder "${t.text}" ${t.when}`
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
    app: { type: 'string', maxLength: 60 },
    when: { type: 'string', enum: ['back'] },
    text: { type: 'string', maxLength: 2000 },
    on: { type: 'boolean' },
    mode: { type: 'string', enum: ['on', 'off', 'toggle'] },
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
        + 'remind (at as HH:MM or YYYY-MM-DD HH:MM, text; or app, or when="back", instead of at), cancel_timer (label), media (command), volume (level, or change, or mute), '
        + 'shortcut (name), copy (text), wifi (on), dark_mode (mode), lock_screen, dictate, new_chat. '
        + 'Keep the values the assistant meant. If it is not one of these actions, use {"action": "none"}.',
    },
    { role: 'user', content: `The assistant wrote: ${String(context).slice(0, 600)}\n\nThe action tag it meant to write: ${String(raw).slice(0, 300)}` },
  ];
}

// The model answered a request for a command with words only ("Opening Safari.") and no tag:
// it restates the command it meant, as JSON, or "none".
function missedPrompt(question, answer) {
  return [
    {
      role: 'system',
      content: 'You restate one computer action as JSON. Actions: open_app (name), open_file (path), timer (hours, minutes, seconds, label), '
        + 'remind (at as HH:MM or YYYY-MM-DD HH:MM, text; or app, or when="back", instead of at), cancel_timer (label), media (command), volume (level, or change, or mute), '
        + 'shortcut (name), copy (text: the exact words, as they stand in the conversation), wifi (on), dark_mode (mode), lock_screen, dictate, new_chat, device (device, command, value), open_url (url: a website the user named, such as https://www.youtube.com). '
        + 'The assistant said it would do something but did not write the command. Give the action the user asked for and the assistant said it was doing. '
        + 'If it is not clearly one of these actions, use {"action": "none"}.',
    },
    { role: 'user', content: `The user asked: ${String(question).slice(0, 400)}\n\nThe assistant answered (and did not write the command): ${String(answer).slice(0, 400)}` },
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

module.exports = { ASK_FIRST, ACTION_SCHEMA, repairPrompt, missedPrompt, fromJson, Actions, parseWhen, momentReminder, momentMatches, BLOCKED, APP_NAME, macMediaScript, WIN_OPEN_APP, WIN_KEYS_SCRIPT, WIN_FIND, encodePs };
