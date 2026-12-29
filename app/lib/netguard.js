'use strict';
// Network guard: the only place outbound internet connections are allowed from.
//
// Every connection has a purpose, and each purpose has a fixed list of hosts:
//   live     weather and approximate location (only when "Use the internet" is on)
//   search   web search: DuckDuckGo and Wikipedia, then the result pages it opens
//            (any public https site, never an address inside the home network, so a
//            search result can't be used to reach the router or other home devices)
//   google   Google Calendar (sign-in tokens and the Calendar API)
//   mail     Gmail over IMAP (a TLS socket, checked with allowSocket)
//   news     headlines for the morning summary (Google News' public RSS feeds)
// Anything else is refused and logged. The windows themselves may not reach the
// internet at all (see blockRenderers): only this process talks to the network, so
// a mail or web page that slipped something into a window still can't send data out.
//
// Each allowed connection is written to logs/network.log with the time, purpose and
// host (never the path, query or content), so anyone can check where Aeva connected.

const fs = require('fs');
const path = require('path');

const HOSTS = {
  live: ['get.geojs.io', 'ipapi.co', 'api.open-meteo.com', 'geocoding-api.open-meteo.com'],
  search: ['html.duckduckgo.com', 'en.wikipedia.org'],
  google: ['oauth2.googleapis.com', 'www.googleapis.com'],
  mail: ['imap.gmail.com', 'smtp.gmail.com'],
  news: ['news.google.com'], // headlines for the morning summary (lib/news.js)
  research: ['export.arxiv.org'], // new papers for digest automations (lib/arxiv.js)
  library: ['lb.download.kiwix.org', 'mirror.download.kiwix.org'], // the offline Wikipedia (lib/encyclopedia.js), only when the user downloads it
  // Online AI (lib/cloud.js): Anthropic's API, and the OpenAI-compatible services offered by name;
  // the address of another service is added when the user sets it up (main.js).
  cloud: ['api.anthropic.com', 'generativelanguage.googleapis.com', 'api.openai.com', 'openrouter.ai'],
};

// Literal addresses that point inside this computer or the home network.
function isPrivateHost(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan')) return true;
  if (!h.includes('.') && !h.includes(':')) return true; // single-label names resolve on the local network
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (h.includes(':')) return /^64:ff9b:/.test(h) || h === '::' || h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:');
  return false;
}

class NetGuard {
  // extra: { purpose: [hosts] } added for tests (local stand-ins); logDir: where network.log goes.
  constructor({ logDir = null, extra = {}, now = () => new Date() } = {}) {
    this.hosts = {};
    for (const [k, v] of Object.entries(HOSTS)) this.hosts[k] = new Set(v);
    for (const [k, v] of Object.entries(extra)) for (const h of v || []) (this.hosts[k] = this.hosts[k] || new Set()).add(String(h).toLowerCase());
    this.logFile = logDir ? path.join(logDir, 'network.log') : null;
    this.now = now;
    this.recent = []; // the last connections and refusals, for Settings
    // Incognito mode (main.js): the sites visited in the browser and the searches' hosts are
    // not written down. Refusals still are: they are about safety, not about the user.
    this.quiet = () => false;
  }

  // Throws if this purpose may not connect there. Returns the URL object.
  check(purpose, url) {
    let u;
    try { u = new URL(String(url)); } catch { throw this.refuse(purpose, String(url).slice(0, 80), 'not a valid address'); }
    const host = u.hostname.toLowerCase();
    const listed = this.hosts[purpose] && this.hosts[purpose].has(host);
    const testHost = listed && isPrivateHost(host); // only stand-ins added for tests are local
    if (u.protocol !== 'https:' && !(testHost && u.protocol === 'http:')) throw this.refuse(purpose, host, 'only encrypted (https) connections are allowed');
    if (u.username || u.password) throw this.refuse(purpose, host, 'addresses with a user name are not allowed');
    if (listed) return u;
    // Web search opens the result pages: any public site, never one inside the home network.
    if (purpose === 'search' && !isPrivateHost(host)) return u;
    throw this.refuse(purpose, host, 'not on the list of allowed hosts');
  }

