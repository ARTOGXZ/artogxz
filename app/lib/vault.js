'use strict';
// The encrypted "AI Vault" folder on the drive. Without the password every file in it
// is unreadable, including the file names and folder layout.
//
// How it works:
//   - A random 256-bit data key encrypts everything (AES-256-GCM, a fresh nonce per write,
//     the item id as associated data so files cannot be swapped around).
//   - The data key is stored twice in vault.key: once locked with a key derived from the
//     password, once with a key derived from the recovery code (scrypt, N=2^17, r=8, p=1).
//   - index.enc (encrypted) maps the virtual paths ("Files/Passport.pdf") to random blob ids.
//   - items/<id>.pav holds each encrypted file: "PAV1" + nonce(12) + ciphertext + tag(16).
// Locking wipes the data key from memory. Forgetting both the password and the recovery
// code means the data cannot be recovered by anyone.

const PwRules = require('../renderer/pwrules'); // the password rules, shared with the setup screen
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');

const MAGIC = Buffer.from('PAV1');
const HEADER = MAGIC.length + 12;
const TAG = 16;
const KEY_AAD = Buffer.from('portable-ai vault key v1');
const KDF = { N: 2 ** 17, r: 8, p: 1 };
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TMP_PREFIX = 'portable-ai-vault-';

function deriveKey(secret, salt, { N, r, p }) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(Buffer.from(String(secret).normalize('NFKC')), salt, 32, { N, r, p, maxmem: 256 * N * r + (32 << 20) }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

function seal(key, plain, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(aad);
  const data = Buffer.concat([c.update(plain), c.final()]);
  return { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}

function unseal(key, box, aad) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  d.setAAD(aad);
  d.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]);
}

function encryptBuffer(key, plain, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, body, c.getAuthTag()]);
}

function decryptBuffer(key, blob, aad) {
  if (blob.length < HEADER + TAG || !blob.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not a vault file.');
  const d = crypto.createDecipheriv('aes-256-gcm', key, blob.subarray(MAGIC.length, HEADER));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(blob.subarray(blob.length - TAG));
  try {
    return Buffer.concat([d.update(blob.subarray(HEADER, blob.length - TAG)), d.final()]);
  } catch {
    throw new Error('A vault file is damaged or was changed outside Aeva.');
  }
}

function makeRecoveryCode() {
  const bytes = crypto.randomBytes(20);
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out.match(/.{4}/g).join('-');
}

const normaliseCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z2-7]/g, '');

// Checks a vault path like "Files/Taxes/2025.pdf": no empty, "." or ".." parts.
function cleanRel(rel) {
  const parts = String(rel || '').replace(/\\/g, '/').split('/');
  if (!parts.length || parts.some((p) => !p || p === '.' || p === '..' || p.length > 200)) throw new Error(`Invalid vault path: ${rel}`);
  return parts.join('/');
}

async function writeAtomic(file, data) {
  const tmp = `${file}.tmp-${process.pid}`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}

class Vault {
  constructor({ dir, kdf = KDF, tmpRoot = os.tmpdir() }) {
    this.dir = dir;
    this.kdf = kdf;
    this.keyFile = path.join(dir, 'vault.key');
    this.indexFile = path.join(dir, 'index.enc');
    this.itemsDir = path.join(dir, 'items');
    this.tmpBase = tmpRoot;
    this.key = null;
    this.index = null;
    this.tmpDir = null;
    this.queue = Promise.resolve(); // index writes happen one at a time
  }

  exists() { return fs.existsSync(this.keyFile); }
  get unlocked() { return Boolean(this.key); }

  requireOpen() {
    if (!this.key) throw new Error('The vault is locked.');
  }

  // ---------- setup, unlock, lock ----------

  async create(password) {
    if (this.exists()) throw new Error('A vault already exists on this drive.');
    { const why = PwRules.problem(password); if (why) throw new Error(why); }
    const dataKey = crypto.randomBytes(32);
    const recovery = makeRecoveryCode();
    const saltP = crypto.randomBytes(16);
    const saltR = crypto.randomBytes(16);
    const [kp, kr] = await Promise.all([deriveKey(password, saltP, this.kdf), deriveKey(normaliseCode(recovery), saltR, this.kdf)]);
    const keyFile = {
      app: 'portable-ai-vault',
      version: 1,
      kdf: { name: 'scrypt', ...this.kdf },
      password: { salt: saltP.toString('base64'), ...seal(kp, dataKey, KEY_AAD) },
      recovery: { salt: saltR.toString('base64'), ...seal(kr, dataKey, KEY_AAD) },
      created: new Date().toISOString(),
    };
    kp.fill(0);
    kr.fill(0);
    await fsp.mkdir(this.itemsDir, { recursive: true });
    await fsp.writeFile(path.join(this.dir, 'README.txt'), [
      'AI VAULT (encrypted by Aeva)',
      '',
      'Everything in this folder is encrypted, including file names. Open it from',
      'Aeva with your password (the … menu in the chat window, then Private vault).',
      '',
      'Do not rename, edit or delete the files here, or your data may be lost.',
      'To back it up, copy the whole "AI Vault" folder somewhere safe: the copy',
      'stays encrypted. Without the password or the recovery code nobody can open it.',
      '',
    ].join('\n'));
    await writeAtomic(this.keyFile, JSON.stringify(keyFile, null, 2));
    this.key = dataKey;
    this.index = { version: 1, items: {} };
    await this.saveIndex();
    return recovery;
  }

