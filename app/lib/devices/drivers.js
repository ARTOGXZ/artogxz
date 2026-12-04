'use strict';
// How Aeva talks to each kind of device on the local network. Every driver takes the same
// few commands (only those it lists in `commands`):
//   power on|off|toggle · input hdmi1|hdmi2|… · volume up|down|mute|unmute · key home|back|up|
//   down|left|right|ok|menu|play|pause · app <name> · brightness 0-100 · color <name or #hex> ·
//   warmth warm|neutral|cool|<kelvin> · blank on|off · status
// Values are checked and turned into the device's own fixed codes here: nothing the model
// writes is sent to a device as is.
//
// Sources: PJLink class 1 (JBMIA spec), Roku External Control Protocol (Roku developer docs),
// Samsung Tizen remote API (as used by samsung-tv-ws-api), ADB (AOSP, adb_shell), WiZ
// (pywizlight), Philips Hue API v1 (Hue developer docs), Yeelight inter-operation spec
// (python-yeelight), Govee LAN API (govee-local-api). None has been tried on a real device
// from here; Check everything tries each saved device.

const net = require('net');
const dgram = require('dgram');
const crypto = require('crypto');
const http = require('http');
const adb = require('./adb');
const { WebSocketClient } = require('./ws');

// ---------- values ----------
const COLORS = {
  red: [255, 0, 0], green: [0, 200, 0], blue: [0, 0, 255], white: [255, 255, 255], yellow: [255, 200, 0], orange: [255, 120, 0],
  purple: [140, 0, 255], violet: [140, 0, 255], pink: [255, 60, 150], cyan: [0, 220, 255], teal: [0, 160, 150], magenta: [255, 0, 255],
};
function parseColor(v) {
  const s = String(v || '').trim().toLowerCase();
  const hex = s.match(/^#?([0-9a-f]{6})$/);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
  if (COLORS[s]) return COLORS[s];
  throw new Error(`unknown colour "${String(v).slice(0, 20)}" (a name like red or blue, or #ff8800)`);
}
function parseKelvin(v) {
  const s = String(v || '').trim().toLowerCase();
  const named = { warm: 2700, 'warm white': 2700, neutral: 4000, cool: 5500, 'cool white': 5500, daylight: 6500 };
  if (named[s]) return named[s];
  const n = Number(s.replace(/k$/, ''));
  if (Number.isFinite(n) && n >= 1500 && n <= 9000) return Math.round(n);
  throw new Error('warmth is warm, neutral, cool or a colour temperature like 3000');
}
function parsePercent(v) {
  const n = Number(String(v || '').replace('%', ''));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error('brightness is 0 to 100');
  return Math.round(n);
}
function parseOnOff(v, { toggle = true } = {}) {
  const s = String(v || '').trim().toLowerCase();
  if (['on', 'true', '1', 'yes'].includes(s)) return 'on';
  if (['off', 'false', '0', 'no'].includes(s)) return 'off';
  if (toggle && (s === 'toggle' || s === '')) return 'toggle';
  throw new Error('use on or off');
}
const parseHdmi = (v) => {
  const m = String(v || '').toLowerCase().replace(/\s+/g, '').match(/^hdmi([1-4])$/);
  if (!m) throw new Error('input is hdmi1, hdmi2, hdmi3 or hdmi4');
  return Number(m[1]);
};
const KEYS = ['home', 'back', 'up', 'down', 'left', 'right', 'ok', 'menu', 'play', 'pause'];
const parseKey = (v) => { const k = String(v || '').toLowerCase().replace('select', 'ok').replace('enter', 'ok'); if (!KEYS.includes(k)) throw new Error(`key is one of ${KEYS.join(', ')}`); return k; };

// ---------- small transports ----------
function tcpExchange({ host, port, timeoutMs = 6000, onData }) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    let buf = '';
    const timer = setTimeout(() => { sock.destroy(); reject(new Error('the device did not answer')); }, timeoutMs);
    const finish = (err, v) => { clearTimeout(timer); sock.destroy(); if (err) reject(err); else resolve(v); };
    sock.on('error', (e) => finish(new Error(e.code === 'ECONNREFUSED' ? 'the device refused the connection' : e.code === 'EHOSTUNREACH' || e.code === 'ETIMEDOUT' ? 'the device can\'t be reached' : e.message)));
    sock.on('data', (d) => { buf += d.toString('latin1'); onData(buf, (s) => sock.write(s), finish); });
  });
}
function httpRequest({ host, port, method = 'GET', path, body = null, headers = {}, timeoutMs = 6000 }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, method, path, headers: { ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}), ...headers }, timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', (c) => { if (data.length < 512 * 1024) data += c; });
      res.on('end', () => resolve({ status: res.statusCode, text: data }));
    });
    req.on('timeout', () => req.destroy(new Error('the device did not answer')));
    req.on('error', (e) => reject(new Error(e.code === 'ECONNREFUSED' ? 'the device refused the connection' : e.message)));
    if (body) req.write(body);
    req.end();
  });
}
function udpRequest({ host, port, message, timeoutMs = 3000, expectReply = true, fromPort = 0 }) {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    const timer = setTimeout(() => { sock.close(); if (expectReply) reject(new Error('the device did not answer')); else resolve(null); }, timeoutMs);
    sock.on('message', (msg) => { clearTimeout(timer); sock.close(); resolve(msg.toString('utf8')); });
    sock.on('error', (e) => { clearTimeout(timer); try { sock.close(); } catch { /* closed */ } reject(e); });
    sock.bind(fromPort, () => {
      sock.send(Buffer.from(message), port, host, (err) => {
        if (err) { clearTimeout(timer); sock.close(); reject(err); return; }
        if (!expectReply) { clearTimeout(timer); sock.close(); resolve(null); }
      });
    });
  });
}

