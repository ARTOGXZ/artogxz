'use strict';
// Vault backup: copies the encrypted "AI Vault" folder, as it is, into a folder the user
// chose on the computer (or in iCloud Drive, Dropbox…). Nothing is decrypted: the copy
// needs the vault password (or recovery code) like the original.
//
// Each backup is a folder "Aeva vault backup YYYY-MM-DD HH.MM"; it is written under a
// ".partial" name and renamed when complete, so a cut-off copy never looks like a backup.
// The newest KEEP are kept. vault.key and index.enc are copied first, then the items, so the
// items the index lists are in the copy. main.js makes automatic backups while the vault is
// locked, when nothing in it can change.
//
// To restore: quit Aeva, rename "AI Vault" on the drive, and copy a backup folder to the
// drive as "AI Vault".

const fs = require('fs');
const path = require('path');

const KEEP = 3;
const PREFIX = 'Aeva vault backup ';
const NAME = /^Aeva vault backup \d{4}-\d{2}-\d{2} \d{2}\.\d{2}( \(\d+\))?$/;

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
}

// Whether `child` is `parent` or inside it.
function inside(child, parent) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function copyTree(src, dest, order = () => 0) {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true }).sort(order);
  let files = 0;
  let bytes = 0;
  for (const e of entries) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) {
      const r = copyTree(s, d);
      files += r.files;
      bytes += r.bytes;
    } else if (e.isFile()) {
      fs.copyFileSync(s, d);
      files++;
      bytes += fs.statSync(d).size;
    }
  }
  return { files, bytes };
}

function list(dest) {
  try {
    return fs.readdirSync(dest, { withFileTypes: true })
      .filter((e) => e.isDirectory() && NAME.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

// Makes one backup. Returns { name, files, bytes, removed }.
function backup({ vaultDir, dest, now = new Date(), keep = KEEP }) {
  if (!fs.existsSync(path.join(vaultDir, 'vault.key'))) throw new Error('There is no vault to back up yet.');
  if (!dest || !fs.existsSync(dest)) throw new Error('The backup folder can\'t be found. Is the disk or cloud folder there?');
  if (inside(dest, vaultDir)) throw new Error('Choose a folder outside the vault.');
  let name = `${PREFIX}${stamp(now)}`;
  for (let i = 2; fs.existsSync(path.join(dest, name)); i++) name = `${PREFIX}${stamp(now)} (${i})`;
  const partial = path.join(dest, `.${name}.partial`);
  fs.rmSync(partial, { recursive: true, force: true });
  // The key and the index first, then everything else.
  const first = ['vault.key', 'index.enc'];
  const rank = (n) => { const i = first.indexOf(n); return i < 0 ? first.length : i; };
  let r;
  try {
    r = copyTree(vaultDir, partial, (a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    fs.renameSync(partial, path.join(dest, name));
  } catch (err) {
    fs.rmSync(partial, { recursive: true, force: true });
    throw new Error(`The backup could not be written: ${err.message}`);
  }
  const all = list(dest);
  const removed = all.slice(0, Math.max(0, all.length - keep));
  for (const old of removed) fs.rmSync(path.join(dest, old), { recursive: true, force: true });
  return { name, files: r.files, bytes: r.bytes, removed };
}

module.exports = { backup, list, inside, stamp, KEEP, PREFIX };
