'use strict';
// A minimal ADB client over the network (Android TVs and Android-based projectors with
// "Network debugging" / "ADB over network" on, port 5555), enough to send remote-control
// keys and open apps with shell commands. Written from the ADB protocol as implemented by
// AOSP and adb_shell (Python):
//   - messages: a 24-byte header (command, arg0, arg1, data length, byte sum, command ^ 0xffffffff),
//     little-endian, then the data
//   - CNXN(version 0x01000000, maxdata, "host::\0"); the device answers AUTH TOKEN (20 bytes)
//   - we answer AUTH SIGNATURE: the token signed with RSA PKCS#1 v1.5 as an already-hashed
//     SHA-1 (DigestInfo + token); if the device doesn't know the key, AUTH RSAPUBLICKEY with
//     the key in Android's own format, and the device asks the user "Allow debugging?"
//   - OPEN(localId, 0, "shell:<command>\0"), then OKAY / WRTE / CLSE
// Only "shell:" commands Aeva builds itself are sent (devices/drivers.js); nothing the
// model writes reaches the shell as is.

const net = require('net');
const crypto = require('crypto');

const VERSION = 0x01000000;
const MAX_DATA = 256 * 1024;
const CMD = Object.fromEntries(['CNXN', 'AUTH', 'OPEN', 'OKAY', 'WRTE', 'CLSE'].map((c) => [c, Buffer.from(c).readUInt32LE(0)]));
const NAME = Object.fromEntries(Object.entries(CMD).map(([k, v]) => [v, k]));
const AUTH_TOKEN = 1;
const AUTH_SIGNATURE = 2;
const AUTH_RSAPUBLICKEY = 3;
const SHA1_DIGEST_INFO = Buffer.from('3021300906052b0e03021a05000414', 'hex');

function packet(cmd, arg0, arg1, data = Buffer.alloc(0)) {
  const h = Buffer.alloc(24);
  let sum = 0;
  for (const b of data) sum = (sum + b) >>> 0;
  h.writeUInt32LE(CMD[cmd], 0);
  h.writeUInt32LE(arg0 >>> 0, 4);
  h.writeUInt32LE(arg1 >>> 0, 8);
  h.writeUInt32LE(data.length, 12);
  h.writeUInt32LE(sum, 16);
  h.writeUInt32LE((CMD[cmd] ^ 0xffffffff) >>> 0, 20);
  return Buffer.concat([h, data]);
}

// Reads whole messages from a byte stream.
class Reader {
  constructor() { this.buf = Buffer.alloc(0); }
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out = [];
    while (this.buf.length >= 24) {
      const len = this.buf.readUInt32LE(12);
      if (this.buf.length < 24 + len) break;
      const cmd = NAME[this.buf.readUInt32LE(0)] || 'UNKNOWN';
      out.push({ cmd, arg0: this.buf.readUInt32LE(4), arg1: this.buf.readUInt32LE(8), data: this.buf.subarray(24, 24 + len) });
      this.buf = this.buf.subarray(24 + len);
    }
    return out;
  }
}

// A new 2048-bit key for this computer, as PEM (stored encrypted by devices/index.js).
function newKey() {
  return crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicExponent: 65537 }).privateKey.export({ type: 'pkcs1', format: 'pem' });
}

const bigFromBuf = (b) => BigInt(`0x${b.toString('hex') || '0'}`);
function modInverse(a, m) {
  let [r0, r1] = [a % m, m];
  let [s0, s1] = [1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  return ((s0 % m) + m) % m;
}
function toLittle(n, len) {
  const out = Buffer.alloc(len);
  for (let i = 0; i < len; i++) { out[i] = Number(n & 0xffn); n >>= 8n; }
  return out;
}

// The public key in Android's RSAPublicKey format, base64, plus " name".
function androidPublicKey(pem, name = 'aeva@computer') {
  const jwk = crypto.createPublicKey(pem).export({ format: 'jwk' });
  const n = bigFromBuf(Buffer.from(jwk.n, 'base64url'));
  const e = Number(bigFromBuf(Buffer.from(jwk.e, 'base64url')));
  const size = 256; // 2048 bits
  const r32 = 1n << 32n;
  const n0inv = r32 - modInverse(n % r32, r32);
  const rr = (1n << BigInt(size * 8 * 2)) % n;
  const b = Buffer.alloc(4 + 4 + size + size + 4);
  b.writeUInt32LE(size / 4, 0);
  b.writeUInt32LE(Number(n0inv), 4);
  toLittle(n, size).copy(b, 8);
  toLittle(rr, size).copy(b, 8 + size);
  b.writeUInt32LE(e, 8 + 2 * size);
  return `${b.toString('base64')} ${name}`;
}

function signToken(pem, token) {
  return crypto.privateEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.concat([SHA1_DIGEST_INFO, token]));
}

