'use strict';
// Devices on the local network, against stand-ins that follow each protocol.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const dgram = require('dgram');
const crypto = require('crypto');
const { DRIVERS, parseColor, parseKelvin, rgbToXy } = require('../app/lib/devices/drivers');
const { Devices, localAddress } = require('../app/lib/devices');
const adb = require('../app/lib/devices/adb');
const { classifySsdp, classifyYeelight, broadcastAddresses } = require('../app/lib/devices/discover');
const DoTags = require('../app/renderer/dotags');

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
// The drivers only take local network addresses; the stand-ins run on 127.0.0.1, so the
// tests call drivers directly, and test the address rule separately.
const dev = (kind, port) => ({ id: 'x', kind, name: kind, host: '127.0.0.1', port });

test('only local network addresses, written as numbers', () => {
  for (const ok of ['192.168.1.40', '10.0.0.5', '172.16.3.2', '172.31.255.1', '169.254.10.2']) assert.ok(localAddress(ok), ok);
  for (const no of ['8.8.8.8', '172.32.0.1', '127.0.0.1', 'projector.local', 'evil.example', '192.168.1.300', '', '100.64.1.2']) assert.ok(!localAddress(no), no);
});

test('PJLink: password handshake, power, input, blank and errors', async () => {
  const seen = [];
  const server = net.createServer((s) => {
    s.write('PJLINK 1 498e4a67\r');
    s.on('data', (d) => {
      const line = d.toString().trim();
      seen.push(line);
      const expect = crypto.createHash('md5').update('498e4a67secret').digest('hex');
      if (!line.startsWith(expect)) { s.write('PJLINK ERRA\r'); return; }
      const cmd = line.slice(32);
      const reply = { '%1POWR ?': '%1POWR=0', '%1POWR 1': '%1POWR=OK', '%1INPT 32': '%1INPT=OK', '%1INPT 34': '%1INPT=ERR2', '%1AVMT 31': '%1AVMT=OK', '%1LAMP ?': '%1LAMP=1234 1', '%1ERST ?': '%1ERST=000000' }[cmd];
      s.write(`${reply || '%1XXXX=ERR1'}\r`);
    });
  });
  const port = await listen(server);
  const d = dev('pjlink', port);
  const run = (cmd, v, pw = 'secret') => DRIVERS.pjlink.run(d, { password: pw }, cmd, v);
  try {
    assert.match(await run('power', 'toggle'), /turning on/);
    assert.match(await run('input', 'HDMI 2'), /digital input 2/);
    await assert.rejects(run('input', 'hdmi4'), /doesn't have that input/);
    assert.match(await run('blank', 'on'), /blanked/);
    assert.match(await run('status'), /power: off \(standby\), lamp hours: 1234/);
    await assert.rejects(run('power', 'on', 'wrong'), /wrong PJLink password/);
    await assert.rejects(DRIVERS.pjlink.run(d, null, 'power', 'on'), /asks for a PJLink password/);
    assert.ok(seen.some((l) => l.endsWith('%1POWR 1')));
  } finally { server.close(); }
});

test('Roku: keys, inputs, apps by name, and the "mobile apps" refusal', async () => {
  const posts = [];
  let refuse = false;
  const server = http.createServer((req, res) => {
    if (req.method === 'POST') { posts.push(req.url); res.writeHead(refuse ? 403 : 200); res.end(); return; }
    if (req.url === '/query/apps') { res.end('<apps><app id="12">Netflix</app><app id="837">YouTube</app></apps>'); return; }
    res.end('<device-info><friendly-device-name>Living room</friendly-device-name><power-mode>PowerOn</power-mode></device-info>');
  });
  const port = await listen(server);
  const d = dev('roku', port);
  try {
    await DRIVERS.roku.run(d, null, 'power', 'off');
    await DRIVERS.roku.run(d, null, 'input', 'hdmi3');
    await DRIVERS.roku.run(d, null, 'key', 'ok');
    assert.match(await DRIVERS.roku.run(d, null, 'app', 'youtube'), /opened YouTube/);
    await assert.rejects(DRIVERS.roku.run(d, null, 'app', 'spotify'), /no app called "spotify" \(it has: Netflix, YouTube/);
    assert.deepStrictEqual(posts, ['/keypress/PowerOff', '/keypress/InputHDMI3', '/keypress/Select', '/launch/837']);
    assert.match(await DRIVERS.roku.run(d, null, 'status'), /Living room, power: PowerOn/);
    refuse = true;
    await assert.rejects(DRIVERS.roku.run(d, null, 'key', 'home'), /Control by mobile apps/);
  } finally { server.close(); }
});

test('Android (ADB): signs the token, sends its key when unknown, runs a shell command', async () => {
  // The device learns the computer's public key from the RSAPUBLICKEY message (Android format).
  let pub = null;
  let approvalShown = false;
  const commands = [];
  const server = net.createServer((s) => {
    const reader = new adb.Reader();
    const token = crypto.randomBytes(20);
    s.on('data', (chunk) => {
      for (const m of reader.push(chunk)) {
        if (m.cmd === 'CNXN') s.write(adb.packet('AUTH', adb.AUTH_TOKEN, 0, token));
        else if (m.cmd === 'AUTH' && m.arg0 === adb.AUTH_SIGNATURE) {
          // As adbd: the signature must decrypt to SHA-1 DigestInfo + the token.
          const ok = pub && crypto.publicDecrypt({ key: pub, padding: crypto.constants.RSA_PKCS1_PADDING }, m.data).subarray(15).equals(token);
          s.write(ok ? adb.packet('CNXN', 0x01000000, 4096, Buffer.from('device::ro.product.model=Projector;\0')) : adb.packet('AUTH', adb.AUTH_TOKEN, 0, token));
        } else if (m.cmd === 'AUTH' && m.arg0 === adb.AUTH_RSAPUBLICKEY) {
          // Read the key from Android's format: 64 words, n0inv, modulus (little-endian), rr, exponent.
          const b = Buffer.from(m.data.toString().split(' ')[0], 'base64');
          assert.strictEqual(b.length, 524);
          assert.strictEqual(b.readUInt32LE(0), 64);
          const nBuf = Buffer.from(b.subarray(8, 264)).reverse();
          const e = b.readUInt32LE(520);
          const eBuf = Buffer.from(e.toString(16).padStart(6, '0'), 'hex');
          pub = crypto.createPublicKey({ key: { kty: 'RSA', n: nBuf.toString('base64url'), e: eBuf.toString('base64url') }, format: 'jwk' });
          // the user pressed Allow
          s.write(adb.packet('CNXN', 0x01000000, 4096, Buffer.from('device::\0')));
        } else if (m.cmd === 'OPEN') {
          commands.push(m.data.toString().replace(/\0$/, ''));
          s.write(adb.packet('OKAY', 7, m.arg0));
          s.write(adb.packet('WRTE', 7, m.arg0, Buffer.from(m.data.includes('getprop') ? 'XGIMI Horizon\n' : m.data.includes('pm list') ? 'package:com.netflix.ninja\npackage:com.google.android.youtube.tv\n' : '')));
          s.write(adb.packet('CLSE', 7, m.arg0));
        }
      }
    });
  });
  const port = await listen(server);
  const d = dev('android', port);
  let saved = null;
  const ctx = { saveSecret: (x) => { saved = x; }, onNeedsApproval: () => { approvalShown = true; } };
  try {
    assert.match(await DRIVERS.android.run(d, null, 'key', 'home', ctx), /pressed home/);
    assert.ok(approvalShown, 'the device asked to allow the key');
    assert.ok(saved && /BEGIN RSA PRIVATE KEY/.test(saved.adbKey), 'a key was made and saved');
    approvalShown = false;
    // Next time the key is known: no question.
    assert.match(await DRIVERS.android.run(d, saved, 'app', 'Netflix', ctx), /opened Netflix/);
    assert.ok(!approvalShown);
    assert.match(await DRIVERS.android.run(d, saved, 'status', '', ctx), /XGIMI Horizon/);
    assert.ok(commands.includes('shell:input keyevent KEYCODE_HOME'));
    assert.ok(commands.includes('shell:monkey -p com.netflix.ninja -c android.intent.category.LAUNCHER 1'));
    await assert.rejects(DRIVERS.android.run(d, saved, 'app', 'rm -rf /; x', ctx), /give the app's name/);
  } finally { server.close(); }
});

test('WiZ, Yeelight and Govee lights: the messages they expect', async () => {
  // WiZ: UDP JSON, answers each message.
  const wizGot = [];
  const wiz = dgram.createSocket('udp4');
  wiz.on('message', (m, r) => { const j = JSON.parse(m); wizGot.push(j); wiz.send(JSON.stringify({ method: j.method, result: j.method === 'getPilot' ? { state: true, dimming: 40 } : { success: true } }), r.port, r.address); });
  await new Promise((r) => wiz.bind(0, '127.0.0.1', r));
  const w = dev('wiz', wiz.address().port);
  await DRIVERS.wiz.run(w, null, 'brightness', '30%');
  await DRIVERS.wiz.run(w, null, 'color', 'blue');
  await DRIVERS.wiz.run(w, null, 'warmth', 'warm');
  assert.match(await DRIVERS.wiz.run(w, null, 'power', 'toggle'), /turned off/);
  assert.deepStrictEqual(wizGot.filter((j) => j.method === 'setPilot').map((j) => j.params), [{ state: true, dimming: 30 }, { state: true, r: 0, g: 0, b: 255 }, { state: true, temp: 2700 }, { state: false }]);
  wiz.close();

  // Yeelight: one JSON line per command over TCP.
  const yeeGot = [];
  const yee = net.createServer((s) => s.on('data', (d) => { for (const line of d.toString().split('\r\n').filter(Boolean)) { const j = JSON.parse(line); yeeGot.push(j); s.write(`${JSON.stringify({ id: j.id, result: j.method === 'get_prop' ? ['on', '55'] : ['ok'] })}\r\n`); } }));
  const y = dev('yeelight', await listen(yee));
  await DRIVERS.yeelight.run(y, null, 'color', '#ff8800');
  assert.match(await DRIVERS.yeelight.run(y, null, 'status'), /on, 55%/);
  assert.deepStrictEqual(yeeGot.slice(0, 2).map((j) => [j.method, j.params[0]]), [['set_power', 'on'], ['set_rgb', 0xff8800]]);
  yee.close();

  // Govee: UDP JSON {msg:{cmd,data}}, no answer.
  const goveeGot = [];
  const gov = dgram.createSocket('udp4');
  gov.on('message', (m) => goveeGot.push(JSON.parse(m).msg));
  await new Promise((r) => gov.bind(0, '127.0.0.1', r));
  const g = dev('govee', gov.address().port);
  await DRIVERS.govee.run(g, null, 'brightness', '60');
  await DRIVERS.govee.run(g, null, 'warmth', 'cool');
  await new Promise((r) => setTimeout(r, 100));
  assert.deepStrictEqual(goveeGot, [{ cmd: 'turn', data: { value: 1 } }, { cmd: 'brightness', data: { value: 60 } }, { cmd: 'colorwc', data: { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 5500 } }]);
  gov.close();
});

test('Hue: pairing needs the button; rooms by name; colour as xy', async () => {
  let pressed = false;
  const puts = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/api') { res.end(JSON.stringify([pressed ? { success: { username: 'abc123' } } : { error: { type: 101, description: 'link button not pressed' } }])); return; }
      if (req.url === '/api/abc123/groups') { res.end(JSON.stringify({ 1: { name: 'Bedroom' } })); return; }
      if (req.url === '/api/abc123/lights') { res.end(JSON.stringify({ 1: { name: 'Desk', state: { on: true } }, 2: { name: 'Lamp', state: { on: false } } })); return; }
      if (req.method === 'PUT') { puts.push([req.url, JSON.parse(body)]); res.end(JSON.stringify([{ success: {} }])); return; }
      res.end('{}');
    });
  });
  const port = await listen(server);
  const d = dev('hue', port);
  try {
    await assert.rejects(DRIVERS.hue.pair(d), /press the round button/);
    pressed = true;
    assert.strictEqual(await DRIVERS.hue.pair(d), 'abc123');
    const s = { username: 'abc123' };
    await DRIVERS.hue.run(d, s, 'brightness', '50', { target: 'bedroom' });
    await DRIVERS.hue.run(d, s, 'warmth', '2500', {});
    await DRIVERS.hue.run(d, s, 'color', 'red', { target: 'Desk' });
    await assert.rejects(DRIVERS.hue.run(d, s, 'power', 'on', { target: 'Garage' }), /no room or light called "Garage"/);
    assert.deepStrictEqual(puts.map((p) => p[0]), ['/api/abc123/groups/1/action', '/api/abc123/groups/0/action', '/api/abc123/lights/1/state']);
    assert.deepStrictEqual(puts[0][1], { on: true, bri: 127 });
    assert.deepStrictEqual(puts[1][1], { on: true, ct: 400 });
    assert.deepStrictEqual(puts[2][1].xy, rgbToXy([255, 0, 0]));
    assert.match(await DRIVERS.hue.run(d, s, 'status', '', {}), /1 of 2 lights on/);
  } finally { server.close(); }
});