// ---------- PJLink (projectors) ----------
// TCP 4352. The projector greets "PJLINK 0" (no password) or "PJLINK 1 <random>": then every
// command starts with md5(random + password). Replies "%1POWR=OK", "=ERR1".."ERR4", or "PJLINK ERRA".
const PJ_ERR = { ERR1: 'the projector doesn\'t support that', ERR2: 'the projector doesn\'t have that input', ERR3: 'the projector can\'t do that right now (warming up or cooling down?)', ERR4: 'the projector reported a fault', ERRA: 'wrong PJLink password (set it in Settings → Devices)' };
function pjlinkCommand(dev, secret, command) {
  let sent = false;
  return tcpExchange({
    host: dev.host, port: dev.port || 4352,
    onData: (buf, write, finish) => {
      if (!sent) {
        const end = buf.indexOf('\r');
        if (end < 0) return;
        const line = buf.slice(0, end);
        if (/PJLINK ERRA/.test(line)) { finish(new Error(PJ_ERR.ERRA)); return; }
        if (!/^PJLINK [01]/.test(line)) { finish(new Error('not a PJLink projector')); return; }
        const auth = line.startsWith('PJLINK 1');
        if (auth && !(secret && secret.password)) { finish(new Error('the projector asks for a PJLink password: add it in Settings → Devices')); return; }
        const prefix = auth ? crypto.createHash('md5').update(line.slice(9).trim() + secret.password).digest('hex') : '';
        sent = true;
        write(`${prefix}${command}\r`);
        return;
      }
      if (/PJLINK ERRA/.test(buf)) { finish(new Error(PJ_ERR.ERRA)); return; }
      const reply = buf.split('\r').map((l) => l.trim()).find((l) => /^%[12][A-Z0-9]{4}=/.test(l));
      if (!reply) return;
      const value = reply.slice(7);
      if (PJ_ERR[value]) finish(new Error(PJ_ERR[value]));
      else finish(null, value);
    },
  });
}
const PJ_POWER = { 0: 'off (standby)', 1: 'on', 2: 'cooling down', 3: 'warming up' };
const pjlinkDriver = {
  kind: 'pjlink', label: 'Projector (PJLink)', port: 4352,
  commands: ['power', 'input', 'blank', 'status'],
  async run(dev, secret, cmd, value) {
    const q = (c) => pjlinkCommand(dev, secret, c);
    if (cmd === 'power') {
      let want = parseOnOff(value);
      if (want === 'toggle') want = (await q('%1POWR ?')) === '1' ? 'off' : 'on';
      await q(`%1POWR ${want === 'on' ? 1 : 0}`);
      return want === 'on' ? 'turning on (projectors take up to a minute to warm up)' : 'turning off';
    }
    if (cmd === 'input') { const n = parseHdmi(value); await q(`%1INPT 3${n}`); return `switched to digital input ${n} (HDMI ${n} on most projectors)`; }
    if (cmd === 'blank') { const on = parseOnOff(value, { toggle: false }) === 'on'; await q(`%1AVMT ${on ? 31 : 30}`); return on ? 'picture and sound blanked' : 'picture and sound back'; }
    if (cmd === 'status') {
      const power = await q('%1POWR ?');
      const parts = [`power: ${PJ_POWER[power] || power}`];
      try { const lamp = await q('%1LAMP ?'); parts.push(`lamp hours: ${lamp.split(' ')[0]}`); } catch { /* no lamp (laser) */ }
      try { const e = await q('%1ERST ?'); if (/[12]/.test(e)) parts.push('it reports a warning or error'); } catch { /* not supported */ }
      return parts.join(', ');
    }
    throw new Error('not supported');
  },
};

