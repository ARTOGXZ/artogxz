'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const { PassThrough } = require('stream');
const { Tor, torArgs, runnableCopy } = require('../app/lib/tor');
const { readTgz } = require('../scripts/tarball');
const catalog = require('../app/catalog.json');

function torDir(files = { tor: '#!/bin/sh\n', 'libevent-2.1.7.dylib': 'x', '.source': 'stamp' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-tor-dir-'));
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), c);
  return dir;
}
function fakeSpawn(calls) {
  return (bin, args, opts) => {
    const p = new EventEmitter();
    p.stdout = new PassThrough();
    p.stderr = new PassThrough();
    p.kill = () => { setImmediate(() => p.emit('exit', 0)); };
    calls.push({ bin, args, opts, p });
    return p;
  };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('tor: not on the drive is reported, nothing is started', () => {
  const calls = [];
  const t = new Tor({ dir: path.join(os.tmpdir(), 'no-such-tor'), spawnFn: fakeSpawn(calls) });
  t.start();
  assert.strictEqual(t.status.state, 'missing');
  assert.match(t.status.error, /not on this drive/);
  assert.strictEqual(calls.length, 0);
});

test('tor: a client only on 127.0.0.1, ready at 100% with its port; stop removes its folder', async () => {
  const calls = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-tor-tmp-'));
  const t = new Tor({ dir: torDir(), spawnFn: fakeSpawn(calls), platform: 'linux', tmp });
  const states = [];
  t.on('status', (s) => states.push(s.state));
  t.start();
  const { bin, args, opts, p } = calls[0];
  assert.ok(bin.startsWith(tmp), 'runs from a copy outside the drive');
  assert.deepStrictEqual(args.slice(args.indexOf('--SocksPort'), args.indexOf('--SocksPort') + 2), ['--SocksPort', '127.0.0.1:auto']);
  assert.ok(args.includes('--ClientOnly'));
  assert.ok(args.includes('--__OwningControllerProcess'));
  assert.strictEqual(opts.env.LD_LIBRARY_PATH, path.dirname(bin));
  const dataDir = args[args.indexOf('--DataDirectory') + 1];
  assert.ok(fs.existsSync(dataDir) && dataDir.startsWith(tmp));
  assert.ok(!fs.existsSync(path.join(path.dirname(bin), '.source')), 'dot files are not copied');
  p.stdout.write('[notice] Socks listener listening on port 40123.\n[notice] Bootstrapped 45% (loading)\n');
  await wait(5);
  assert.strictEqual(t.status.state, 'starting');
  assert.strictEqual(t.status.progress, 45);
  assert.ok(!t.ready);
  p.stdout.write('[notice] Bootstrapped 100% (done): Done\n');
  await wait(5);
  assert.ok(t.ready);
  assert.strictEqual(t.status.port, 40123);
  t.stop();
  await wait(10);
  assert.strictEqual(t.status.state, 'off');
  assert.ok(!fs.existsSync(dataDir), 'its working folder is removed');
  assert.deepStrictEqual([...new Set(states)], ['starting', 'ready', 'off']);
});

test('tor: an unexpected stop is an error and it starts again; a slow start times out', async () => {
  const calls = [];
  const t = new Tor({ dir: torDir({ 'tor.exe': 'MZ' }), spawnFn: fakeSpawn(calls), platform: 'win32', readyTimeoutMs: 30 });
  t.start();
  assert.strictEqual(calls[0].bin, path.join(t.dir, 'tor.exe')); // Windows: from the drive
  calls[0].p.stdout.write('Mar 1 [err] Could not bind to 127.0.0.1\n');
  calls[0].p.emit('exit', 1);
  assert.strictEqual(t.status.state, 'error');
  assert.match(t.status.error, /Could not bind/);
  await wait(2100);
  assert.strictEqual(calls.length, 2, 'started again');
  // Never reaches 100%: times out, is stopped, and says why.
  await wait(60);
  assert.match(t.status.error, /could not connect/);
  t.stop();
});

test('tor: killed by macOS is reported as such, and the copy was signed first', async () => {
  const calls = [];
  const signed = [];
  const lines = [];
  const t = new Tor({ dir: torDir(), spawnFn: fakeSpawn(calls), platform: 'darwin', tmp: fs.mkdtempSync(path.join(os.tmpdir(), 'x-')), sign: (f) => signed.push(f), log: (m) => lines.push(m) });
  t.start();
  assert.strictEqual(signed.length, 1);
  t.restarts = 99; // no automatic retry in this test
  calls[0].p.emit('exit', null, 'SIGKILL');
  assert.strictEqual(t.status.state, 'error');
  assert.match(t.status.error, /macOS stopped it \(SIGKILL\)/);
  assert.ok(lines.includes('[tor] stopped (signal SIGKILL)'));
  t.stop();
});

test('tor: the args, a runnable copy, and the pinned downloads', () => {
  const a = torArgs({ dataDir: '/tmp/d', torrc: '/tmp/d/torrc', pid: 42 });
  assert.deepStrictEqual(a.slice(0, 4), ['--defaults-torrc', '/tmp/d/torrc', '-f', '/tmp/d/torrc']);
  assert.strictEqual(a[a.indexOf('--__OwningControllerProcess') + 1], '42');
  const dir = torDir();
  // macOS: the copies are signed again (libraries first), once; the folder name says so.
  const signed = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'x-'));
  fs.writeFileSync(path.join(dir, 'libevent-2.1.7.dylib'), 'lib');
  const copy = runnableCopy(dir, { platform: 'darwin', tmp, sign: (files) => signed.push(files.map((f) => path.basename(f))) });
  assert.strictEqual(fs.statSync(path.join(copy, 'tor')).mode & 0o111, 0o111);
  assert.match(path.basename(copy), /-signed$/);
  assert.deepStrictEqual(signed, [['libevent-2.1.7.dylib', 'tor']]);
  runnableCopy(dir, { platform: 'darwin', tmp, sign: (files) => signed.push(files) });
  assert.strictEqual(signed.length, 1); // already prepared
  // Signing refused: no half-prepared copy is used next time.
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'x-'));
  assert.throws(() => runnableCopy(dir, { platform: 'darwin', tmp: tmp2, sign: () => { throw new Error('macOS could not sign the Tor program (x)'); } }), /could not sign/);
  assert.strictEqual(fs.existsSync(path.join(tmp2, path.basename(copy), '.complete')), false);
  // Linux: copied, not signed.
  const linux = runnableCopy(dir, { platform: 'linux', tmp, sign: () => { throw new Error('should not sign'); } });
  assert.doesNotMatch(path.basename(linux), /-signed$/);
  assert.strictEqual(runnableCopy(dir, { platform: 'win32' }), dir);
  // Every platform the setup builds has a pinned Tor download.
  for (const key of ['win-x64', 'mac-arm64', 'mac-x64', 'linux-x64']) {
    const f = catalog.tor.files[key];
    assert.match(f.sha256, /^[0-9a-f]{64}$/, key);
    assert.match(f.file, new RegExp(`-${catalog.tor.version}\\.tar\\.gz$`), key);
  }
  assert.ok(catalog.tor.urls.every((u) => u.startsWith('https://') && u.endsWith(`/${catalog.tor.version}/`)));
  assert.strictEqual(typeof readTgz, 'function');
});