test('values: colours, warmth, brightness are checked; unknown ones refused', () => {
  assert.deepStrictEqual(parseColor('#00FF7f'), [0, 255, 127]);
  assert.deepStrictEqual(parseColor('Purple'), [140, 0, 255]);
  assert.throws(() => parseColor('sparkly'), /unknown colour/);
  assert.strictEqual(parseKelvin('3000K'), 3000);
  assert.throws(() => parseKelvin('900'), /warmth is/);
  const [x, y] = rgbToXy([255, 255, 255]);
  assert.ok(Math.abs(x - 0.3227) < 0.01 && Math.abs(y - 0.329) < 0.01, `white is about D65 (${x}, ${y})`);
});

test('the manager: adding, names, finding by name or kind, commands only a device has', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-dev-'));
  const store = {};
  const secrets = { get: (k) => store[k], set: (k, v) => { if (v == null) delete store[k]; else store[k] = v; }, remove: (k) => { delete store[k]; } };
  const calls = [];
  const fake = (kind, label, commands) => ({ kind, label, port: 1, commands, run: async (d, s, cmd, v, ctx) => { calls.push([d.name, cmd, v, ctx.target, s]); return 'done'; } });
  const m = new Devices({ dataDir: dir, secrets, drivers: { pjlink: fake('pjlink', 'Projector (PJLink)', ['power', 'input', 'status']), wiz: fake('wiz', 'WiZ light', ['power', 'brightness']) } });
  await assert.rejects(m.add({ kind: 'pjlink', host: '8.8.8.8' }), /address on your network/);
  const p = await m.add({ kind: 'pjlink', host: '192.168.1.20', password: 'pw' });
  assert.strictEqual(p.name, 'Projector');
  await m.add({ kind: 'wiz', host: '192.168.1.30', name: 'Desk lamp' });
  await assert.rejects(m.add({ kind: 'wiz', host: '192.168.1.30' }), /already added/);
  assert.strictEqual(m.find('the projector').id, p.id);
  assert.strictEqual(m.find('lamp').name, 'Desk lamp');
  assert.strictEqual(m.find('lights').name, 'Desk lamp'); // the only light
  const ok = await m.command({ device: 'Projector', command: 'input', value: 'hdmi1' });
  assert.ok(ok.ok);
  assert.deepStrictEqual(calls[0].slice(0, 3), ['Projector', 'input', 'hdmi1']);
  assert.deepStrictEqual(calls[0][4], { password: 'pw' });
  const no = await m.command({ device: 'Desk lamp', command: 'input', value: 'hdmi1' });
  assert.match(no.message, /can't do "input" \(it can: power, brightness\)/);
  assert.match((await m.command({ device: 'Garage', command: 'power' })).message, /no device called "Garage" \(yours: Projector, Desk lamp\)/);
  assert.ok(!(await m.command({ device: 'Projector', command: 'install' })).ok);
  m.remove(p.id);
  assert.strictEqual(store[`device:${p.id}`], undefined, 'its password is removed too');
  assert.strictEqual(m.promptList().length, 1);
});

