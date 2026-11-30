'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { TailnetHelper, helperPath, runnableCopy } = require('../app/lib/tailnet');

const MOCK = path.join(__dirname, 'fixtures', 'mock-tailnet.js');
fs.chmodSync(MOCK, 0o755);

function setup(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-tn-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(path.join(bin, 'linux-x64'), { recursive: true });
  fs.copyFileSync(MOCK, helperPath(bin, 'linux-x64'));
  fs.chmodSync(helperPath(bin, 'linux-x64'), 0o755);
  const { spawn } = require('child_process');
  const h = new TailnetHelper({
    binDir: bin, platformKey: 'linux-x64', statePath: path.join(dir, 'drive', 'tailnet.enc'), platform: 'linux',
    spawnFn: (cmd, args, opts) => spawn(cmd, args, { ...opts, env: { ...process.env, MOCK_TAILNET_DIR: dir, ...env } }),
  });
  return { h, dir };
}

const until = (h, pred, ms = 5000) => new Promise((resolve, reject) => {
  if (pred(h.status)) { resolve(h.status); return; }
  const t = setTimeout(() => reject(new Error(`timed out; last status ${JSON.stringify(h.status)}`)), ms);
  h.on('status', (s) => { if (pred(s)) { clearTimeout(t); resolve(s); } });
});

test('starts, asks to sign in, then serves the https address; the key never appears in the arguments', async () => {
  const { h, dir } = setup();
  const key = crypto.randomBytes(32);
  h.start({ key, port: 8765 });
  const s1 = await until(h, (s) => s.state === 'NeedsLogin');
  assert.strictEqual(s1.signIn, 'https://login.tailscale.com/a/abc123def');
  assert.strictEqual(s1.ready, false);
  fs.writeFileSync(path.join(dir, 'signed-in'), '');
  const s2 = await until(h, (s) => s.ready);
  assert.strictEqual(s2.url, 'https://aeva.tail1234.ts.net');
  const call = JSON.parse(fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim());
  assert.deepStrictEqual(call.args, ['--state', path.join(dir, 'drive', 'tailnet.enc'), '--name', 'aeva', '--to', 'http://127.0.0.1:8765']);
  assert.ok(!call.args.join(' ').includes(key.toString('hex')));
  assert.strictEqual(call.keyHash, crypto.createHash('sha256').update(key.toString('hex')).digest('hex'));
  assert.ok(fs.existsSync(path.join(dir, 'drive', 'tailnet.enc')));
  h.stop();
  await until(h, (s) => !s.running);
});

test('HTTPS off in the tailnet: ready on the plain Tailscale address, problem still reported', async () => {
  const { h, dir } = setup({ MOCK_TAILNET_PROBLEM: 'https-off' });
  fs.writeFileSync(path.join(dir, 'signed-in'), '');
  h.start({ key: crypto.randomBytes(32), port: 8765 });
  const s = await until(h, (x) => x.state === 'Running');
  assert.strictEqual(s.problem, 'https-off');
  assert.strictEqual(s.ready, true);
  assert.strictEqual(s.secure, false);
  assert.strictEqual(s.url, 'http://100.101.102.103');
  h.stop();
  await until(h, (x) => !x.running);
});

test('HTTPS off and no Tailscale address yet: not ready', async () => {
  const { h, dir } = setup({ MOCK_TAILNET_PROBLEM: 'https-off', MOCK_TAILNET_IP: '' });
  fs.writeFileSync(path.join(dir, 'signed-in'), '');
  h.start({ key: crypto.randomBytes(32), port: 8765 });
  const s = await until(h, (x) => x.state === 'Running');
  assert.strictEqual(s.ready, false);
  h.stop();
  await until(h, (x) => !x.running);
});

test('the address: HTTPS when set up, otherwise only a real Tailscale IP', () => {
  const h = new TailnetHelper({ binDir: '/x', platformKey: 'linux-x64', statePath: '/x/s' });
  const line = (o) => h.onLine(JSON.stringify({ event: 'status', state: 'Running', name: 'aeva.tail1.ts.net', ...o }));
  line({ https: true, ip: '100.64.0.5' });
  assert.deepStrictEqual([h.status.secure, h.status.url], [true, 'https://aeva.tail1.ts.net']);
  line({ https: false, ip: '100.127.255.1', problem: 'magicdns-off' });
  assert.deepStrictEqual([h.status.secure, h.status.url], [false, 'http://100.127.255.1']);
  for (const ip of ['192.168.1.5', '100.128.0.1', '100.63.0.1', '100.64.0.1:80', 'evil.example']) {
    line({ https: false, ip });
    assert.strictEqual(h.status.ready, false, ip);
  }
  h.onLine(JSON.stringify({ event: 'status', state: 'NeedsLogin', ip: '100.64.0.5' }));
  assert.strictEqual(h.status.ready, false);
});

test('only Tailscale sign-in links and ts.net names are passed on', () => {
  const h = new TailnetHelper({ binDir: '/x', platformKey: 'linux-x64', statePath: '/x/s' });
  h.onLine(JSON.stringify({ event: 'status', state: 'NeedsLogin', authURL: 'https://evil.example/a/abc', name: 'x.evil.com' }));
  assert.strictEqual(h.status.signIn, '');
  assert.strictEqual(h.status.name, '');
  assert.throws(() => h.start({ key: Buffer.alloc(5), port: 1 }), /Bad key/);
  assert.throws(() => h.start({ key: Buffer.alloc(32), port: 1, name: 'a b;rm' }), /device name/);
});

test('on macOS the helper runs from a copy outside the drive', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-tn-'));
  const f = path.join(dir, 'aeva-tailnet');
  fs.writeFileSync(f, 'binary-v1');
  const tmp = path.join(dir, 'tmp');
  const c1 = runnableCopy(f, { platform: 'darwin', tmp });
  assert.notStrictEqual(c1, f);
  assert.strictEqual(fs.readFileSync(c1, 'utf8'), 'binary-v1');
  assert.ok(fs.statSync(c1).mode & 0o100);
  fs.writeFileSync(f, 'binary-v2');
  assert.notStrictEqual(runnableCopy(f, { platform: 'darwin', tmp }), c1); // a new version is copied again
  assert.strictEqual(runnableCopy(f, { platform: 'win32', tmp }), f);
});
