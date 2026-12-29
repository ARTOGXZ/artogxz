'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RemoteServer, lanAddresses, allowedHost, cleanHistory, deviceName } = require('../app/lib/remote');

const STATIC = path.join(__dirname, '..', 'app', 'renderer');

async function setup(handlers = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-remote-'));
  const chats = [];
  const srv = new RemoteServer({
    dataDir: dir,
    staticDir: STATIC,
    handlers: {
      state: () => ({ phase: 'ready', model: 'Gemma' }),
      chat: async ({ history, reply, signal }) => {
        chats.push(history);
        reply({ type: 'delta', content: 'Hello ' });
        if (handlers.slow) await new Promise((r) => { const t = setTimeout(r, 5000); signal.addEventListener('abort', () => { clearTimeout(t); handlers.aborted = true; r(); }); });
        reply({ type: 'delta', content: 'there.' });
        reply({ type: 'done', tokensPerSecond: 10 });
      },
      tts: async () => ({ wav: Buffer.from('RIFFxxxxWAVE') }),
    },
  });
  const port = await srv.start(0);
  const base = `http://127.0.0.1:${port}`;
  return { srv, dir, chats, base };
}

const post = (base, p, body, headers = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function paired(base, srv) {
  const code = srv.currentCode().value;
  const res = await post(base, '/api/pair', { code: `${code.slice(0, 4)}-${code.slice(4).toLowerCase()}` }, { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' });
  assert.strictEqual(res.status, 200);
  const cookie = res.headers.get('set-cookie');
  assert.match(cookie, /aeva_device=[\w-]{40,}; Path=\/; HttpOnly; SameSite=Strict/);
  return cookie.split(';')[0];
}

test('pairing: a code pairs one device; the cookie unlocks the API; only a hash is stored', async () => {
  const { srv, dir, base } = await setup();
  try {
    assert.strictEqual((await fetch(`${base}/api/state`)).status, 401);
    const code = srv.currentCode().value;
    const cookie = await paired(base, srv);
    assert.notStrictEqual(srv.currentCode().value, code); // used codes are replaced
    const state = await (await fetch(`${base}/api/state`, { headers: { Cookie: cookie } })).json();
    assert.deepStrictEqual(state, { phase: 'ready', model: 'Gemma', device: 'iPhone' });
    const saved = fs.readFileSync(path.join(dir, 'remote-devices.json'), 'utf8');
    assert.doesNotMatch(saved, new RegExp(cookie.split('=')[1]));
    assert.strictEqual(srv.info().devices[0].name, 'iPhone');
    // Removing the device on the computer locks it out.
    srv.removeDevice(srv.info().devices[0].id);
    assert.strictEqual((await fetch(`${base}/api/state`, { headers: { Cookie: cookie } })).status, 401);
  } finally { await srv.stop(); }
});

test('a phone not used for 90 days has to pair again; one in use stays', async () => {
  const { srv, base } = await setup();
  try {
    const cookie = await paired(base, srv);
    const real = srv.now;
    const day = 24 * 3600 * 1000;
    srv.now = () => real() + 80 * day;
    assert.strictEqual((await fetch(`${base}/api/state`, { headers: { Cookie: cookie } })).status, 200);
    srv.now = () => real() + 160 * day; // 80 days after the last use
    assert.strictEqual((await fetch(`${base}/api/state`, { headers: { Cookie: cookie } })).status, 200);
    srv.now = () => real() + 251 * day;
    assert.strictEqual((await fetch(`${base}/api/state`, { headers: { Cookie: cookie } })).status, 401);
    assert.strictEqual(srv.info().devices.length, 0);
  } finally { await srv.stop(); }
});

test('pairing: 5 wrong codes replace the code', async () => {
  const { srv, base } = await setup();
  try {
    const code = srv.currentCode().value;
    for (let i = 0; i < 5; i++) assert.strictEqual((await post(base, '/api/pair', { code: 'WRONG123' })).status, 401);
    const res = await post(base, '/api/pair', { code });
    assert.strictEqual(res.status, 401);
    assert.notStrictEqual(srv.currentCode().value, code);
  } finally { await srv.stop(); }
});

test('refuses other host names and requests from other sites', async () => {
  const { srv, base } = await setup();
  try {
    const cookie = await paired(base, srv);
    const http = require('http');
    const status = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port: srv.port, path: '/api/state', headers: { Host: 'evil.example.com', Cookie: cookie } }, (r) => { r.resume(); resolve(r.statusCode); });
    });
    assert.strictEqual(status, 421);
    const cross = await post(base, '/api/chat', { history: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] }, { Cookie: cookie, Origin: 'http://evil.example.com' });
    assert.strictEqual(cross.status, 403);
    assert.ok(['192.168.1.5:8765', 'localhost', 'mac-mini.local:8765', '[fe80::1]:8765'].every(allowedHost));
    assert.ok(!['example.com', 'attacker.net:8765', ''].some(allowedHost));
  } finally { await srv.stop(); }
});