test('the device tag, finding devices, and what the model is told', () => {
  const tag = DoTags.parse('<do action="device" device="Projector" command="input" value="hdmi2"/>');
  assert.deepStrictEqual(tag[0], { action: 'device', device: 'Projector', command: 'input', value: 'hdmi2' });
  assert.ok(DoTags.malformed('<do action="device" command="power"/>').length, 'a device must be named');
  assert.match(DoTags.describe(tag[0]), /Projector: input hdmi2/);
  assert.deepStrictEqual(classifySsdp('HTTP/1.1 200 OK\r\nST: roku:ecp\r\nLOCATION: http://192.168.1.5:8060/\r\n', '192.168.1.5'), { kind: 'roku', host: '192.168.1.5', port: 8060, name: 'Roku' });
  assert.strictEqual(classifySsdp('HTTP/1.1 200 OK\r\nhue-bridgeid: 001788FFFE\r\nSERVER: Hue/1.0 UPnP/1.0 IpBridge/1.60\r\n', '192.168.1.6').kind, 'hue');
  assert.strictEqual(classifySsdp('HTTP/1.1 200 OK\r\nST: urn:samsung.com:device:RemoteControlReceiver:1\r\n', '192.168.1.7').kind, 'samsung');
  assert.strictEqual(classifySsdp('HTTP/1.1 200 OK\r\nST: upnp:rootdevice\r\nSERVER: Linux\r\n', '192.168.1.8'), null);
  assert.deepStrictEqual(classifyYeelight('HTTP/1.1 200 OK\r\nLocation: yeelight://192.168.1.9:55443\r\nid: 0x1\r\nmodel: color\r\nname: \r\n', '192.168.1.9'), { kind: 'yeelight', host: '192.168.1.9', port: 55443, name: 'Yeelight color', id: '0x1' });
  assert.ok(broadcastAddresses({ en0: [{ family: 'IPv4', address: '192.168.1.23', netmask: '255.255.255.0', internal: false }] }).includes('192.168.1.255'));
  const { systemPrompt } = require('../app/lib/prompt');
  const base = { hw: { identity: { name: 'Mac mini' }, osName: 'macOS', totalRamGB: 16 }, plan: { tier: { label: 'Full' }, model: { name: 'Gemma 4 12B' }, tierId: 'full' }, inputs: ['text'] };
  assert.doesNotMatch(systemPrompt({ ...base, canAct: true }), /action="device"/);
  assert.match(systemPrompt({ ...base, canAct: true, devices: [{ name: 'Projector', label: 'Projector (PJLink)', commands: ['power', 'input'] }] }), /"Projector" \(Projector \(PJLink\): power, input\)/);
});