// ---------- Roku (ECP, HTTP 8060; "Control by mobile apps" must be on) ----------
const ROKU_KEYS = { home: 'Home', back: 'Back', up: 'Up', down: 'Down', left: 'Left', right: 'Right', ok: 'Select', menu: 'Info', play: 'Play', pause: 'Play' };
const rokuDriver = {
  kind: 'roku', label: 'Roku TV or player', port: 8060,
  commands: ['power', 'input', 'volume', 'key', 'app', 'status'],
  async run(dev, _secret, cmd, value) {
    const post = async (p) => { const r = await httpRequest({ host: dev.host, port: dev.port || 8060, method: 'POST', path: p }); if (r.status === 403) throw new Error('the Roku refused: turn on Settings → System → Advanced → Control by mobile apps'); if (r.status >= 300) throw new Error(`the Roku answered ${r.status}`); };
    if (cmd === 'power') { const w = parseOnOff(value); await post(`/keypress/${w === 'on' ? 'PowerOn' : w === 'off' ? 'PowerOff' : 'Power'}`); return `power ${w}`; }
    if (cmd === 'input') { const n = parseHdmi(value); await post(`/keypress/InputHDMI${n}`); return `switched to HDMI ${n}`; }
    if (cmd === 'volume') { const v = String(value).toLowerCase(); const k = { up: 'VolumeUp', down: 'VolumeDown', mute: 'VolumeMute', unmute: 'VolumeMute' }[v]; if (!k) throw new Error('volume is up, down, mute or unmute'); await post(`/keypress/${k}`); return `volume ${v}`; }
    if (cmd === 'key') { const k = parseKey(value); await post(`/keypress/${ROKU_KEYS[k]}`); return `pressed ${k}`; }
    if (cmd === 'app') {
      const r = await httpRequest({ host: dev.host, port: dev.port || 8060, path: '/query/apps' });
      const apps = [...r.text.matchAll(/<app id="([\w.-]+)"[^>]*>([^<]+)<\/app>/g)].map((m) => ({ id: m[1], name: m[2].replace(/&amp;/g, '&') }));
      const want = String(value || '').toLowerCase();
      const app = apps.find((a) => a.name.toLowerCase() === want) || apps.find((a) => a.name.toLowerCase().includes(want));
      if (!want || !app) throw new Error(`no app called "${String(value).slice(0, 30)}"${apps.length ? ` (it has: ${apps.slice(0, 8).map((a) => a.name).join(', ')}…)` : ''}`);
      await post(`/launch/${encodeURIComponent(app.id)}`);
      return `opened ${app.name}`;
    }
    if (cmd === 'status') {
      const r = await httpRequest({ host: dev.host, port: dev.port || 8060, path: '/query/device-info' });
      const g = (t) => (r.text.match(new RegExp(`<${t}>([^<]*)</${t}>`)) || [])[1];
      return [g('friendly-device-name') || g('model-name'), g('power-mode') ? `power: ${g('power-mode')}` : ''].filter(Boolean).join(', ');
    }
    throw new Error('not supported');
  },
};