test('chat streams events; closing the connection stops the answer', async () => {
  const h = { slow: false };
  const { srv, base, chats } = await setup(h);
  try {
    const cookie = await paired(base, srv);
    const res = await post(base, '/api/chat', { history: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }, { type: 'image', url: 'data:image/jpeg;base64,AAAA' }, { type: 'audio', data: 'x' }] }] }, { Cookie: cookie, Origin: base });
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const text = await res.text();
    const events = text.split('\n\n').filter((b) => b.startsWith('data:')).map((b) => JSON.parse(b.slice(5)));
    assert.deepStrictEqual(events.map((e) => e.type), ['delta', 'delta', 'done']);
    assert.deepStrictEqual(chats[0][0].parts.map((p) => p.type), ['text', 'image']); // audio is not accepted from phones

    h.slow = true;
    const controller = new AbortController();
    const r2 = await post(base, '/api/chat', { history: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] }, { Cookie: cookie });
    const reader = r2.body.getReader();
    await reader.read();
    await reader.cancel();
    controller.abort();
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(h.aborted, true);
  } finally { await srv.stop(); }
});

test('voice, unpairing, static files and the page itself', async () => {
  const { srv, base } = await setup();
  try {
    const cookie = await paired(base, srv);
    const wav = await post(base, '/api/tts', { text: 'Hello.' }, { Cookie: cookie });
    assert.strictEqual(wav.headers.get('content-type'), 'audio/wav');
    const page = await fetch(`${base}/pair`);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    assert.match(await page.text(), /<title>Aeva<\/title>/);
    assert.strictEqual((await fetch(`${base}/static/remote.js`)).status, 200);
    assert.strictEqual((await fetch(`${base}/static/../main.js`)).status, 404);
    assert.strictEqual((await fetch(`${base}/main.js`)).status, 404);
    const out = await post(base, '/api/unpair', {}, { Cookie: cookie });
    assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
    assert.strictEqual((await fetch(`${base}/api/state`, { headers: { Cookie: cookie } })).status, 401);
  } finally { await srv.stop(); }
});

test('history checks, device names and network addresses', () => {
  assert.throws(() => cleanHistory([]), /Bad conversation/);
  assert.throws(() => cleanHistory([{ role: 'system', parts: [] }]), /Bad message/);
  assert.throws(() => cleanHistory([{ role: 'assistant', parts: [{ type: 'text', text: 'x' }] }]), /last message/);
  const h = cleanHistory([{ role: 'user', parts: [{ type: 'image', url: 'data:image/svg+xml;base64,AAAA' }, { type: 'text', text: 'hi' }] }]);
  assert.deepStrictEqual(h[0].parts, [{ type: 'text', text: 'hi' }]); // SVG is not accepted
  assert.strictEqual(deviceName('Mozilla/5.0 (iPad; CPU OS 18_0)'), 'iPad');
  assert.strictEqual(deviceName('Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile'), 'Android phone');
  const addrs = lanAddresses({
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    utun3: [{ address: '10.8.0.2', family: 'IPv4', internal: false }],
    en0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }],
    en5: [{ address: '169.254.3.3', family: 'IPv4', internal: false }],
  });
  assert.deepStrictEqual(addrs.map((a) => a.address), ['192.168.1.20', '10.8.0.2']);
});

