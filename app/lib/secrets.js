'use strict';
// Account passwords and tokens (Gmail, Google Calendar) and the morning summary.
//
// They can't live in the vault: it locks itself after a while and whenever the computer
// sleeps, and the summary has to be made at 7 AM while nobody is there to unlock it.
// So they are encrypted with a key the computer itself keeps (Electron safeStorage:
// the macOS Keychain, Windows DPAPI, or the Linux keyring) and stored on the drive in a
// file for that computer only. Someone with just the drive can't read them, and on
// another computer the accounts have to be connected again.
//
// Linux without a keyring would fall back to a fixed key, which protects nothing, so
// nothing is stored there (available() is false).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function computerId(os = require('os')) {
  return crypto.createHash('sha256').update(`${os.hostname()}|${process.platform}|${os.userInfo().username}`).digest('hex').slice(0, 16);
}

// cipher: { available(), encrypt(string) -> Buffer, decrypt(Buffer) -> string }
function electronCipher(safeStorage, platform = process.platform) {
  return {
    available() {
      try {
        if (!safeStorage.isEncryptionAvailable()) return false;
        if (platform === 'linux' && safeStorage.getSelectedStorageBackend && safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
        return true;
      } catch { return false; }
    },
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b),
  };
}

class SecretFile {
  constructor({ dir, name, cipher, id = computerId() }) {
    this.file = path.join(dir, `${name}-${id}.enc`);
    this.cipher = cipher;
    this.cache = null;
  }

  available() { return this.cipher.available(); }

  read() {
    if (this.cache) return this.cache;
    if (!fs.existsSync(this.file)) return (this.cache = {});
    try {
      this.cache = JSON.parse(this.cipher.decrypt(fs.readFileSync(this.file)));
    } catch (err) {
      // Made on another computer, or the key was reset: treat as empty, keep the file.
      console.error(`[secrets] can't read ${path.basename(this.file)}: ${err.message}`);
      this.cache = {};
    }
    return this.cache;
  }

  get(key) { return this.read()[key]; }

  set(key, value) {
    if (!this.available()) throw new Error('This computer has no secure place to keep passwords (on Linux: a keyring such as GNOME Keyring).');
    const data = { ...this.read() };
    if (value == null) delete data[key];
    else data[key] = value;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, this.cipher.encrypt(JSON.stringify(data)), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.cache = data;
  }

  remove(key) { this.set(key, null); }
}

module.exports = { SecretFile, electronCipher, computerId };