// One ADB connection: authenticates (asking the device to allow this computer's key when it
// doesn't know it yet), then opens streams for "shell:" commands and "sync:" file sending.
// keyPem: this computer's ADB key. onNeedsApproval(): the device shows "Allow debugging?".
class Session {
  constructor(sock) {
    this.sock = sock;
    this.reader = new Reader();
    this.inbox = [];
    this.waiters = [];
    this.error = null;
    this.nextId = 1;
    this.maxData = 4096;
    sock.on('data', (chunk) => { for (const m of this.reader.push(chunk)) this.deliver(m); });
    sock.on('error', (e) => this.fail(new Error(e.code === 'ECONNREFUSED' ? 'refused: turn on network debugging (ADB) in the device\'s developer options' : e.code === 'EHOSTUNREACH' || e.code === 'ETIMEDOUT' ? 'the device can\'t be reached' : e.message)));
    sock.on('close', () => this.fail(new Error(this.closeReason || 'the device closed the connection')));
  }

  deliver(m) {
    const i = this.waiters.findIndex((w) => w.match(m));
    if (i >= 0) { const [w] = this.waiters.splice(i, 1); clearTimeout(w.timer); w.resolve(m); } else this.inbox.push(m);
  }

  fail(err) {
    if (this.error) return;
    this.error = err;
    for (const w of this.waiters.splice(0)) { clearTimeout(w.timer); w.reject(err); }
  }

  // The next message that matches, waiting up to timeoutMs.
  next(match, timeoutMs = 15000, why = 'the device did not answer') {
    const i = this.inbox.findIndex(match);
    if (i >= 0) return Promise.resolve(this.inbox.splice(i, 1)[0]);
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => {
      const w = { match, resolve, reject };
      w.timer = setTimeout(() => { this.waiters.splice(this.waiters.indexOf(w), 1); reject(new Error(why)); }, timeoutMs);
      this.waiters.push(w);
    });
  }

  send(cmd, arg0, arg1, data) { this.sock.write(packet(cmd, arg0, arg1, data)); }

  async open(service, timeoutMs = 15000) {
    const localId = this.nextId++;
    this.send('OPEN', localId, 0, Buffer.from(`${service}\0`));
    const m = await this.next((x) => (x.cmd === 'OKAY' || x.cmd === 'CLSE') && x.arg1 === localId, timeoutMs);
    if (m.cmd === 'CLSE') throw new Error('the device refused the request');
    const remoteId = m.arg0;
    const session = this;
    return {
      // Sends data and waits for the device to take it.
      async write(data) {
        session.send('WRTE', localId, remoteId, data);
        await session.next((x) => x.cmd === 'OKAY' && x.arg1 === localId, timeoutMs, 'the device stopped taking data');
      },
      // The next piece of output, or null when the device closed the stream.
      async read(readTimeoutMs = timeoutMs) {
        const x = await session.next((y) => (y.cmd === 'WRTE' || y.cmd === 'CLSE') && y.arg1 === localId, readTimeoutMs, 'the command did not finish');
        if (x.cmd === 'CLSE') return null;
        session.send('OKAY', localId, remoteId);
        return x.data;
      },
      close() { session.send('CLSE', localId, remoteId); },
    };
  }

  close() { this.closeReason = 'closed'; this.sock.destroy(); }
}

