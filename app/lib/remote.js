'use strict';
// Phone & iPad access: a small web server on the local network that serves a
// mobile chat page and passes questions to the model running on this computer.
//
// Off unless the user turns it on. A phone gets in only by pairing: the user
// scans a QR code (or types its 8-character code) shown in Settings on this
// computer. The phone then keeps a random device key in a cookie; only a hash
// of it is stored on the drive, and each device can be removed.
//
// On the local network the connection is plain HTTP, so it is meant for trusted networks
// such as a home Wi-Fi. From anywhere else, Tailscale Serve (lib/tailscale.js) passes
// HTTPS requests for this computer's tailnet name (https://<name>.ts.net) on to this
// server; that works only for the user's own devices on their tailnet.
// While Tailscale (from the drive, or installed on the computer) serves the page, the server
// listens on 127.0.0.1 only: Tailscale passes requests on to that address, and nothing on the
// local network (Wi-Fi) can reach the server. Otherwise it listens on every interface.
// Requests whose Host is not an IP address, localhost, a .local name or this computer's
// own tailnet name are refused (protects against DNS rebinding), and POSTs from another
// origin are refused.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { readJson, writeJson } = require('./store');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const CODE_TTL = 10 * 60 * 1000;
const CODE_TRIES = 5;
const COOKIE = 'aeva_device';
const MAX_BODY = 24 * 1024 * 1024;
const MAX_DEVICES = 20;
const UNUSED_MS = 90 * 24 * 3600 * 1000; // a phone not used for this long pairs again (it may be lost or sold)