// ---------- Samsung TVs (Tizen, 2016 and later): wss :8002, a token after "Allow" on the TV ----------
const SAMSUNG_KEYS = { home: 'KEY_HOME', back: 'KEY_RETURN', up: 'KEY_UP', down: 'KEY_DOWN', left: 'KEY_LEFT', right: 'KEY_RIGHT', ok: 'KEY_ENTER', menu: 'KEY_MENU', play: 'KEY_PLAY', pause: 'KEY_PAUSE' };
async function samsungKey(dev, secret, key, { name = 'Aeva', onNeedsApproval = () => {} } = {}) {
  const q = new URLSearchParams({ name: Buffer.from(name).toString('base64') });
  if (secret && secret.token) q.set('token', secret.token);
  const ws = new WebSocketClient();
  await ws.connect(`wss://${dev.host}:${dev.port || 8002}/api/v2/channels/samsung.remote.control?${q}`, { insecureTls: true, timeoutMs: 8000 });
  const approvalTimer = setTimeout(onNeedsApproval, 1500); // no answer yet: the TV is probably asking
  try {
    const token = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('not allowed on the TV in time (choose Allow)')), 40000);
      ws.on('message', (text) => {
        let m;
        try { m = JSON.parse(text); } catch { return; }
        if (m.event === 'ms.channel.connect') { clearTimeout(t); resolve((m.data && m.data.token) || null); }
        if (m.event === 'ms.channel.unauthorized') { clearTimeout(t); reject(new Error('the TV refused: allow Aeva on the TV (or under Settings → General → External Device Manager → Device Connection Manager)')); }
      });
      ws.on('close', () => { clearTimeout(t); reject(new Error('the TV closed the connection')); });
    });
    clearTimeout(approvalTimer);
    ws.send(JSON.stringify({ method: 'ms.remote.control', params: { Cmd: 'Click', DataOfCmd: key, Option: 'false', TypeOfRemote: 'SendRemoteKey' } }));
    await new Promise((r) => setTimeout(r, 300));
    return token;
  } finally {
    clearTimeout(approvalTimer);
    ws.close();
  }
}
const samsungDriver = {
  kind: 'samsung', label: 'Samsung TV', port: 8002,
  commands: ['power', 'input', 'volume', 'key', 'status'],
  async run(dev, secret, cmd, value, ctx = {}) {
    const press = async (k) => { const token = await samsungKey(dev, secret, k, ctx); if (token && (!secret || secret.token !== token)) ctx.saveSecret({ ...(secret || {}), token }); };
    if (cmd === 'power') { const w = parseOnOff(value); if (w === 'on') throw new Error('a Samsung TV can\'t be turned on over the network once it is off (it only turns off)'); await press('KEY_POWER'); return w === 'off' ? 'turning off' : 'power pressed'; }
    if (cmd === 'input') { const n = parseHdmi(value); await press(`KEY_HDMI${n}`); return `switched to HDMI ${n}`; }
    if (cmd === 'volume') { const v = String(value).toLowerCase(); const k = { up: 'KEY_VOLUP', down: 'KEY_VOLDOWN', mute: 'KEY_MUTE', unmute: 'KEY_MUTE' }[v]; if (!k) throw new Error('volume is up, down, mute or unmute'); await press(k); return `volume ${v}`; }
    if (cmd === 'key') { const k = parseKey(value); await press(SAMSUNG_KEYS[k]); return `pressed ${k}`; }
    if (cmd === 'status') {
      const r = await httpRequest({ host: dev.host, port: 8001, path: '/api/v2/' });
      let j = {};
      try { j = JSON.parse(r.text); } catch { /* not JSON */ }
      return j.device ? `${j.device.name || 'Samsung TV'}, ${j.device.PowerState ? `power: ${j.device.PowerState}` : 'on'}` : 'on';
    }
    throw new Error('not supported');
  },
};