test('Tailscale: this computer\'s tailnet name is accepted, other ts.net names are not', async () => {
  assert.ok(allowedHost('mac-mini.tail1234.ts.net', 'mac-mini.tail1234.ts.net'));
  assert.ok(!allowedHost('mac-mini.tail1234.ts.net'));
  assert.ok(!allowedHost('other.tail9999.ts.net', 'mac-mini.tail1234.ts.net'));
  const { srv, base } = await setup();
  try {
    const cookie = await paired(base, srv);
    // fetch() ignores a Host header, so use http directly.
    const asHost = (h) => new Promise((resolve, reject) => {
      require('http').get(`${base}/api/state`, { headers: { Cookie: cookie, Host: h } }, (r) => { r.resume(); resolve({ status: r.statusCode }); }).on('error', reject);
    });
    assert.strictEqual((await asHost('mac-mini.tail1234.ts.net')).status, 421);
    srv.tailnet = { name: 'mac-mini.tail1234.ts.net', url: 'https://mac-mini.tail1234.ts.net' };
    assert.strictEqual((await asHost('mac-mini.tail1234.ts.net')).status, 200);
    assert.strictEqual((await asHost('evil.tail9999.ts.net')).status, 421);
    // Through Tailscale Serve the origin is the https address, the host may be local.
    const viaServe = await post(base, '/api/tts', { text: 'hi' }, { Cookie: cookie, Origin: 'https://mac-mini.tail1234.ts.net' });
    assert.strictEqual(viaServe.status, 200);
    const other = await post(base, '/api/tts', { text: 'hi' }, { Cookie: cookie, Origin: 'https://evil.tail9999.ts.net' });
    assert.strictEqual(other.status, 403);
    // The pairing QR uses the address that works everywhere.
    const info = srv.info({ withCode: true });
    assert.strictEqual(info.anywhere, 'https://mac-mini.tail1234.ts.net');
    assert.match(info.pairUrl, /^https:\/\/mac-mini\.tail1234\.ts\.net\/pair#[A-Z2-9]{8}$/);
  } finally { await srv.stop(); }
});

test('morning summary and spoken questions for paired phones only', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-remote-'));
  let heard = null;
  const srv = new RemoteServer({
    dataDir: dir, staticDir: STATIC,
    handlers: {
      state: () => ({ phase: 'ready' }),
      chat: async () => {},
      brief: async () => ({ important: [{ subject: 'Contract' }] }),
      transcribe: async (samples) => { heard = samples; return { text: 'what is on today' }; },
    },
  });
  const base = `http://127.0.0.1:${await srv.start(0)}`;
  try {
    assert.strictEqual((await fetch(`${base}/api/brief`)).status, 401);
    const cookie = await paired(base, srv);
    const b = await (await fetch(`${base}/api/brief`, { headers: { Cookie: cookie } })).json();
    assert.strictEqual(b.brief.important[0].subject, 'Contract');
    const pcm = Buffer.alloc(16000 * 2); // 1 s
    pcm.writeInt16LE(16384, 0);
    const t = await (await post(base, '/api/transcribe', { pcm: pcm.toString('base64') }, { Cookie: cookie })).json();
    assert.strictEqual(t.text, 'what is on today');
    assert.strictEqual(heard.length, 16000);
    assert.strictEqual(heard[0], 0.5);
    const short = await post(base, '/api/transcribe', { pcm: Buffer.alloc(100).toString('base64') }, { Cookie: cookie });
    assert.strictEqual(short.status, 400);
    const long = await post(base, '/api/transcribe', { pcm: Buffer.alloc(16000 * 2 * 32).toString('base64') }, { Cookie: cookie });
    assert.ok([400, 413].includes(long.status));
  } finally { await srv.stop(); }
});

