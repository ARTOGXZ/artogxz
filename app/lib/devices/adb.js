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

// Runs one shell command and returns its output. keyPem: this computer's ADB key.
// onNeedsApproval(): called when the device shows "Allow debugging?" for this key.
function shell({ host, port = 5555, keyPem, command, timeoutMs = 15000, approvalMs = 45000, onNeedsApproval = () => {}, name }) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host, port });
    const reader = new Reader();
    let output = Buffer.alloc(0);
    let signed = false;
    let sentKey = false;
    const localId = 1;
    let remoteId = 0;
    let settled = false;
    let timer = setTimeout(() => fail(new Error('the device did not answer')), timeoutMs);
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err); else resolve(val);
    };
    const fail = (e) => done(e);
    sock.on('error', (e) => fail(new Error(e.code === 'ECONNREFUSED' ? 'refused: turn on network debugging (ADB) in the device\'s developer options' : e.message)));
    sock.on('close', () => { if (!settled) fail(new Error(sentKey ? 'not allowed on the device (choose Allow, and "Always allow from this computer")' : 'the device closed the connection')); });
    sock.on('connect', () => sock.write(packet('CNXN', VERSION, MAX_DATA, Buffer.from('host::\0'))));
    sock.on('data', (chunk) => {
      for (const m of reader.push(chunk)) {
        if (m.cmd === 'AUTH' && m.arg0 === AUTH_TOKEN) {
          // First token: sign it. A second token means the device doesn't know the key: send it,
          // and the device asks the user to allow it.
          if (!signed) {
            signed = true;
            sock.write(packet('AUTH', AUTH_SIGNATURE, 0, signToken(keyPem, m.data)));
          } else if (!sentKey) {
            sentKey = true;
            sock.write(packet('AUTH', AUTH_RSAPUBLICKEY, 0, Buffer.from(`${androidPublicKey(keyPem, name)}\0`)));
            clearTimeout(timer);
            timer = setTimeout(() => fail(new Error('not allowed on the device in time (choose Allow on the TV or projector)')), approvalMs);
            onNeedsApproval();
          }
        } else if (m.cmd === 'CNXN') {
          clearTimeout(timer);
          timer = setTimeout(() => fail(new Error('the command did not finish')), timeoutMs);
          sock.write(packet('OPEN', localId, 0, Buffer.from(`shell:${command}\0`)));
        } else if (m.cmd === 'OKAY') {
          remoteId = m.arg0;
        } else if (m.cmd === 'WRTE') {
          output = Buffer.concat([output, m.data]).subarray(0, 64 * 1024);
          sock.write(packet('OKAY', localId, m.arg0));
        } else if (m.cmd === 'CLSE') {
          if (remoteId) sock.write(packet('CLSE', localId, remoteId));
          done(null, output.toString('utf8'));
        }
      }
    });
  });
}

module.exports = { shell, newKey, androidPublicKey, signToken, packet, Reader, CMD, AUTH_TOKEN, AUTH_SIGNATURE, AUTH_RSAPUBLICKEY };