// ---------- Android TV / Google TV / Android projectors (ADB over the network, :5555) ----------
const ANDROID_KEYS = { home: 'KEYCODE_HOME', back: 'KEYCODE_BACK', up: 'KEYCODE_DPAD_UP', down: 'KEYCODE_DPAD_DOWN', left: 'KEYCODE_DPAD_LEFT', right: 'KEYCODE_DPAD_RIGHT', ok: 'KEYCODE_DPAD_CENTER', menu: 'KEYCODE_MENU', play: 'KEYCODE_MEDIA_PLAY', pause: 'KEYCODE_MEDIA_PAUSE' };
// Well-known apps: names people say, and their Android TV package names.
const ANDROID_APPS = {
  youtube: 'com.google.android.youtube.tv', netflix: 'com.netflix.ninja', 'prime video': 'com.amazon.amazonvideo.livingroom', prime: 'com.amazon.amazonvideo.livingroom',
  'disney+': 'com.disney.disneyplus', hotstar: 'in.startv.hotstar', 'jiohotstar': 'in.startv.hotstar', spotify: 'com.spotify.tv.android', 'play store': 'com.android.vending',
  settings: 'com.android.tv.settings', 'google tv': 'com.google.android.apps.tv.launcherx', 'youtube music': 'com.google.android.youtube.tvmusic', plex: 'com.plexapp.android', vlc: 'org.videolan.vlc', kodi: 'org.xbmc.kodi',
};
const androidDriver = {
  kind: 'android', label: 'Android TV / Google TV / Android projector', port: 5555,
  commands: ['power', 'input', 'volume', 'key', 'app', 'install', 'status'],
  async run(dev, secret, cmd, value, ctx = {}) {
    let s = secret;
    if (!s || !s.adbKey) { s = { ...(s || {}), adbKey: adb.newKey() }; ctx.saveSecret(s); }
    const sh = (command) => adb.shell({ host: dev.host, port: dev.port || 5555, keyPem: s.adbKey, command, onNeedsApproval: ctx.onNeedsApproval, name: 'aeva@computer' });
    const key = (k) => sh(`input keyevent ${k}`);
    if (cmd === 'power') { const w = parseOnOff(value); await key(w === 'on' ? 'KEYCODE_WAKEUP' : w === 'off' ? 'KEYCODE_SLEEP' : 'KEYCODE_POWER'); return `power ${w}`; }
    if (cmd === 'input') { parseHdmi(value); await key('KEYCODE_TV_INPUT'); return 'opened the input list (Android TVs differ in how inputs are chosen; pick it with the remote or say "press down" and "ok")'; }
    if (cmd === 'volume') { const v = String(value).toLowerCase(); const k = { up: 'KEYCODE_VOLUME_UP', down: 'KEYCODE_VOLUME_DOWN', mute: 'KEYCODE_VOLUME_MUTE', unmute: 'KEYCODE_VOLUME_MUTE' }[v]; if (!k) throw new Error('volume is up, down, mute or unmute'); await key(k); return `volume ${v}`; }
    if (cmd === 'key') { const k = parseKey(value); await key(ANDROID_KEYS[k]); return `pressed ${k}`; }
    if (cmd === 'app') {
      const want = String(value || '').trim().toLowerCase();
      if (!/^[\p{L}\p{N} +&.'-]{1,40}$/u.test(want)) throw new Error('give the app\'s name');
      let pkg = ANDROID_APPS[want];
      const installed = (await sh('pm list packages')).split('\n').map((l) => l.replace(/^package:/, '').trim()).filter(Boolean);
      if (!pkg || !installed.includes(pkg)) {
        const word = want.replace(/[^a-z0-9]/g, '');
        pkg = installed.find((p) => p.split('.').some((part) => part === word)) || installed.find((p) => word.length >= 4 && p.includes(word));
      }
      if (!pkg || !installed.includes(pkg)) throw new Error(`no app called "${value}" on the device`);
      if (!/^[a-zA-Z0-9_.]+$/.test(pkg)) throw new Error('unexpected app name');
      await sh(`monkey -p ${pkg} -c android.intent.category.LAUNCHER 1`);
      return `opened ${value}`;
    }
    // Install: opens the app's page in the device's store (Google Play, or another store that
    // opens market:// links); the user presses Install with the remote. APK files from the
    // computer are installed from Settings → Devices (androidInstallApk), after a confirmation.
    if (cmd === 'install') {
      const want = String(value || '').trim();
      if (!/^[\p{L}\p{N} +&.'-]{1,40}$/u.test(want)) throw new Error('give the app\'s name');
      const pkg = ANDROID_APPS[want.toLowerCase()];
      const uri = pkg ? `market://details?id=${pkg}` : `market://search?q=${encodeURIComponent(want).replace(/'/g, '%27')}&c=apps`;
      const out = await sh(`am start -a android.intent.action.VIEW -d '${uri}'`);
      if (/Error|unable to resolve/i.test(out)) throw new Error('this device has no app store that Aeva can open (no Google Play): install an APK file from Settings → Devices instead');
      return `opened ${pkg ? want : `a search for "${want}"`} in the device's app store: press Install with the remote`;
    }
    if (cmd === 'status') {
      const model = (await sh('getprop ro.product.model')).trim();
      const awake = /mWakefulness=Awake/.test(await sh('dumpsys power | grep mWakefulness'));
      return `${model || 'Android device'}, ${awake ? 'on' : 'asleep'}`;
    }
    throw new Error('not supported');
  },
};

// From Settings → Devices only, after the user confirmed: an APK file from the computer is
// sent to the device and installed with the package manager, then the copy is removed.
const APK_TMP = '/data/local/tmp/aeva-install.apk';
function androidKey(secret, ctx) {
  if (secret && secret.adbKey) return secret.adbKey;
  const s = { ...(secret || {}), adbKey: adb.newKey() };
  ctx.saveSecret(s);
  return s.adbKey;
}
async function androidInstallApk(dev, secret, data, ctx = {}) {
  if (!Buffer.isBuffer(data) || data.length < 4 || data.readUInt32LE(0) !== 0x04034b50) throw new Error('that is not an APK file (an Android app file is a zip)');
  if (data.length > 1024 * 1024 * 1024) throw new Error('that file is over 1 GB');
  const conn = { host: dev.host, port: dev.port || 5555, keyPem: androidKey(secret, ctx), onNeedsApproval: ctx.onNeedsApproval, name: 'aeva@computer' };
  await adb.push({ ...conn, data, remotePath: APK_TMP, onProgress: ctx.onProgress, timeoutMs: 120000 });
  try {
    const out = await adb.shell({ ...conn, command: `pm install -r ${APK_TMP}`, timeoutMs: 180000 });
    if (!/Success/.test(out)) throw new Error(`the device didn't install it: ${out.trim().slice(0, 200) || 'no reason given'}`);
    return 'installed';
  } finally {
    await adb.shell({ ...conn, command: `rm -f ${APK_TMP}` }).catch(() => {});
  }
}
// Apps the user installed (not the system's), and removing one of them.
async function androidUserApps(dev, secret, ctx = {}) {
  const out = await adb.shell({ host: dev.host, port: dev.port || 5555, keyPem: androidKey(secret, ctx), onNeedsApproval: ctx.onNeedsApproval, command: 'pm list packages -3' });
  return out.split('\n').map((l) => l.replace(/^package:/, '').trim()).filter((p) => /^[a-zA-Z0-9_.]+$/.test(p)).sort();
}
async function androidUninstall(dev, secret, pkg, ctx = {}) {
  if (!/^[a-zA-Z0-9_.]{3,200}$/.test(String(pkg))) throw new Error('not an app name');
  const apps = await androidUserApps(dev, secret, ctx);
  if (!apps.includes(pkg)) throw new Error('only apps that were installed on the device (not its own system apps) can be removed');
  const out = await adb.shell({ host: dev.host, port: dev.port || 5555, keyPem: androidKey(secret, ctx), command: `pm uninstall ${pkg}` });
  if (!/Success/.test(out)) throw new Error(`the device didn't remove it: ${out.trim().slice(0, 200)}`);
  return 'removed';
}

// ---------- WiZ bulbs (UDP 38899, no pairing) ----------
const wizDriver = {
  kind: 'wiz', label: 'WiZ light', port: 38899,
  commands: ['power', 'brightness', 'color', 'warmth', 'status'],
  async run(dev, _secret, cmd, value) {
    const send = async (method, params = {}) => {
      const r = JSON.parse(await udpRequest({ host: dev.host, port: dev.port || 38899, message: JSON.stringify({ method, params }) }));
      if (r.error) throw new Error(r.error.message || 'the light refused');
      return r.result || {};
    };
    if (cmd === 'power') {
      let w = parseOnOff(value);
      if (w === 'toggle') w = (await send('getPilot')).state ? 'off' : 'on';
      await send('setPilot', { state: w === 'on' });
      return `turned ${w}`;
    }
    if (cmd === 'brightness') { const p = parsePercent(value); await send('setPilot', p === 0 ? { state: false } : { state: true, dimming: Math.max(10, p) }); return p === 0 ? 'turned off' : `brightness ${Math.max(10, p)}%`; }
    if (cmd === 'color') { const [r, g, b] = parseColor(value); await send('setPilot', { state: true, r, g, b }); return `colour set to ${value}`; }
    if (cmd === 'warmth') { const k = Math.max(2200, Math.min(6500, parseKelvin(value))); await send('setPilot', { state: true, temp: k }); return `white at ${k} K`; }
    if (cmd === 'status') { const p = await send('getPilot'); return `${p.state ? 'on' : 'off'}${p.dimming ? `, ${p.dimming}%` : ''}`; }
    throw new Error('not supported');
  },
};

// ---------- Philips Hue (bridge, API v1 over HTTP; pairing: press the bridge's button) ----------
function rgbToXy([r, g, b]) {
  const lin = (c) => { const v = c / 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92; };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const X = R * 0.664511 + G * 0.154324 + B * 0.162028;
  const Y = R * 0.283881 + G * 0.668433 + B * 0.047685;
  const Z = R * 0.000088 + G * 0.072310 + B * 0.986039;
  const sum = X + Y + Z || 1;
  return [Number((X / sum).toFixed(4)), Number((Y / sum).toFixed(4))];
}
async function huePair(dev) {
  const r = await httpRequest({ host: dev.host, port: dev.port || 80, method: 'POST', path: '/api', body: JSON.stringify({ devicetype: 'aeva#computer' }) });
  const j = JSON.parse(r.text)[0] || {};
  if (j.success && j.success.username) return j.success.username;
  if (j.error && j.error.type === 101) throw new Error('press the round button on the Hue bridge, then try again within 30 seconds');
  throw new Error((j.error && j.error.description) || 'the bridge refused');
}
const hueDriver = {
  kind: 'hue', label: 'Philips Hue bridge (all its lights, or a room by name)', port: 80,
  commands: ['power', 'brightness', 'color', 'warmth', 'status'],
  pair: huePair,
  async run(dev, secret, cmd, value, ctx = {}) {
    if (!secret || !secret.username) throw new Error('not paired yet: in Settings → Devices, press the bridge\'s button, then Pair');
    const base = `/api/${encodeURIComponent(secret.username)}`;
    const get = async (p) => JSON.parse((await httpRequest({ host: dev.host, port: dev.port || 80, path: `${base}${p}` })).text);
    // A room or light named in `target`, else all lights (group 0).
    let path = '/groups/0/action';
    if (ctx.target) {
      const t = String(ctx.target).toLowerCase();
      const groups = await get('/groups');
      const g = Object.entries(groups).find(([, v]) => String(v.name).toLowerCase() === t);
      if (g) path = `/groups/${g[0]}/action`;
      else {
        const lights = await get('/lights');
        const l = Object.entries(lights).find(([, v]) => String(v.name).toLowerCase() === t);
        if (!l) throw new Error(`no room or light called "${ctx.target}" on the bridge`);
        path = `/lights/${l[0]}/state`;
      }
    }
    const put = async (state) => {
      const r = await httpRequest({ host: dev.host, port: dev.port || 80, method: 'PUT', path: `${base}${path}`, body: JSON.stringify(state) });
      const j = JSON.parse(r.text);
      const err = Array.isArray(j) && j.find((x) => x.error);
      if (err) throw new Error(err.error.description);
    };
    if (cmd === 'power') { let w = parseOnOff(value); if (w === 'toggle') { const g = await get('/groups/0'); w = g.state && g.state.any_on ? 'off' : 'on'; } await put({ on: w === 'on' }); return `turned ${w}`; }
    if (cmd === 'brightness') { const p = parsePercent(value); await put(p === 0 ? { on: false } : { on: true, bri: Math.max(1, Math.round(p * 2.54)) }); return p === 0 ? 'turned off' : `brightness ${p}%`; }
    if (cmd === 'color') { await put({ on: true, xy: rgbToXy(parseColor(value)) }); return `colour set to ${value}`; }
    if (cmd === 'warmth') { const k = parseKelvin(value); await put({ on: true, ct: Math.max(153, Math.min(500, Math.round(1e6 / k))) }); return `white at ${k} K`; }
    if (cmd === 'status') { const lights = await get('/lights'); const all = Object.values(lights); return `${all.filter((l) => l.state && l.state.on).length} of ${all.length} lights on`; }
    throw new Error('not supported');
  },
};

// ---------- Yeelight (TCP 55443; "LAN Control" must be on in the Yeelight app) ----------
const yeelightDriver = {
  kind: 'yeelight', label: 'Yeelight light', port: 55443,
  commands: ['power', 'brightness', 'color', 'warmth', 'status'],
  async run(dev, _secret, cmd, value) {
    // One JSON command per line; the reply with id 1 is the answer.
    const send = (method, params) => new Promise((resolve, reject) => {
      const sock = net.connect({ host: dev.host, port: dev.port || 55443 }, () => sock.write(`${JSON.stringify({ id: 1, method, params })}\r\n`));
      let buf = '';
      const timer = setTimeout(() => { sock.destroy(); reject(new Error('the light did not answer')); }, 5000);
      sock.on('data', (d) => {
        buf += d;
        const line = buf.split('\r\n').find((l) => /"id":\s*1\b/.test(l));
        if (!line) return;
        clearTimeout(timer);
        sock.destroy();
        try { const j = JSON.parse(line); if (j.error) reject(new Error(j.error.message || 'the light refused')); else resolve(j.result); } catch (e) { reject(e); }
      });
      sock.on('error', (e) => { clearTimeout(timer); reject(new Error(e.code === 'ECONNREFUSED' ? 'refused: turn on LAN Control for this light in the Yeelight app' : e.message)); });
    });
    if (cmd === 'power') { const w = parseOnOff(value); await send(w === 'toggle' ? 'toggle' : 'set_power', w === 'toggle' ? [] : [w, 'smooth', 300]); return `turned ${w}`; }
    if (cmd === 'brightness') { const p = parsePercent(value); if (p === 0) await send('set_power', ['off', 'smooth', 300]); else { await send('set_power', ['on', 'smooth', 300]); await send('set_bright', [Math.max(1, p), 'smooth', 300]); } return p === 0 ? 'turned off' : `brightness ${p}%`; }
    if (cmd === 'color') { const [r, g, b] = parseColor(value); await send('set_power', ['on', 'smooth', 300]); await send('set_rgb', [r * 65536 + g * 256 + b, 'smooth', 300]); return `colour set to ${value}`; }
    if (cmd === 'warmth') { const k = Math.max(1700, Math.min(6500, parseKelvin(value))); await send('set_power', ['on', 'smooth', 300]); await send('set_ct_abx', [k, 'smooth', 300]); return `white at ${k} K`; }
    if (cmd === 'status') { const [power, bright] = await send('get_prop', ['power', 'bright']); return `${power}${power === 'on' ? `, ${bright}%` : ''}`; }
    throw new Error('not supported');
  },
};

// ---------- Govee (LAN API: UDP 4003; "LAN Control" must be on in the Govee app) ----------
const goveeDriver = {
  kind: 'govee', label: 'Govee light', port: 4003,
  commands: ['power', 'brightness', 'color', 'warmth', 'status'],
  async run(dev, _secret, cmd, value) {
    const send = (c, data) => udpRequest({ host: dev.host, port: dev.port || 4003, message: JSON.stringify({ msg: { cmd: c, data } }), expectReply: false });
    if (cmd === 'power') { const w = parseOnOff(value, { toggle: false }); await send('turn', { value: w === 'on' ? 1 : 0 }); return `turned ${w} (Govee lights don't confirm)`; }
    if (cmd === 'brightness') { const p = parsePercent(value); if (p === 0) await send('turn', { value: 0 }); else { await send('turn', { value: 1 }); await send('brightness', { value: Math.max(1, p) }); } return p === 0 ? 'turned off' : `brightness ${p}%`; }
    if (cmd === 'color') { const [r, g, b] = parseColor(value); await send('colorwc', { color: { r, g, b }, colorTemInKelvin: 0 }); return `colour set to ${value}`; }
    if (cmd === 'warmth') { const k = Math.max(2000, Math.min(9000, parseKelvin(value))); await send('colorwc', { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: k }); return `white at ${k} K`; }
    if (cmd === 'status') {
      // The light answers devStatus to port 4002 of this computer.
      const r = await udpRequest({ host: dev.host, port: dev.port || 4003, message: JSON.stringify({ msg: { cmd: 'devStatus', data: {} } }), fromPort: 4002, timeoutMs: 3000 });
      const d = (JSON.parse(r).msg || {}).data || {};
      return `${d.onOff ? 'on' : 'off'}${d.onOff && d.brightness != null ? `, ${d.brightness}%` : ''}`;
    }
    throw new Error('not supported');
  },
};

const DRIVERS = Object.fromEntries([pjlinkDriver, rokuDriver, samsungDriver, androidDriver, wizDriver, hueDriver, yeelightDriver, goveeDriver].map((d) => [d.kind, d]));
const COMMANDS = ['power', 'input', 'volume', 'key', 'app', 'install', 'brightness', 'color', 'warmth', 'blank', 'status'];

module.exports = { androidInstallApk, androidUserApps, androidUninstall, DRIVERS, COMMANDS, KEYS, parseColor, parseKelvin, parsePercent, parseOnOff, parseHdmi, rgbToXy, pjlinkCommand, samsungKey, huePair, httpRequest, udpRequest, ANDROID_APPS };