  // For non-HTTP connections (IMAP over TLS).
  allowSocket(purpose, host) {
    const h = String(host || '').toLowerCase();
    if (!(this.hosts[purpose] && this.hosts[purpose].has(h))) throw this.refuse(purpose, h, 'not on the list of allowed hosts');
    this.record(purpose, h, true);
  }

  refuse(purpose, host, why) {
    this.record(purpose, host, false, why);
    const err = new Error(`Blocked by Aeva's network guard: ${host} (${why}).`);
    err.blocked = true;
    return err;
  }

  record(purpose, host, ok, why = '') {
    if (ok && (purpose === 'browser' || purpose === 'search') && this.quiet()) return;
    const entry = { at: this.now().toISOString(), purpose, host, ok, why };
    this.recent.push(entry);
    if (this.recent.length > 200) this.recent.shift();
    if (!ok) console.error(`[netguard] refused ${purpose} -> ${host}: ${why}`);
    if (!this.logFile) return;
    try {
      fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
      fs.appendFileSync(this.logFile, `${entry.at} ${ok ? 'allowed' : 'REFUSED'} ${purpose} ${host}${why ? ` (${why})` : ''}\n`);
    } catch { /* logging must never stop the app */ }
  }

  // A fetch that only reaches the hosts allowed for this purpose. transport does one
  // request without following redirects; they are followed here, so each new address
  // is checked too. A redirect never carries a request body on.
  // resolve(host) -> [addresses]: for a host that isn't on a list (a search result), where its name
  // leads is looked at too, so a public name can't be used to reach the router or another device.
  // A name that can't be looked up is left to the request itself, which fails the same way.
  fetcher(purpose, transport = nodeTransport, { resolve = null } = {}) {
    const inside = async (host) => {
      if (!resolve || (this.hosts[purpose] && this.hosts[purpose].has(host))) return;
      let found = [];
      try { found = await resolve(host) || []; } catch { return; }
      if (found.some((a) => isPrivateHost(a))) throw this.refuse(purpose, host, 'its name leads inside the home network');
    };
    return async (url, opts = {}) => {
      let target = this.check(purpose, url);
      let o = { ...opts };
      for (let hop = 0; hop < 6; hop++) {
        await inside(target.hostname.toLowerCase());
        this.record(purpose, target.hostname, true);
        const res = await transport(target.toString(), o);
        const loc = res.status >= 300 && res.status < 400 && res.headers.get('location');
        if (!loc) return res;
        target = this.check(purpose, new URL(loc, target));
        if (res.status !== 307 && res.status !== 308) o = { ...o, method: 'GET', body: undefined };
      }
      throw new Error('Too many redirects.');
    };
  }
}

// One request, redirects not followed. Node's fetch (tests, and where Electron isn't there).
function nodeTransport(url, opts) {
  return fetch(url, { ...opts, redirect: 'manual' });
}

// One request through Electron's network stack, which follows the computer's proxy
// settings. Cookies are not used. The whole body is read (up to maxBytes).
// session: another Electron session (the Tor one in main.js) instead of the default.
function electronTransport(net, { maxBytes = 8 * 1024 * 1024, session = null } = {}) {
  return (url, opts = {}) => new Promise((resolve, reject) => {
    const req = net.request({ url, method: opts.method || 'GET', redirect: 'manual', useSessionCookies: false, credentials: 'omit', ...(session ? { session } : {}) });
    for (const [k, v] of Object.entries(opts.headers || {})) req.setHeader(k, v);
    const signal = opts.signal;
    const onAbort = () => { req.abort(); reject(new Error('Aborted.')); };
    if (signal) {
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const done = () => { if (signal) signal.removeEventListener('abort', onAbort); };
    req.on('redirect', (status, _method, redirectUrl) => {
      done();
      req.abort();
      resolve(makeResponse(url, status, { location: redirectUrl }, Buffer.alloc(0)));
    });
    req.on('response', (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) { done(); req.abort(); reject(new Error('The response was too large.')); return; }
        chunks.push(c);
      });
      res.on('end', () => {
        done();
        const headers = {};
        for (const [k, v] of Object.entries(res.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
        resolve(makeResponse(url, res.statusCode, headers, Buffer.concat(chunks)));
      });
      res.on('error', (e) => { done(); reject(e); });
    });
    req.on('error', (e) => { done(); reject(e); });
    if (opts.body != null) req.write(typeof opts.body === 'string' ? opts.body : Buffer.from(opts.body));
    req.end();
  });
}