test('phone page: every static file exists; the manifest lists the home screen icons', () => {
  const { STATIC } = require('../app/lib/remote');
  const dir = path.join(__dirname, '..', 'app', 'renderer');
  for (const [route, [file]] of Object.entries(STATIC)) assert.ok(fs.existsSync(path.join(dir, file)), `${route} -> ${file}`);
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.webmanifest'), 'utf8'));
  for (const icon of m.icons) assert.ok(STATIC[icon.src], icon.src);
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  const html = fs.readFileSync(path.join(dir, 'remote.html'), 'utf8');
  for (const href of html.match(/href="(\/[^"]+)"/g).map((h) => h.slice(6, -1))) assert.ok(STATIC[href], href);
});

test('phone: templates, switching the model, and voice/template/thinking passed to the chat', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-remote-'));
  const asked = [];
  const switched = [];
  const srv = new RemoteServer({
    dataDir: dir, staticDir: STATIC,
    handlers: {
      state: () => ({ phase: 'ready' }),
      chat: async (req) => { asked.push(req); req.reply({ type: 'done' }); },
      templates: () => [{ id: 'reply', icon: '💬', name: 'Reply to a message' }],
      useModel: (id) => { if (id === 'nope') return { error: 'That model is not on this drive.' }; switched.push(id); return { ok: true }; },
    },
  });
  const base = `http://127.0.0.1:${await srv.start(0)}`;
  try {
    assert.strictEqual((await fetch(`${base}/api/templates`)).status, 401);
    assert.strictEqual((await post(base, '/api/model', { id: 'gemma' })).status, 401);
    const cookie = await paired(base, srv);
    const t = await (await fetch(`${base}/api/templates`, { headers: { Cookie: cookie } })).json();
    assert.deepStrictEqual(t.templates.map((x) => x.id), ['reply']);

    assert.strictEqual((await post(base, '/api/model', { id: 'gemma-12b' }, { Cookie: cookie })).status, 200);
    assert.strictEqual((await post(base, '/api/model', { id: null }, { Cookie: cookie })).status, 200);
    const bad = await post(base, '/api/model', { id: 'nope' }, { Cookie: cookie });
    assert.strictEqual(bad.status, 400);
    assert.match((await bad.json()).error, /not on this drive/);
    assert.deepStrictEqual(switched, ['gemma-12b', null]);
    // Another site can't switch it.
    assert.strictEqual((await post(base, '/api/model', { id: 'gemma-12b' }, { Cookie: cookie, Origin: 'https://evil.example' })).status, 403);

    const history = [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }];
    await (await post(base, '/api/chat', { history, voice: true, template: 'reply', thinking: true }, { Cookie: cookie })).text();
    await (await post(base, '/api/chat', { history }, { Cookie: cookie })).text();
    assert.deepStrictEqual(asked.map(({ voice, template, thinking }) => ({ voice, template, thinking })), [
      { voice: true, template: 'reply', thinking: true },
      { voice: false, template: null, thinking: false },
    ]);
  } finally { await srv.stop(); }
});

test('phone page: the pause detector is served, and it loads without the computer\'s bridge', () => {
  const { STATIC } = require('../app/lib/remote');
  assert.deepStrictEqual(STATIC['/static/listen.js'][0], 'listen.js');
  const html = fs.readFileSync(path.join(STATIC_DIR(), 'remote.html'), 'utf8');
  assert.ok(html.indexOf('/static/listen.js') < html.indexOf('/static/remote.js'));
  // The math-symbol converter is served and loaded before the page script uses it.
  assert.deepStrictEqual(STATIC['/static/mathsymbols.js'][0], 'mathsymbols.js');
  assert.ok(html.indexOf('/static/mathsymbols.js') > 0 && html.indexOf('/static/mathsymbols.js') < html.indexOf('/static/remote.js'));
  // Loaded as a plain script, as the phone does: no "pai" bridge exists there.
  const vm = require('vm');
  const sandbox = { self: {} };
  vm.runInNewContext(fs.readFileSync(path.join(STATIC_DIR(), 'listen.js'), 'utf8'), sandbox);
  const { Vad, rmsOf } = sandbox.self.PaiListen;
  const vad = new Vad();
  const loud = new Float32Array(960).fill(0.2);
  const soft = new Float32Array(960).fill(0.02);
  const quiet = new Float32Array(960);
  let ev = null;
  // The room first (it learns the noise), then speech: words with short gaps.
  for (let i = 0; i < 15; i++) vad.push(rmsOf(quiet));
  for (let i = 0; i < 40 && ev !== 'start'; i++) ev = vad.push(rmsOf(i % 6 === 5 ? soft : loud));
  assert.strictEqual(ev, 'start');
  for (let i = 0; i < 20; i++) vad.push(rmsOf(i % 6 === 5 ? soft : loud));
  for (let i = 0; i < 100 && ev !== 'end'; i++) ev = vad.push(rmsOf(quiet));
  assert.strictEqual(ev, 'end'); // a pause after speech ends the question
});

