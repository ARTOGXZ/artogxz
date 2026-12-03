'use strict';
// A small WebSocket client (RFC 6455), for Samsung TVs: wss://<tv>:8002 with the TV's own
// self-signed certificate, which a normal client refuses. Only used for addresses on the
// local network (devices/index.js checks that first). Text messages only.

const tls = require('tls');
const net = require('net');
const crypto = require('crypto');
const EventEmitter = require('events');

function frame(text) {
  const payload = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  let head;
  if (payload.length < 126) head = Buffer.from([0x81, 0x80 | payload.length]);
  else if (payload.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 0x80 | 126; head.writeUInt16BE(payload.length, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(payload.length), 2); }
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
  return Buffer.concat([head, mask, masked]);
}

// Reads frames from the server (unmasked). Returns [{ op, text }] and keeps the rest.
function readFrames(state, chunk) {
  state.buf = Buffer.concat([state.buf, chunk]);
  const out = [];
  for (;;) {
    const b = state.buf;
    if (b.length < 2) break;
    const op = b[0] & 0x0f;
    let len = b[1] & 0x7f;
    let off = 2;
    if (len === 126) { if (b.length < 4) break; len = b.readUInt16BE(2); off = 4; }
    else if (len === 127) { if (b.length < 10) break; len = Number(b.readBigUInt64BE(2)); off = 10; }
    if (b[1] & 0x80) off += 4; // servers don't mask, but skip a mask if there is one
    if (b.length < off + len) break;
    out.push({ op, text: b.subarray(off, off + len).toString('utf8') });
    state.buf = b.subarray(off + len);
  }
  return out;
}

class WebSocketClient extends EventEmitter {
  // url: ws:// or wss://. secure wss to a self-signed certificate: insecureTls (local devices only).
  connect(url, { insecureTls = false, timeoutMs = 10000 } = {}) {
    const u = new URL(url);
    const secure = u.protocol === 'wss:';
    const port = Number(u.port) || (secure ? 443 : 80);
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const opts = { host: u.hostname, port, servername: net.isIP(u.hostname) ? undefined : u.hostname, rejectUnauthorized: !insecureTls };
      const sock = secure ? tls.connect(opts) : net.connect(opts);
      this.sock = sock;
      const timer = setTimeout(() => { sock.destroy(); reject(new Error('the device did not answer')); }, timeoutMs);
      let head = Buffer.alloc(0);
      const state = { buf: Buffer.alloc(0) };
      let open = false;
      sock.on(secure ? 'secureConnect' : 'connect', () => {
        sock.write([`GET ${u.pathname}${u.search} HTTP/1.1`, `Host: ${u.host}`, 'Upgrade: websocket', 'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`, 'Sec-WebSocket-Version: 13', '', ''].join('\r\n'));
      });
      sock.on('data', (chunk) => {
        if (!open) {
          head = Buffer.concat([head, chunk]);
          const end = head.indexOf('\r\n\r\n');
          if (end < 0) return;
          const status = head.subarray(0, end).toString().split('\r\n')[0];
          if (!/^HTTP\/1\.1 101/.test(status)) { clearTimeout(timer); sock.destroy(); reject(new Error(`the device refused (${status})`)); return; }
          open = true;
          clearTimeout(timer);
          resolve(this);
          chunk = head.subarray(end + 4);
          if (!chunk.length) return;
        }
        for (const f of readFrames(state, chunk)) {
          if (f.op === 1) this.emit('message', f.text);
          else if (f.op === 8) { sock.end(); }
        }
      });
      sock.on('error', (e) => { clearTimeout(timer); if (!open) reject(e); else this.emit('error', e); });
      sock.on('close', () => this.emit('close'));
    });
  }

  send(text) { this.sock.write(frame(text)); }
  close() { try { this.sock.end(); } catch { /* gone */ } }
}

module.exports = { WebSocketClient, frame, readFrames };