test('Samsung: wss with the TV\'s own certificate, a token after Allow, then keys', async (t) => {
  const { execFileSync } = require('child_process');
  const tls = require('tls');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-tv-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=SmartViewSDK'], { stdio: 'ignore' });
  } catch { t.skip('openssl is not available'); return; }
  const { frame, readFrames } = require('../app/lib/devices/ws');
  const keys = [];
  let urls = [];
  const server = tls.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, (s) => {
    let head = '';
    const state = { buf: Buffer.alloc(0) };
    let open = false;
    s.on('data', (d) => {
      if (!open) {
        head += d.toString();
        if (!head.includes('\r\n\r\n')) return;
        const url = head.split(' ')[1];
        urls.push(url);
        const key = head.match(/Sec-WebSocket-Key: (\S+)/)[1];
        const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
        s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
        open = true;
        const token = /token=/.test(url) ? null : 'tok42';
        // A server frame is unmasked: build one by hand.
        const text = JSON.stringify({ event: 'ms.channel.connect', data: token ? { token } : {} });
        s.write(Buffer.concat([Buffer.from([0x81, text.length]), Buffer.from(text)]));
        return;
      }
      // Client frames are masked: unmask them.
      state.buf = Buffer.concat([state.buf, d]);
      for (;;) {
        const b = state.buf;
        if (b.length < 2) return;
        let len = b[1] & 0x7f;
        let off = 2;
        if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
        if (b.length < off + 4 + len) return;
        const mask = b.subarray(off, off + 4);
        const payload = Buffer.from(b.subarray(off + 4, off + 4 + len));
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        keys.push(JSON.parse(payload.toString()));
        state.buf = b.subarray(off + 4 + len);
      }
    });
    s.on('error', () => {});
  });
  const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
  const d = dev('samsung', port);
  let saved = null;
  try {
    await DRIVERS.samsung.run(d, null, 'volume', 'up', { saveSecret: (x) => { saved = x; } });
    assert.deepStrictEqual(saved, { token: 'tok42' }, 'the token from Allow is kept');
    await DRIVERS.samsung.run(d, saved, 'input', 'hdmi2', { saveSecret: () => {} });
    assert.deepStrictEqual(keys.map((k) => k.params.DataOfCmd), ['KEY_VOLUP', 'KEY_HDMI2']);
    assert.strictEqual(keys[0].method, 'ms.remote.control');
    assert.match(urls[0], /^\/api\/v2\/channels\/samsung\.remote\.control\?name=QWV2YQ%3D%3D$/);
    assert.match(urls[1], /token=tok42/);
    await assert.rejects(DRIVERS.samsung.run(d, saved, 'power', 'on', {}), /can't be turned on over the network/);
    void frame; void readFrames;
  } finally { server.close(); }
});