function STATIC_DIR() { return path.join(__dirname, '..', 'app', 'renderer'); }

test('phone: a body that is not JSON is a bad request, not a server error', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-remote-'));
  const srv = new RemoteServer({ dataDir: dir, staticDir: STATIC, handlers: { state: () => ({}), chat: async () => {} } });
  const base = `http://127.0.0.1:${await srv.start(0)}`;
  try {
    const res = await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
    assert.strictEqual(res.status, 400);
    assert.strictEqual((await res.json()).error, 'Bad request.');
  } finally { await srv.stop(); }
});

test('phone documents: their text is accepted (long ones to read in parts), within limits; pdf.js is served', () => {
  const { STATIC: S } = require('../app/lib/remote');
  for (const p of ['/static/docs.js', '/static/vendor/pdfjs/pdf.min.mjs', '/static/vendor/pdfjs/pdf.worker.min.mjs']) {
    assert.ok(S[p], p);
    assert.ok(fs.existsSync(path.join(STATIC, S[p][0])), p);
  }
  const html = fs.readFileSync(path.join(STATIC, 'remote.html'), 'utf8');
  assert.match(html, /id="btn-doc"/);
  assert.ok(html.indexOf('/static/docs.js') < html.indexOf('/static/remote.js'));
  const doc = { type: 'document', name: 'Notes.txt', text: 'x'.repeat(50000) };
  const out = cleanHistory([{ role: 'user', parts: [{ type: 'text', text: 'File "Notes.txt", long, read in parts:', file: 'Notes.txt' }, doc] }]);
  assert.deepStrictEqual(out[0].parts[1], { type: 'document', name: 'Notes.txt', text: 'x'.repeat(50000) });
  assert.deepStrictEqual(Object.keys(out[0].parts[0]), ['type', 'text']); // nothing else passes through
  // Only in the user's own messages, and at most 4 in a chat.
  assert.strictEqual(cleanHistory([{ role: 'assistant', parts: [doc] }, { role: 'user', parts: [{ type: 'text', text: 'hi' }] }])[0].parts[0].text, '');
  const five = [0, 1, 2, 3, 4].map(() => ({ role: 'user', parts: [doc] }));
  assert.throws(() => cleanHistory(five), /Too many long documents/);
});

test('start-screen data and reminders (kept on the server for later): paired devices only', async () => {
  const { srv, base } = await setup();
  srv.handlers.home = async () => ({ reminders: [] });
  const got = [];
  srv.handlers.reminders = (cmd, a) => { got.push([cmd, a]); return { ok: true }; };
  try {
    assert.strictEqual((await fetch(`${base}/api/home`)).status, 401);
    assert.strictEqual((await post(base, '/api/reminders', { cancel: 1 }, { Origin: base })).status, 401);
    const cookie = await paired(base, srv);
    assert.deepStrictEqual(await (await fetch(`${base}/api/home`, { headers: { Cookie: cookie } })).json(), { reminders: [] });
    assert.strictEqual((await post(base, '/api/reminders', { at: '2026-12-06 09:30', text: 'Pay rent' }, { Cookie: cookie, Origin: base })).status, 200);
    assert.deepStrictEqual(got, [['add', { at: '2026-12-06 09:30', text: 'Pay rent' }]]);
  } finally { await srv.stop(); }
});

