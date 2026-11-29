'use strict';
// Reads files out of a .tgz (an npm package), without any tools besides Node.

const zlib = require('zlib');

// Returns [{ name, data }] for the regular files in a gzipped tar.
function readTgz(buf) {
  const tar = zlib.gunzipSync(buf);
  const out = [];
  let off = 0;
  let longName = null;
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, b) => h.toString('utf8', a, b).replace(/\0.*$/s, '');
    let name = str(0, 100);
    const prefix = str(345, 500);
    if (prefix) name = `${prefix}/${name}`;
    const size = parseInt(str(124, 136).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const data = tar.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = data.toString('utf8').replace(/\0.*$/s, ''); continue; }
    if (longName) { name = longName; longName = null; }
    if (type === '0' || type === '\0') out.push({ name, data: Buffer.from(data) });
  }
  return out;
}

module.exports = { readTgz };