const STATIC = {
  '/': ['remote.html', 'text/html; charset=utf-8'],
  '/pair': ['remote.html', 'text/html; charset=utf-8'],
  '/static/remote.js': ['remote.js', 'text/javascript; charset=utf-8'],
  '/static/remote.css': ['remote.css', 'text/css; charset=utf-8'],
  '/static/speech.js': ['speech.js', 'text/javascript; charset=utf-8'],
  '/static/memtags.js': ['memtags.js', 'text/javascript; charset=utf-8'],
  '/static/filetags.js': ['filetags.js', 'text/javascript; charset=utf-8'],
  '/static/svg.js': ['svg.js', 'text/javascript; charset=utf-8'],
  '/static/searchtags.js': ['searchtags.js', 'text/javascript; charset=utf-8'],
  '/static/mathsymbols.js': ['mathsymbols.js', 'text/javascript; charset=utf-8'],
  // Documents on the phone: PDF and Word text is read on the phone, as on the computer.
  '/static/docs.js': ['docs.js', 'text/javascript; charset=utf-8'],
  '/static/vendor/pdfjs/pdf.min.mjs': ['vendor/pdfjs/pdf.min.mjs', 'text/javascript; charset=utf-8'],
  '/static/vendor/pdfjs/pdf.worker.min.mjs': ['vendor/pdfjs/pdf.worker.min.mjs', 'text/javascript; charset=utf-8'],
  '/static/points.js': ['points.js', 'text/javascript; charset=utf-8'],
  '/static/listen.js': ['listen.js', 'text/javascript; charset=utf-8'],
  '/static/drafttags.js': ['drafttags.js', 'text/javascript; charset=utf-8'],
  '/static/marked.js': ['vendor/marked.umd.js', 'text/javascript; charset=utf-8'],
  '/static/purify.js': ['vendor/purify.min.js', 'text/javascript; charset=utf-8'],
  '/static/icon.png': ['../assets/icon.png', 'image/png'],
  // Home screen icons: iOS takes the full square and rounds it; Android uses the manifest.
  '/static/apple-touch-icon.png': ['../assets/apple-touch-icon.png', 'image/png'],
  '/static/icon-192.png': ['../assets/icon-192.png', 'image/png'],
  '/static/icon-512.png': ['../assets/icon-512.png', 'image/png'],
  '/static/icon-maskable-512.png': ['../assets/icon-maskable-512.png', 'image/png'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function newCode() {
  const bytes = crypto.randomBytes(8);
  return [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}
const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const prettyCode = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;

// The computer's addresses on the local network, best first (Wi-Fi/Ethernet, private ranges).
function lanAddresses(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const a of list || []) {
      if (a.internal || (a.family !== 'IPv4' && a.family !== 4)) continue;
      if (/^169\.254\./.test(a.address)) continue; // no network configured
      const priv = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      const virtual = /^(docker|br-|veth|vmnet|vboxnet|utun|tun|tap|bridge|awdl|llw|zt|tailscale)/i.test(name);
      out.push({ name, address: a.address, score: (priv ? 2 : 0) + (virtual ? -3 : 0) + (/^(en0|wlan|wl|eth0|en1|Wi-?Fi|Ethernet)/i.test(name) ? 1 : 0) });
    }
  }
  return out.sort((a, b) => b.score - a.score).map(({ name, address }) => ({ name, address }));
}

// Only IP literals, localhost and .local names: a web page on another site cannot
// point its own domain at this computer and talk to the server (DNS rebinding).
// tailnetName: this computer's own Tailscale name, when Tailscale Serve is on. ts.net
// names are given out by Tailscale only, so no web page can point one at this computer.
function allowedHost(host, tailnetName = '') {
  const h = String(host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (tailnetName && h === tailnetName) return true;
  if (h === 'localhost' || /\.local$/.test(h)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  return /^[0-9a-f:]+$/.test(h) && h.includes(':');
}

// Behind Tailscale Serve the request arrives from 127.0.0.1, possibly with the local
// address as Host, while the page's origin is https://<tailnet name>: that one is accepted.
function sameOrigin(req, tailnetName = '') {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin GETs and some browsers' POSTs omit it
  if (tailnetName && origin.toLowerCase() === `https://${tailnetName}`) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function deviceName(ua = '') {
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  if (/Macintosh/.test(ua)) return 'Mac (or iPad)'; // iPads ask for desktop sites by default
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'Device';
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('That is too large to send.'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// What a phone may send as a conversation: text, photos, documents (their text, read on the
// phone) and a spoken question as a short WAV clip (when the model hears audio), within limits.
function cleanHistory(history) {
  if (!Array.isArray(history) || !history.length || history.length > 200) throw Object.assign(new Error('Bad conversation.'), { status: 400 });
  let images = 0;
  let documents = 0;
  let clips = 0;
  const out = history.map((m) => {
    if (!m || !['user', 'assistant'].includes(m.role) || !Array.isArray(m.parts)) throw Object.assign(new Error('Bad message.'), { status: 400 });
    const parts = m.parts.slice(0, 12).map((p) => {
      if (p && p.type === 'text') return { type: 'text', text: String(p.text || '').slice(0, 40000) };
      if (p && p.type === 'image' && m.role === 'user' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(String(p.url || '')) && p.url.length < 12 * 1024 * 1024) {
        images++;
        return { type: 'image', url: p.url };
      }
      // A spoken question, for a model that hears audio (16 kHz WAV, at most about 40 s).
      if (p && p.type === 'audio' && m.role === 'user' && typeof p.data === 'string' && p.data.length < 1800000 && /^UklGR[A-Za-z0-9+/=]+$/.test(p.data)) {
        clips++;
        return { type: 'audio', data: p.data };
      }
      // A long document, read in parts by the computer (main.js condenseDocuments).
      if (p && p.type === 'document' && m.role === 'user' && typeof p.text === 'string') {
        documents++;
        return { type: 'document', name: String(p.name || 'document').slice(0, 200), text: p.text.slice(0, 1000000) };
      }
      return null;
    }).filter(Boolean);
    return { role: m.role, parts: parts.length ? parts : [{ type: 'text', text: '' }] };
  });
  if (out[out.length - 1].role !== 'user') throw Object.assign(new Error('The last message must be a question.'), { status: 400 });
  if (images > 8) throw Object.assign(new Error('Too many photos in this chat. Start a new chat.'), { status: 400 });
  if (clips > 3) throw Object.assign(new Error('Too many voice recordings in this chat. Start a new chat.'), { status: 400 });
  if (documents > 4) throw Object.assign(new Error('Too many long documents in this chat. Start a new chat.'), { status: 400 });
  return out;
}

class RemoteServer {
  // handlers: { state(): object, chat({ history, thinking, voice, template, reply, signal }), tts({ text, voice, speed }),
  //   brief(), news(), mailbox(), mailboxAct(uid, what), transcribe(samples), templates(): [{ id, icon, name }], skills(): [{ id, icon, name }],
//   useModel(id | null), decideDraft(id, save), decideMemory(id, keep) }
  constructor({ dataDir, staticDir, handlers, log = () => {}, now = () => Date.now() }) {
    this.file = path.join(dataDir, 'remote-devices.json');
    this.staticDir = staticDir;
    this.handlers = handlers;
    this.log = log;
    this.now = now;
    this.server = null;
    this.port = null;
    this.host = null; // the address it listens on: '0.0.0.0' (Wi-Fi) or '127.0.0.1' (Tailscale only)
    this.error = '';
    this.code = null;
    this.devices = readJson(this.file, []).filter((d) => d && d.hash);
    this.onChange = () => {};
    // Set by main.js when Tailscale Serve sends https://<name> here: { name, url }.
    this.tailnet = null;
  }

  get running() { return Boolean(this.server && this.server.listening); }

  // A fresh pairing code; the old one stops working.
  newCode() {
    this.code = { value: newCode(), expires: this.now() + CODE_TTL, tries: 0 };
    return this.code;
  }

  currentCode() {
    if (!this.code || this.code.expires < this.now() || this.code.tries >= CODE_TRIES) this.newCode();
    return this.code;
  }

  info({ withCode = false } = {}) {
    // Listening on 127.0.0.1 only: no Wi-Fi addresses work.
    const addrs = this.running && this.host !== '127.0.0.1' ? lanAddresses() : [];
    // Tailscale addresses (100.x) are reached through the HTTPS address instead.
    const urls = addrs.filter((a) => !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address)).map((a) => `http://${a.address}:${this.port}`);
    const anywhere = this.running && this.tailnet ? this.tailnet.url : '';
    const out = {
      on: this.running,
      port: this.port,
      error: this.error,
      urls,
      anywhere, // https://<name>.ts.net when Tailscale Serve is on
      local: this.host === '127.0.0.1' ? 'tailscale-only' : 'wifi',
      localName: this.running && this.host !== '127.0.0.1' ? `http://${os.hostname().replace(/\.local$/i, '')}.local:${this.port}` : '',
      devices: this.devices.map(({ id, name, added, lastSeen }) => ({ id, name, added, lastSeen })),
    };
    if (withCode && this.running) {
      const c = this.currentCode();
      out.code = prettyCode(c.value);
      out.codeExpires = c.expires;
      // Pair through the address that works everywhere, when there is one.
      const base = anywhere || urls[0];
      out.pairUrl = base ? `${base}/pair#${c.value}` : '';
    }
    return out;
  }

  save() {
    writeJson(this.file, this.devices);
    this.onChange();
  }

  removeDevice(id) {
    this.devices = id ? this.devices.filter((d) => d.id !== id) : [];
    this.save();
  }

  deviceFor(req) {
    const token = cookies(req)[COOKIE];
    if (!token) return null;
    const hash = sha(token);
    const d = this.devices.find((x) => x.hash === hash) || null;
    if (d && this.now() - (d.lastSeen || d.added || 0) > UNUSED_MS) {
      this.log('[remote] a device not used for 90 days was removed; it can pair again');
      this.removeDevice(d.id);
      return null;
    }
    return d;
  }

  // host: '0.0.0.0' (reachable on the local network) or '127.0.0.1' (only through Tailscale).
  async start(port, host = '0.0.0.0', { keepCode = false } = {}) {
    if (!['0.0.0.0', '127.0.0.1'].includes(host)) throw new Error(`not an address to listen on: ${host}`);
    await this.stop();
    this.error = '';
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((err) => {
        this.log(`[remote] ${err.message}`);
        const status = err.status || (err instanceof SyntaxError ? 400 : 500); // SyntaxError: a body that isn't JSON
        if (!res.headersSent) this.json(res, status, { error: err.status ? err.message : status === 400 ? 'Bad request.' : 'Something went wrong on the computer.' });
        else res.end();
      });
    });
    server.requestTimeout = 0; // answers can take minutes
    server.headersTimeout = 30000;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => { server.off('error', reject); resolve(); });
    }).catch((err) => {
      this.error = err.code === 'EADDRINUSE' ? `Port ${port} is used by another program.` : err.message;
      throw err;
    });
    this.server = server;
    this.port = server.address().port;
    this.host = host;
    if (!keepCode || !this.code) this.newCode();
    this.log(`[remote] listening on ${host === '127.0.0.1' ? '127.0.0.1 (Tailscale only)' : 'the local network'}, port ${this.port}`);
    return this.port;
  }

  // Listens on another address, on the same port (Tailscale keeps sending to it). Paired
  // devices and the current pairing code stay; an answer being sent at that moment is cut off.
  bindTo(host) {
    // One at a time: Tailscale's status can change twice in quick succession.
    this.binding = (this.binding || Promise.resolve()).catch(() => {}).then(async () => {
      if (!this.running || this.host === host) return false;
      await this.start(this.port, host, { keepCode: true });
      return true;
    });
    return this.binding;
  }

  async stop() {
    const s = this.server;
    this.server = null;
    if (!s) return;
    await new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); });
  }

  json(res, status, body, headers = {}) {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(JSON.stringify(body));
  }

  async handle(req, res) {
    const tailnetName = this.tailnet ? this.tailnet.name : '';
    if (!allowedHost(req.headers.host, tailnetName)) { res.writeHead(421, SECURITY_HEADERS); res.end('Open Aeva with the address shown in its settings.'); return; }
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;

    if (req.method === 'GET' && STATIC[p]) {
      const [file, type] = STATIC[p];
      const body = fs.readFileSync(path.join(this.staticDir, file));
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type });
      res.end(body);
      return;
    }
    if (!p.startsWith('/api/')) { res.writeHead(404, SECURITY_HEADERS); res.end('Not found'); return; }
    if (req.method === 'POST' && !sameOrigin(req, tailnetName)) { this.json(res, 403, { error: 'Refused: request from another site.' }); return; }

    if (p === '/api/pair' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req, 4096)) || '{}');
      const c = this.currentCode();
      if (normCode(body.code) !== c.value) {
        c.tries++;
        const left = Math.max(0, CODE_TRIES - c.tries);
        this.json(res, 401, { error: left ? 'That code is not right. Check the code in Aeva\'s settings on your computer.' : 'Too many wrong codes. Open Phone & iPad in Aeva\'s settings for a new code.' });
        this.onChange();
        return;
      }
      const token = crypto.randomBytes(32).toString('base64url');
      const device = { id: crypto.randomBytes(6).toString('hex'), name: deviceName(req.headers['user-agent']), hash: sha(token), added: this.now(), lastSeen: this.now() };
      this.devices = [...this.devices, device].slice(-MAX_DEVICES);
      this.newCode(); // each code pairs one device
      this.save();
      this.log(`[remote] paired ${device.name}`);
      this.json(res, 200, { ok: true, name: device.name }, {
        'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${400 * 24 * 3600}`,
      });
      return;
    }

    const device = this.deviceFor(req);
    if (!device) { this.json(res, 401, { error: 'not paired' }); return; }
    if (this.now() - (device.lastSeen || 0) > 60000) { device.lastSeen = this.now(); this.save(); }

    if (p === '/api/state' && req.method === 'GET') { this.json(res, 200, { ...this.handlers.state(), device: device.name }); return; }

    if (p === '/api/unpair' && req.method === 'POST') {
      this.removeDevice(device.id);
      this.json(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
      return;
    }

    if (p === '/api/tts' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req, 64 * 1024)) || '{}');
      const r = await this.handlers.tts({ text: String(body.text || '').slice(0, 2000), voice: body.voice, speed: body.speed });
      if (r && r.wav) {
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'audio/wav' });
        res.end(Buffer.from(r.wav));
      } else {
        this.json(res, 200, { fallback: true, error: (r && r.error) || '' });
      }
      return;
    }

    // The morning summary (lib/brief.js), for paired devices only.
    if (p === '/api/brief' && req.method === 'GET') {
      const b = this.handlers.brief ? await this.handlers.brief() : null;
      this.json(res, 200, { brief: b || null });
      return;
    }

    // The summary's News and Inbox widgets (main.js decides what may be shown: the inbox only
    // while the vault is unlocked).
    if (p === '/api/news' && req.method === 'GET') {
      this.json(res, 200, this.handlers.news ? await this.handlers.news(url.searchParams.get('force') === '1') : { off: true });
      return;
    }
    if (p === '/api/mailbox' && req.method === 'GET') {
      this.json(res, 200, this.handlers.mailbox ? await this.handlers.mailbox() : { none: true });
      return;
    }
    if (p === '/api/mailbox' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req, 4 * 1024)) || '{}');
      this.json(res, 200, this.handlers.mailboxAct ? await this.handlers.mailboxAct(Number(body.uid), String(body.what || '')) : { error: 'Not available.' });
      return;
    }

    // A spoken question: 16 kHz mono 16-bit PCM, base64, at most 31 s. Written down on this computer.
    if (p === '/api/transcribe' && req.method === 'POST') {
      if (!this.handlers.transcribe) { this.json(res, 404, { error: 'Speech-to-text is not available.' }); return; }
      const body = JSON.parse((await readBody(req, 1.5 * 1024 * 1024)) || '{}');
      const pcm = Buffer.from(String(body.pcm || ''), 'base64');
      const n = Math.floor(pcm.length / 2);
      if (n < 1600 || n > 16000 * 31) { this.json(res, 400, { error: n < 1600 ? 'That was too short.' : 'That was too long (30 s at most).' }); return; }
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) samples[i] = pcm.readInt16LE(i * 2) / 32768;
      const r = await this.handlers.transcribe(samples);
      this.json(res, 200, r && r.error ? { error: r.error } : { text: String((r && r.text) || '') });
      return;
    }

    // Templates the phone can pick (the ones that need a screenshot of the computer are left out).
    // The start screen's tiles (weather, today's events, reminders, the morning summary).
    if (p === '/api/home' && req.method === 'GET') {
      this.json(res, 200, this.handlers.home ? await this.handlers.home() : {});
      return;
    }
    if (p === '/api/reminders' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req, 4096)) || '{}');
      const cmd = body.cancel != null ? 'cancel' : 'add';
      const r = this.handlers.reminders ? this.handlers.reminders(cmd, cmd === 'cancel' ? { id: Number(body.cancel) } : { at: String(body.at || ''), text: String(body.text || '') }) : { error: 'not available' };
      this.json(res, r.error ? 400 : 200, r);
      return;
    }
    if (p === '/api/templates' && req.method === 'GET') {
      this.json(res, 200, {
        templates: this.handlers.templates ? this.handlers.templates() : [],
        skills: this.handlers.skills ? this.handlers.skills() : [],
      });
      return;
    }

    // Switch the model on the computer, as Settings → This device does there. The answer
    // comes at once; the phone follows the loading through /api/state.
    if (p === '/api/model' && req.method === 'POST') {
      if (!this.handlers.useModel) { this.json(res, 404, { error: 'Not available.' }); return; }
      const body = JSON.parse((await readBody(req, 4096)) || '{}');
      const r = this.handlers.useModel(body.id == null || body.id === '' ? null : String(body.id));
      if (r && r.error) { this.json(res, 400, { error: r.error }); return; }
      this.log(`[remote] ${device.name} switched the model to ${body.id || 'the automatic choice'}`);
      this.json(res, 200, { ok: true });
      return;
    }

    // Save (or not) a template or skill Aeva drafted in an answer to this device.
    if (p === '/api/draft' && req.method === 'POST') {
      if (!this.handlers.decideDraft) { this.json(res, 404, { error: 'Not available.' }); return; }
      const body = JSON.parse((await readBody(req, 4096)) || '{}');
      this.json(res, 200, this.handlers.decideDraft(String(body.id || ''), body.save === true));
      return;
    }

    // Keep (or not) what Aeva asked to remember, forget or save in an answer to this device.
    if (p === '/api/memory' && req.method === 'POST') {
      if (!this.handlers.decideMemory) { this.json(res, 404, { error: 'Not available.' }); return; }
      const body = JSON.parse((await readBody(req, 4096)) || '{}');
      this.json(res, 200, await this.handlers.decideMemory(String(body.id || ''), body.keep === true));
      return;
    }

    // Confirm (or not) a file or folder change in the vault Aeva asked for in an answer to this device.
    if (p === '/api/files' && req.method === 'POST') {
      if (!this.handlers.decideFile) { this.json(res, 404, { error: 'Not available.' }); return; }
      const body = JSON.parse((await readBody(req, 4096)) || '{}');
      this.json(res, 200, await this.handlers.decideFile(String(body.id || ''), body.keep === true));
      return;
    }

    // The main chat of the computer, shared with this device: its messages, or (?chats=N) the
    // saved chats before it, from the Nth.
    if (p === '/api/main' && req.method === 'GET') {
      if (!this.handlers.mainChat) { this.json(res, 404, { error: 'Not available.' }); return; }
      const from = new URL(req.url, 'http://x').searchParams.get('chats');
      const r = await this.handlers.mainChat(from == null ? null : Math.max(0, Math.floor(Number(from)) || 0));
      this.json(res, r.error ? 409 : 200, r);
      return;
    }
    if (p === '/api/main/new' && req.method === 'POST') {
      if (!this.handlers.newMainChat) { this.json(res, 404, { error: 'Not available.' }); return; }
      const r = await this.handlers.newMainChat();
      this.json(res, r.error ? 409 : 200, r);
      return;
    }

    // This device's own chat from while the vault was locked, into the main chat (the user pressed Add).
    if (p === '/api/main/add' && req.method === 'POST') {
      if (!this.handlers.addPhoneChat) { this.json(res, 404, { error: 'Not available.' }); return; }
      const body = JSON.parse((await readBody(req, 1024 * 1024)) || '{}');
      const r = await this.handlers.addPhoneChat(body.messages, device.name);
      this.json(res, r.error ? 409 : 200, r);
      return;
    }

    if (p === '/api/chat' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const history = cleanHistory(body.history);
      const controller = new AbortController();
      res.on('close', () => { if (!res.writableFinished) controller.abort(); });
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(': start\n\n');
      const reply = (msg) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(msg)}\n\n`); };
      const ping = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 15000);
      try {
        await this.handlers.chat({
          history,
          thinking: Boolean(body.thinking),
          voice: Boolean(body.voice),
          follow: body.follow === true, // picked up by voice chat after an answer: the model may ignore noise
          template: body.template ? String(body.template).slice(0, 64) : null,
          skill: body.skill ? String(body.skill).slice(0, 64) : null,
          direct: body.direct === true, // search without Tor for this one question (the user chose to)
          cloud: body.cloud === true, // this question to the online AI (Settings → Online AI on the computer)
          main: body.main === true, // the computer's main chat (lib/mainchat.js): only the new question is sent
          mid: /^[\w-]{8,64}$/.test(String(body.mid || '')) ? String(body.mid) : '',
          reply,
          signal: controller.signal,
          device: device.name,
        });
      } finally {
        clearInterval(ping);
        res.end();
      }
      return;
    }

    this.json(res, 404, { error: 'Not found' });
  }
}

module.exports = { STATIC, RemoteServer, lanAddresses, allowedHost, sameOrigin, cleanHistory, deviceName, normCode, prettyCode, COOKIE };
