'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { readTgz } = require('../scripts/tarball');

// A tar entry: 512-byte header, then the data padded to 512 bytes.
function entry(name, data, type = '0') {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100);
  h.write('0000644\0', 100);
  h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
  h.write(type, 156);
  h.write('ustar\0', 257);
  // Checksum: sum of the header with the checksum field as spaces.
  h.fill(' ', 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return Buffer.concat([h, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}

test('reads files out of an npm-style .tgz', () => {
  const big = Buffer.alloc(1300, 7);
  const tgz = zlib.gzipSync(Buffer.concat([
    entry('package/', Buffer.alloc(0), '5'),
    entry('package/a.js', Buffer.from('hello')),
    entry('package/b.wasm', big),
    Buffer.alloc(1024),
  ]));
  const files = readTgz(tgz);
  assert.deepStrictEqual(files.map((f) => f.name), ['package/a.js', 'package/b.wasm']);
  assert.strictEqual(files[0].data.toString(), 'hello');
  assert.ok(files[1].data.equals(big));
});
