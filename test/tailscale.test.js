'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Tailscale, parseStatus, servesPort, findCli, isTailnetName } = require('../app/lib/tailscale');
const { run } = require('../app/lib/hardware');

const CLI = path.join(__dirname, 'fixtures', 'mock-tailscale.js');
fs.chmodSync(CLI, 0o755);

function fake(state) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-ts-'));
  const file = path.join(dir, 'state.json');
  fs.writeFileSync(file, JSON.stringify(state));
  const ts = new Tailscale({ run: (cmd, args, opts) => run(cmd, args, { ...opts, env: { ...process.env, MOCK_TAILSCALE_STATE: file } }), env: { PORTABLE_AI_TAILSCALE: CLI } });
  return { ts, file, calls: () => fs.readFileSync(`${file}.log`, 'utf8').trim().split('\n') };
}

test('finds the Tailscale command where each system installs it', () => {
  const mac = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
  assert.strictEqual(findCli({ platform: 'darwin', exists: (p) => p === mac, env: {} }), mac);
  assert.strictEqual(findCli({ platform: 'win32', exists: (p) => /Program Files\\Tailscale/.test(p), env: {} }), 'C:\\Program Files\\Tailscale\\tailscale.exe');
  assert.strictEqual(findCli({ platform: 'darwin', exists: () => false, env: {} }), null);
});

test('reads the state and whether Aeva is served', () => {
  const st = parseStatus({ BackendState: 'Running', Self: { DNSName: 'Mac-Mini.tail1234.ts.net.', TailscaleIPs: ['100.1.2.3', 'fd7a::1'] }, CertDomains: ['mac-mini.tail1234.ts.net'] });
  assert.deepStrictEqual(st, { state: 'Running', running: true, name: 'mac-mini.tail1234.ts.net', ips: ['100.1.2.3'], https: true });
  assert.strictEqual(parseStatus({ BackendState: 'Running', Self: { DNSName: 'a.b.ts.net.' }, CertDomains: null }).https, false);
  assert.ok(servesPort({ Web: { 'a.b.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:8765' } } } } }, 8765));
  assert.ok(!servesPort({ Web: { 'a.b.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } }, 8765));
  assert.ok(!servesPort('not json', 8765));
});

test('only Tailscale device names count as tailnet names', () => {
  assert.ok(isTailnetName('mac-mini.tail1234.ts.net'));
  assert.ok(!isTailnetName('evil.com'));
  assert.ok(!isTailnetName('ts.net.evil.com'));
  assert.ok(!isTailnetName('a.b.c.ts.net'));
});

test('not installed, then off, then serving, then off again', async () => {
  const none = new Tailscale({ run, env: {}, exists: () => false });
  assert.deepStrictEqual(await none.status(8765), { installed: false });

  const { ts, calls } = fake({ name: 'mac-mini.tail1234.ts.net', https: true, serve: null });
  let s = await ts.status(8765);
  assert.strictEqual(s.running, true);
  assert.strictEqual(s.serving, false);
  await ts.serve(8765);
  s = await ts.status(8765);
  assert.strictEqual(s.serving, true);
  assert.strictEqual(s.url, 'https://mac-mini.tail1234.ts.net');
  await ts.unserve();
  assert.strictEqual((await ts.status(8765)).serving, false);
  assert.deepStrictEqual(calls().filter((c) => !c.startsWith('status') && !c.startsWith('serve status')), ['serve --bg http://127.0.0.1:8765', 'serve --https=443 off']);
  assert.ok(!calls().some((c) => /funnel/i.test(c)), 'never public');
});

test('HTTPS certificates off: a plain explanation, nothing served', async () => {
  const { ts } = fake({ name: 'mac-mini.tail1234.ts.net', https: false, serve: null });
  const s = await ts.status(8765);
  assert.strictEqual(s.https, false);
  await assert.rejects(ts.serve(8765), /HTTPS certificates are off/);
  await assert.rejects(ts.serve('8765; rm -rf /'), /Bad port/);
});