  readKeyFile() {
    return JSON.parse(fs.readFileSync(this.keyFile, 'utf8'));
  }

  async openSlot(slot, secret) {
    const kf = this.readKeyFile();
    const kek = await deriveKey(secret, Buffer.from(kf[slot].salt, 'base64'), kf.kdf);
    try {
      return unseal(kek, kf[slot], KEY_AAD);
    } catch {
      throw new Error(slot === 'password' ? 'Wrong password.' : 'That recovery code is not right.');
    } finally {
      kek.fill(0);
    }
  }

  async unlock(password) {
    const key = await this.openSlot('password', password);
    this.key = key;
    try {
      await this.loadIndex();
    } catch (e) {
      this.lock();
      throw e;
    }
    this.cleanOrphans().catch(() => {});
  }

  async setPasswordSlot(newPassword) {
    { const why = PwRules.problem(newPassword); if (why) throw new Error(why); }
    const kf = this.readKeyFile();
    const salt = crypto.randomBytes(16);
    const kek = await deriveKey(newPassword, salt, kf.kdf);
    kf.password = { salt: salt.toString('base64'), ...seal(kek, this.key, KEY_AAD) };
    kek.fill(0);
    await writeAtomic(this.keyFile, JSON.stringify(kf, null, 2));
  }

  async changePassword(oldPassword, newPassword) {
    this.requireOpen();
    const check = await this.openSlot('password', oldPassword);
    check.fill(0);
    await this.setPasswordSlot(newPassword);
  }

  // Forgotten password: the recovery code opens the vault and sets a new password.
  async recover(code, newPassword) {
    { const why = PwRules.problem(newPassword); if (why) throw new Error(why); }
    const key = await this.openSlot('recovery', normaliseCode(code));
    this.key = key;
    await this.loadIndex();
    await this.setPasswordSlot(newPassword);
  }

  lock() {
    if (this.key) this.key.fill(0);
    this.key = null;
    this.index = null;
    this.wipeTemp();
    for (const fn of this.lockHooks || []) { try { fn(); } catch { /* keep locking */ } }
  }

  // A separate 256-bit key for something outside the vault (for example the Tailscale
  // state on the drive), derived from the vault's data key with HKDF-SHA256. It can only
  // be made while the vault is unlocked, and a different label gives an unrelated key.
  deriveKey(label) {
    this.requireOpen();
    if (!label || typeof label !== 'string') throw new Error('A label is needed.');
    return Buffer.from(crypto.hkdfSync('sha256', this.key, Buffer.from('portable-ai vault derived key v1'), Buffer.from(label), 32));
  }

  // fn runs every time the vault locks (to wipe anything derived from its contents).
  onLock(fn) {
    (this.lockHooks = this.lockHooks || []).push(fn);
  }

  // ---------- index ----------

  async loadIndex() {
    this.requireOpen();
    if (!fs.existsSync(this.indexFile)) {
      this.index = { version: 1, items: {} };
      return;
    }
    this.index = JSON.parse(decryptBuffer(this.key, await fsp.readFile(this.indexFile), 'index').toString('utf8'));
  }

  saveIndex() {
    const job = this.queue.then(() => writeAtomic(this.indexFile, encryptBuffer(this.key, Buffer.from(JSON.stringify(this.index)), 'index')));
    this.queue = job.catch(() => {});
    return job;
  }

  async cleanOrphans() {
    const known = new Set(Object.keys(this.index.items));
    for (const f of await fsp.readdir(this.itemsDir)) {
      const id = f.replace(/\.pav$/, '');
      if (f.endsWith('.pav') && !known.has(id)) await fsp.unlink(path.join(this.itemsDir, f)).catch(() => {});
      if (f.includes('.tmp-')) await fsp.unlink(path.join(this.itemsDir, f)).catch(() => {});
    }
  }

  find(rel) {
    this.requireOpen();
    const r = cleanRel(rel);
    for (const [id, meta] of Object.entries(this.index.items)) if (meta.path === r) return { id, ...meta };
    return null;
  }

  list(prefix = '') {
    this.requireOpen();
    return Object.entries(this.index.items)
      .filter(([, m]) => m.path.startsWith(prefix))
      .map(([id, m]) => ({ id, rel: m.path, size: m.size, type: m.type, mtime: m.mtime }));
  }

  blobPath(id) { return path.join(this.itemsDir, `${id}.pav`); }

  async record(rel, id, size, type) {
    this.index.items[id] = { path: rel, size, type: type || 'application/octet-stream', mtime: Date.now() };
    await this.saveIndex();
  }

  // ---------- small items (notes, memories, chats) ----------