test('phone voice clips: a WAV clip in the user\'s own message is accepted; anything else is dropped; at most 3', () => {
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(40)]).toString('base64');
  const out = cleanHistory([{ role: 'user', parts: [{ type: 'audio', data: wav }] }]);
  assert.deepStrictEqual(out[0].parts, [{ type: 'audio', data: wav }]);
  assert.strictEqual(cleanHistory([{ role: 'user', parts: [{ type: 'audio', data: 'AAAA' }, { type: 'text', text: 'hi' }] }])[0].parts.length, 1);
  assert.strictEqual(cleanHistory([{ role: 'user', parts: [{ type: 'audio', data: `${wav}${'A'.repeat(1800000)}` }] }])[0].parts[0].type, 'text'); // too long: dropped
  const four = [0, 1, 2, 3].map(() => ({ role: 'user', parts: [{ type: 'audio', data: wav }] }));
  assert.throws(() => cleanHistory(four), /Too many voice recordings/);
});

test('Tailscale serving: the server moves to 127.0.0.1 on the same port, so the local network can\'t reach it; paired phones and the code stay', async () => {
  const { srv, base } = await setup();
  const nonLocal = Object.values(os.networkInterfaces()).flat().find((a) => a && !a.internal && (a.family === 'IPv4' || a.family === 4));
  const reach = async (host) => {
    try { return (await fetch(`http://${host}:${srv.port}/api/state`, { signal: AbortSignal.timeout(3000) })).status; } catch { return 'refused'; }
  };
  try {
    assert.strictEqual(srv.host, '0.0.0.0');
    const cookie = await paired(base, srv);
    const code = srv.currentCode().value;
    if (nonLocal) assert.strictEqual(await reach(nonLocal.address), 401, 'reachable on the network address while Wi-Fi access is on');
    const port = srv.port;
    assert.strictEqual(await srv.bindTo('127.0.0.1'), true);
    assert.strictEqual(srv.port, port, 'same port: Tailscale keeps sending to it');
    assert.strictEqual(srv.host, '127.0.0.1');
    assert.strictEqual(srv.currentCode().value, code, 'the pairing code is kept');
    assert.strictEqual(srv.server.address().address, '127.0.0.1');
    if (nonLocal) assert.strictEqual(await reach(nonLocal.address), 'refused', 'not reachable from the network');
    assert.strictEqual((await fetch(`${base}/api/state`, { headers: { Cookie: cookie } })).status, 200, 'Tailscale (on 127.0.0.1) still reaches it');
    const info = srv.info();
    assert.deepStrictEqual(info.urls, [], 'no Wi-Fi addresses are offered');
    assert.strictEqual(info.local, 'tailscale-only');
    assert.strictEqual(await srv.bindTo('127.0.0.1'), false, 'already there');
    await srv.bindTo('0.0.0.0'); // Tailscale stopped: Wi-Fi again
    assert.strictEqual(srv.server.address().address, '0.0.0.0');
    await assert.rejects(srv.start(0, '192.168.1.5'), /not an address/);
  } finally { await srv.stop(); }
});

test('phone: Keep / Don\'t keep for memories goes to the computer, for paired devices only', async () => {
  const { srv, base } = await setup();
  const calls = [];
  srv.handlers.decideMemory = async (id, keep) => { calls.push([id, keep]); return keep ? { ok: true, message: 'Kept in your vault', results: [{ kind: 'remember', ok: true }] } : { ok: false, cancelled: true, message: 'Not kept' }; };
  try {
    assert.strictEqual((await post(base, '/api/memory', { id: 'abc', keep: true })).status, 401, 'not paired');
    assert.deepStrictEqual(calls, []);
    const cookie = await paired(base, srv);
    const r = await (await post(base, '/api/memory', { id: 'abc', keep: true }, { Cookie: cookie })).json();
    assert.deepStrictEqual(r, { ok: true, message: 'Kept in your vault', results: [{ kind: 'remember', ok: true }] });
    await post(base, '/api/memory', { id: 'abc', keep: 'yes' }, { Cookie: cookie }); // only true keeps
    assert.deepStrictEqual(calls, [['abc', true], ['abc', false]]);
    assert.strictEqual((await post(base, '/api/memory', { id: 'abc', keep: true }, { Cookie: cookie, Origin: 'https://evil.example' })).status, 403);
  } finally { await srv.stop(); }
});
