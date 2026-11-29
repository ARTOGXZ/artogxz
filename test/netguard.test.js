'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { NetGuard, isPrivateHost, rendererAllowed } = require('../app/lib/netguard');

test('private and local addresses are recognised', () => {
  for (const h of ['localhost', '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', 'router', 'printer.local', 'nas.lan', '[::1]']) {
    assert.ok(isPrivateHost(h), h);
  }
  for (const h of ['example.com', '8.8.8.8', '172.32.0.1', 'en.wikipedia.org', '2606:4700::1111']) assert.ok(!isPrivateHost(h), h);
});

test('each purpose only reaches its own hosts', () => {
  const g = new NetGuard();
  assert.ok(g.check('live', 'https://api.open-meteo.com/v1/forecast'));
  assert.ok(g.check('google', 'https://www.googleapis.com/calendar/v3/x'));
  assert.throws(() => g.check('google', 'https://api.open-meteo.com/'), /network guard/);
  assert.throws(() => g.check('live', 'https://evil.example/steal'), /not on the list/);
  assert.throws(() => g.check('nothing', 'https://example.com/'), /not on the list/);
});

test('only https, no user names in addresses', () => {
  const g = new NetGuard();
  assert.throws(() => g.check('live', 'http://api.open-meteo.com/'), /https/);
  assert.throws(() => g.check('live', 'https://user:pw@api.open-meteo.com/'), /user name/);
  assert.throws(() => g.check('live', 'not a url'), /not a valid/);
});

test('web search may open public pages but never the home network', () => {
  const g = new NetGuard();
  assert.ok(g.check('search', 'https://www.bbc.com/news'));
  for (const u of ['https://192.168.1.1/', 'https://10.0.0.2/admin', 'https://localhost/', 'https://router/', 'http://example.com/']) {
    assert.throws(() => g.check('search', u), /network guard/, u);
  }
});

test('mail sockets only to Gmail', () => {
  const g = new NetGuard();
  g.allowSocket('mail', 'imap.gmail.com');
  assert.throws(() => g.allowSocket('mail', 'imap.evil.example'), /network guard/);
  assert.throws(() => g.allowSocket('live', 'imap.gmail.com'), /network guard/);
});

test('windows may only load local files and the local engine', () => {
  assert.ok(rendererAllowed('file:///app/renderer/index.html'));
  assert.ok(rendererAllowed('data:image/png;base64,AAAA'));
  assert.ok(rendererAllowed('http://127.0.0.1:8080/health'));
  assert.ok(!rendererAllowed('https://evil.example/pixel.gif'));
  assert.ok(!rendererAllowed('http://192.168.1.5/'));
});

test('connections are logged by host only, refusals too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-net-'));
  const g = new NetGuard({ logDir: dir });
  g.check('live', 'https://api.open-meteo.com/v1/forecast?latitude=12.9&longitude=77.6');
  g.record('live', 'api.open-meteo.com', true);
  assert.throws(() => g.check('live', 'https://evil.example/?secret=abc'));
  const log = fs.readFileSync(path.join(dir, 'network.log'), 'utf8');
  assert.match(log, /allowed live api\.open-meteo\.com/);
  assert.match(log, /REFUSED live evil\.example/);
  assert.doesNotMatch(log, /latitude|secret/);
  assert.strictEqual(g.recent.length, 2);
});

test('redirects are checked hop by hop', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/hop') { res.writeHead(302, { Location: '/end' }); res.end(); return; }
    if (req.url === '/out') { res.writeHead(302, { Location: 'https://evil.example/x' }); res.end(); return; }
    if (req.url === '/lan') { res.writeHead(301, { Location: 'http://192.168.1.1/' }); res.end(); return; }
    res.end('fine');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const g = new NetGuard({ extra: { live: ['127.0.0.1'] } });
  const f = g.fetcher('live');
  try {
    const res = await f(`${base}/hop`);
    assert.strictEqual(await res.text(), 'fine');
    await assert.rejects(f(`${base}/out`), /evil\.example/);
    await assert.rejects(f(`${base}/lan`), /network guard/);
  } finally {
    server.close();
  }
});
