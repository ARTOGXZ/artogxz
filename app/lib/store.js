'use strict';
// Small JSON file store. Everything is saved on the drive, never on the host.

const fs = require('fs');
const path = require('path');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

class Store {
  constructor(file, defaults) {
    this.file = file;
    this.value = { ...defaults, ...readJson(file, {}) };
  }
  get() {
    return { ...this.value };
  }
  set(patch) {
    this.value = { ...this.value, ...patch };
    writeJson(this.file, this.value);
    return this.get();
  }
}

module.exports = { Store, readJson, writeJson };