async function connect({ host, port = 5555, keyPem, name, onNeedsApproval = () => {}, timeoutMs = 15000, approvalMs = 45000 }) {
  const sock = net.connect({ host, port });
  const s = new Session(sock);
  await new Promise((resolve, reject) => { sock.once('connect', resolve); sock.once('error', reject); }).catch((e) => { s.fail(e); throw s.error; });
  s.send('CNXN', VERSION, MAX_DATA, Buffer.from('host::\0'));
  let signed = false;
  try {
    for (;;) {
      const m = await s.next((x) => x.cmd === 'AUTH' || x.cmd === 'CNXN', signed === 'key' ? approvalMs : timeoutMs,
        signed === 'key' ? 'not allowed on the device in time (choose Allow on the TV or projector)' : 'the device did not answer');
      if (m.cmd === 'CNXN') { s.maxData = m.arg1 || 4096; return s; }
      if (m.arg0 !== AUTH_TOKEN) continue;
      // First token: sign it. A second one means the device doesn't know the key: send it, and
      // the device asks the user to allow it.
      if (!signed) {
        signed = true;
        s.send('AUTH', AUTH_SIGNATURE, 0, signToken(keyPem, m.data));
      } else if (signed === true) {
        signed = 'key';
        s.closeReason = 'not allowed on the device (choose Allow, and "Always allow from this computer")';
        s.send('AUTH', AUTH_RSAPUBLICKEY, 0, Buffer.from(`${androidPublicKey(keyPem, name)}\0`));
        onNeedsApproval();
      }
    }
  } catch (err) {
    s.close();
    throw err;
  } finally {
    if (s.closeReason && !s.error) s.closeReason = null;
  }
}

// Runs one shell command and returns its output (at most 256 KB).
async function shell({ command, timeoutMs = 15000, ...opts }) {
  const s = await connect({ ...opts, timeoutMs });
  try {
    const st = await s.open(`shell:${command}`, timeoutMs);
    let out = Buffer.alloc(0);
    for (;;) {
      const d = await st.read(timeoutMs);
      if (d === null) break;
      if (out.length < 256 * 1024) out = Buffer.concat([out, d]);
    }
    return out.toString('utf8');
  } finally {
    s.close();
  }
}

// Sends a file to the device (ADB "sync:": SEND "path,mode", DATA chunks, DONE mtime; the
// device answers OKAY or FAIL + reason). data: a Buffer. onProgress(sent, total).
async function push({ data, remotePath, mode = 0o100644, onProgress = () => {}, timeoutMs = 60000, ...opts }) {
  const s = await connect({ ...opts, timeoutMs: Math.min(timeoutMs, 15000) });
  try {
    const st = await s.open('sync:', 15000);
    const header = (id, size) => { const b = Buffer.alloc(8); b.write(id, 0, 'ascii'); b.writeUInt32LE(size >>> 0, 4); return b; };
    const info = Buffer.from(`${remotePath},${mode}`);
    await st.write(Buffer.concat([header('SEND', info.length), info]));
    const chunk = Math.max(1024, Math.min(64 * 1024, Math.floor(s.maxData / 2)));
    for (let off = 0; off < data.length; off += chunk) {
      const part = data.subarray(off, off + chunk);
      await st.write(Buffer.concat([header('DATA', part.length), part]));
      onProgress(Math.min(off + part.length, data.length), data.length);
    }
    await st.write(header('DONE', Math.floor(Date.now() / 1000)));
    let reply = Buffer.alloc(0);
    while (reply.length < 8 || (reply.subarray(0, 4).toString() === 'FAIL' && reply.length < 8 + reply.readUInt32LE(4))) {
      const d = await st.read(timeoutMs);
      if (d === null) break;
      reply = Buffer.concat([reply, d]);
    }
    const id = reply.subarray(0, 4).toString();
    if (id === 'FAIL') throw new Error(`the device refused the file: ${reply.subarray(8, 8 + reply.readUInt32LE(4)).toString()}`);
    if (id !== 'OKAY') throw new Error('the device did not confirm the file');
    st.close();
  } finally {
    s.close();
  }
}

module.exports = { connect, shell, push, newKey, androidPublicKey, signToken, packet, Reader, CMD, AUTH_TOKEN, AUTH_SIGNATURE, AUTH_RSAPUBLICKEY };