  async writeBuffer(rel, buf, type) {
    this.requireOpen();
    const r = cleanRel(rel);
    const existing = this.find(r);
    const id = existing ? existing.id : crypto.randomBytes(12).toString('hex');
    await writeAtomic(this.blobPath(id), encryptBuffer(this.key, buf, `item:${id}`));
    await this.record(r, id, buf.length, type);
  }

  writeText(rel, text, type = 'text/markdown') {
    return this.writeBuffer(rel, Buffer.from(String(text), 'utf8'), type);
  }

  async readBuffer(rel) {
    const item = this.find(rel);
    if (!item) return null;
    return decryptBuffer(this.key, await fsp.readFile(this.blobPath(item.id)), `item:${item.id}`);
  }

  async readText(rel) {
    const b = await this.readBuffer(rel);
    return b == null ? null : b.toString('utf8');
  }

  async copy(rel, toRel) {
    const b = await this.readBuffer(rel);
    if (b == null) return false;
    const item = this.find(rel);
    await this.writeBuffer(toRel, b, item.type);
    return true;
  }

  async remove(rel) {
    const item = this.find(rel);
    if (!item) return false;
    delete this.index.items[item.id];
    await this.saveIndex();
    await fsp.unlink(this.blobPath(item.id)).catch(() => {});
    return true;
  }

  async move(rel, toRel) {
    const item = this.find(rel);
    if (!item) return false;
    const target = cleanRel(toRel);
    if (this.find(target)) throw new Error('Something with that name is already there.');
    this.index.items[item.id].path = target;
    this.index.items[item.id].mtime = Date.now();
    await this.saveIndex();
    return true;
  }

  // ---------- large files, streamed ----------

  async importFile(src, rel, type) {
    this.requireOpen();
    const r = cleanRel(rel);
    const existing = this.find(r);
    const id = existing ? existing.id : crypto.randomBytes(12).toString('hex');
    const { size } = await fsp.stat(src);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(`item:${id}`));
    const appendTag = new Transform({
      transform(chunk, _enc, cb) { cb(null, chunk); },
      flush(cb) { this.push(cipher.getAuthTag()); cb(); },
    });
    const tmp = `${this.blobPath(id)}.tmp-${process.pid}`;
    const out = fs.createWriteStream(tmp);
    out.write(Buffer.concat([MAGIC, iv]));
    try {
      await pipeline(fs.createReadStream(src), cipher, appendTag, out);
      await fsp.rename(tmp, this.blobPath(id));
    } catch (e) {
      await fsp.unlink(tmp).catch(() => {});
      throw e;
    }
    await this.record(r, id, size, type);
    return r;
  }

  async exportFile(rel, dest) {
    const item = this.find(rel);
    if (!item) throw new Error('Not found in the vault.');
    const blob = this.blobPath(item.id);
    const { size } = await fsp.stat(blob);
    const fh = await fsp.open(blob, 'r');
    const head = Buffer.alloc(HEADER);
    const tag = Buffer.alloc(TAG);
    try {
      await fh.read(head, 0, HEADER, 0);
      await fh.read(tag, 0, TAG, size - TAG);
    } finally {
      await fh.close();
    }
    if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Not a vault file.');
    const d = crypto.createDecipheriv('aes-256-gcm', this.key, head.subarray(MAGIC.length));
    d.setAAD(Buffer.from(`item:${item.id}`));
    d.setAuthTag(tag);
    try {
      if (size === HEADER + TAG) {
        d.final();
        await fsp.writeFile(dest, Buffer.alloc(0));
      } else {
        await pipeline(fs.createReadStream(blob, { start: HEADER, end: size - TAG - 1 }), d, fs.createWriteStream(dest));
      }
    } catch {
      await fsp.unlink(dest).catch(() => {});
      throw new Error('This file in the vault is damaged or was changed outside Aeva.');
    }
    return dest;
  }

  // Decrypts a file into a private temporary folder so another app can open it.
  // The folder is deleted when the vault locks or the app quits.
  async exportTemp(rel) {
    if (!this.tmpDir) {
      this.tmpDir = await fsp.mkdtemp(path.join(this.tmpBase, TMP_PREFIX));
      await fsp.chmod(this.tmpDir, 0o700).catch(() => {});
    }
    const dir = await fsp.mkdtemp(path.join(this.tmpDir, 'f-'));
    return this.exportFile(rel, path.join(dir, path.basename(cleanRel(rel))));
  }

  wipeTemp() {
    if (this.tmpDir) {
      try { fs.rmSync(this.tmpDir, { recursive: true, force: true }); } catch { /* in use */ }
      this.tmpDir = null;
    }
  }

  // Removes temporary copies left by a previous run that did not close properly.
  static cleanStaleTemp(tmpRoot = os.tmpdir()) {
    try {
      for (const f of fs.readdirSync(tmpRoot)) {
        if (f.startsWith(TMP_PREFIX)) fs.rmSync(path.join(tmpRoot, f), { recursive: true, force: true });
      }
    } catch { /* nothing to clean */ }
  }
}

module.exports = { Vault, cleanRel, makeRecoveryCode, normaliseCode, encryptBuffer, decryptBuffer, KDF };