test('Android apps: store page from chat; APK sent in chunks, installed and its copy removed; uninstall only user apps', async () => {
  const { androidInstallApk, androidUserApps, androidUninstall } = require('../app/lib/devices/drivers');
  const keyPem = adb.newKey();
  const shells = [];
  const files = {};
  const server = net.createServer((s) => {
    const reader = new adb.Reader();
    const streams = new Map(); // localId -> { kind, buf }
    s.on('data', (chunk) => {
      for (const m of reader.push(chunk)) {
        if (m.cmd === 'CNXN') s.write(adb.packet('CNXN', 0x01000000, 256 * 1024, Buffer.from('device::\0')));
        else if (m.cmd === 'OPEN') {
          const svc = m.data.toString().replace(/\0$/, '');
          const remote = 100 + m.arg0;
          s.write(adb.packet('OKAY', remote, m.arg0));
          if (svc.startsWith('shell:')) {
            const cmd = svc.slice(6);
            shells.push(cmd);
            const out = cmd.startsWith('pm install') ? (files['/data/local/tmp/aeva-install.apk'] ? 'Performing Streamed Install\nSuccess\n' : 'Failure [no file]\n')
              : cmd === 'pm list packages -3' ? 'package:org.videolan.vlc\npackage:com.example.game\n'
              : cmd.startsWith('pm uninstall') ? 'Success\n'
              : cmd.startsWith('rm -f') ? (delete files['/data/local/tmp/aeva-install.apk'], '')
              : cmd.startsWith('am start') ? 'Starting: Intent { act=android.intent.action.VIEW }\n' : '';
            if (out) s.write(adb.packet('WRTE', remote, m.arg0, Buffer.from(out)));
            s.write(adb.packet('CLSE', remote, m.arg0));
          } else streams.set(m.arg0, { remote, buf: Buffer.alloc(0), path: null, data: [] });
        } else if (m.cmd === 'WRTE') {
          const st = streams.get(m.arg0); // WRTE(computer's id, device's id)
          s.write(adb.packet('OKAY', st.remote, m.arg0));
          st.buf = Buffer.concat([st.buf, m.data]);
          while (st.buf.length >= 8) {
            const id = st.buf.subarray(0, 4).toString();
            const n = st.buf.readUInt32LE(4);
            if (id === 'DONE') { files[st.path] = Buffer.concat(st.data); st.buf = st.buf.subarray(8); s.write(adb.packet('WRTE', st.remote, m.arg0, Buffer.concat([Buffer.from('OKAY'), Buffer.alloc(4)]))); continue; }
            if (st.buf.length < 8 + n) break;
            const body = st.buf.subarray(8, 8 + n);
            if (id === 'SEND') st.path = body.toString().split(',')[0];
            if (id === 'DATA') { assert.ok(n <= 128 * 1024, 'chunks fit the device\'s size'); st.data.push(Buffer.from(body)); }
            st.buf = st.buf.subarray(8 + n);
          }
        }
      }
    });
  });
  const port = await listen(server);
  const d = dev('android', port);
  const secret = { adbKey: keyPem };
  const ctx = { saveSecret: () => {}, onNeedsApproval: () => {} };
  try {
    // From chat: only the store page.
    assert.match(await DRIVERS.android.run(d, secret, 'install', 'Sky Map', ctx), /a search for "Sky Map" in the device's app store/);
    assert.match(await DRIVERS.android.run(d, secret, 'install', 'VLC', ctx), /opened VLC in the device's app store/);
    assert.match(await DRIVERS.android.run(d, secret, 'install', 'Netflix', ctx), /opened Netflix in the device's app store/);
    assert.ok(shells.includes("am start -a android.intent.action.VIEW -d 'market://search?q=Sky%20Map&c=apps'"));
    assert.ok(shells.includes("am start -a android.intent.action.VIEW -d 'market://details?id=org.videolan.vlc'"));
    assert.ok(shells.includes("am start -a android.intent.action.VIEW -d 'market://details?id=com.netflix.ninja'"));
    await assert.rejects(DRIVERS.android.run(d, secret, 'install', "x'; reboot; '", ctx), /give the app's name/);
    // From Settings: an APK, sent in pieces, installed, then its copy removed.
    const apk = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), crypto.randomBytes(300 * 1024)]);
    const progress = [];
    assert.strictEqual(await androidInstallApk(d, secret, apk, { ...ctx, onProgress: (a, b) => progress.push([a, b]) }), 'installed');
    assert.ok(progress.length >= 3 && progress[progress.length - 1][0] === apk.length, 'progress in chunks');
    assert.ok(shells.includes('pm install -r /data/local/tmp/aeva-install.apk'));
    assert.ok(shells.includes('rm -f /data/local/tmp/aeva-install.apk'), 'the copy on the device is removed');
    await assert.rejects(androidInstallApk(d, secret, Buffer.from('not a zip'), ctx), /not an APK/);
    assert.deepStrictEqual(await androidUserApps(d, secret, ctx), ['com.example.game', 'org.videolan.vlc']);
    assert.strictEqual(await androidUninstall(d, secret, 'org.videolan.vlc', ctx), 'removed');
    await assert.rejects(androidUninstall(d, secret, 'com.android.tv.settings', ctx), /only apps that were installed/);
    await assert.rejects(androidUninstall(d, secret, 'x; reboot', ctx), /not an app name/);
  } finally { server.close(); }
});