// Like electronTransport, but the answer is a standard Response whose body streams as it arrives
// (for online AI answers, read word by word, and for SDKs that expect fetch's Response).
// Headers may be a plain object or a Headers instance.
function streamingTransport(net, { maxBytes = 64 * 1024 * 1024, session = null } = {}) {
  return (url, opts = {}) => new Promise((resolve, reject) => {
    const req = net.request({ url, method: opts.method || 'GET', redirect: 'manual', useSessionCookies: false, credentials: 'omit', ...(session ? { session } : {}) });
    const hdrs = opts.headers instanceof Headers ? [...opts.headers.entries()] : Array.isArray(opts.headers) ? opts.headers : Object.entries(opts.headers || {});
    for (const [k, v] of hdrs) if (v != null) req.setHeader(k, String(v));
    const signal = opts.signal;
    let controller = null;
    let settled = false;
    const fail = (e) => {
      if (!settled) { settled = true; reject(e); return; }
      if (controller) { try { controller.error(e); } catch { /* already closed */ } controller = null; }
    };
    const onAbort = () => { req.abort(); const e = new Error('Aborted.'); e.name = 'AbortError'; fail(e); };
    if (signal) {
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const done = () => { if (signal) signal.removeEventListener('abort', onAbort); };
    req.on('redirect', (status, _method, redirectUrl) => {
      done();
      req.abort();
      settled = true;
      resolve(new Response(null, { status, headers: { location: redirectUrl } }));
    });
    req.on('response', (res) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(res.headers)) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
      let size = 0;
      const body = new ReadableStream({
        start(c) { controller = c; },
        cancel() { done(); req.abort(); controller = null; },
      });
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) { done(); req.abort(); fail(new Error('The response was too large.')); return; }
        if (controller) controller.enqueue(new Uint8Array(c));
      });
      res.on('end', () => { done(); if (controller) { try { controller.close(); } catch { /* closed */ } controller = null; } });
      res.on('error', (e) => { done(); fail(e); });
      settled = true;
      const nullBody = [204, 205, 304].includes(res.statusCode);
      resolve(new Response(nullBody ? null : body, { status: res.statusCode, headers }));
    });
    req.on('error', (e) => { done(); fail(e); });
    if (opts.body != null) req.write(typeof opts.body === 'string' ? opts.body : Buffer.from(opts.body instanceof ArrayBuffer ? new Uint8Array(opts.body) : opts.body));
    req.end();
  });
}

function makeResponse(url, status, headers, buf) {
  return {
    url,
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => (headers[String(k).toLowerCase()] == null ? null : String(headers[String(k).toLowerCase()])) },
    body: null,
    text: async () => buf.toString('utf8'),
    json: async () => JSON.parse(buf.toString('utf8')),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
  };
}

// Windows (renderers) may load the app's own files and talk to the local engine, nothing else.
function rendererAllowed(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (['file:', 'data:', 'blob:', 'devtools:', 'chrome-extension:'].includes(u.protocol)) return true;
  return (u.protocol === 'http:' || u.protocol === 'ws:') && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
}

// Requests made by a window carry its webContentsId; requests this process makes don't.
function blockRenderers(session, guard) {
  session.webRequest.onBeforeRequest((details, cb) => {
    if (details.webContentsId == null || rendererAllowed(details.url)) { cb({}); return; }
    let host = '';
    try { host = new URL(details.url).hostname; } catch { /* keep empty */ }
    guard.record('window', host || details.url.slice(0, 40), false, 'windows may not reach the internet');
    cb({ cancel: true });
  });
}

module.exports = { NetGuard, HOSTS, isPrivateHost, rendererAllowed, blockRenderers, nodeTransport, electronTransport, streamingTransport, makeResponse };
