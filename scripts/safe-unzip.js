'use strict';
// Unpacks a zip into an empty folder, and refuses anything that could write outside it
// ("zip slip"): absolute names, drive letters, ".." parts, backslashes, control characters,
// symbolic links (none of the zips the setup unpacks has one), a name used twice, and a file
// whose folder on disk turns out to be a link. The total size is capped as well.
// extract-zip, used before, only checked the names as text, so a link entry followed by a
// file "through" it could still land outside the folder.

const fs = require('fs');
const path = require('path');

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

// Why an entry name can't be unpacked, or ''.
function nameProblem(name) {
  const n = String(name || '');
  if (!n) return 'an empty name';
  if (/[\u0000-\u001f]/.test(n)) return 'a control character in the name';
  if (n.includes('\\')) return 'a backslash in the name';
  if (n.startsWith('/') || /^[a-zA-Z]:/.test(n)) return 'an absolute path';
  if (n.split('/').some((p) => p === '..')) return 'a ".." part';
  return '';
}

function within(root, p) {
  const rel = path.relative(root, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// -> { files, bytes }
async function safeUnzip(zipFile, destDir, { maxBytes = 6e9, maxEntries = 50000 } = {}) {
  const yauzl = require('yauzl');
  fs.mkdirSync(destDir, { recursive: true });
  const root = fs.realpathSync(destDir);
  if (fs.readdirSync(root).length) throw new Error(`${destDir} is not empty`);
  const zip = await new Promise((resolve, reject) => yauzl.open(zipFile, { lazyEntries: true, decodeStrings: true, validateEntrySizes: true, autoClose: true },
    (err, z) => (err ? reject(err) : resolve(z))));
  let files = 0;
  let bytes = 0;
  let entries = 0;
  const seen = new Set();
  const fail = (entry, why) => { zip.close(); throw new Error(`${path.basename(zipFile)}: refused "${String(entry.fileName).slice(0, 120)}": ${why}`); };
  const openStream = (entry) => new Promise((resolve, reject) => zip.openReadStream(entry, (err, s) => (err ? reject(err) : resolve(s))));
  await new Promise((resolve, reject) => {
    zip.on('error', reject);
    zip.on('end', resolve);
    zip.on('entry', async (entry) => {
      try {
        if (++entries > maxEntries) fail(entry, 'too many files');
        const name = entry.fileName;
        const why = nameProblem(name);
        if (why) fail(entry, why);
        const mode = (entry.externalFileAttributes >>> 16) & 0xffff;
        if ((mode & S_IFMT) === S_IFLNK) fail(entry, 'a symbolic link');
        const key = name.replace(/\/+$/, '').toLowerCase(); // case-insensitive drives (exFAT, NTFS, APFS)
        if (seen.has(key)) fail(entry, 'a name used twice');
        seen.add(key);
        const target = path.join(root, ...name.split('/').filter(Boolean));
        if (!within(root, target)) fail(entry, 'outside the folder');
        if (name.endsWith('/')) {
          fs.mkdirSync(target, { recursive: true });
        } else {
          bytes += entry.uncompressedSize;
          if (bytes > maxBytes) fail(entry, 'more data than expected');
          fs.mkdirSync(path.dirname(target), { recursive: true });
          // The folder as it really is on disk (no link may lead out of the destination).
          if (!within(root, fs.realpathSync(path.dirname(target)))) fail(entry, 'its folder leads outside');
          const input = await openStream(entry);
          const perm = mode & 0o777 ? (mode & 0o777) | 0o600 : 0o644;
          await new Promise((res, rej) => {
            const out = fs.createWriteStream(target, { flags: 'wx', mode: perm }); // never over an existing file or link
            input.on('error', rej);
            out.on('error', rej);
            out.on('finish', res);
            input.pipe(out);
          });
          files++;
        }
        zip.readEntry();
      } catch (err) {
        reject(err);
      }
    });
    zip.readEntry();
  });
  return { files, bytes };
}

module.exports = { safeUnzip, nameProblem };
