'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const { readZipEntry, docxText, readDocx, kindOf } = require('../app/renderer/docs');

const inflateRaw = async (d) => new Uint8Array(zlib.inflateRawSync(d));

// A minimal zip writer: entries [{ name, data, store }].
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const raw = Buffer.from(e.data);
    const body = e.store ? raw : zlib.deflateRawSync(raw);
    const crc = zlib.crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(e.store ? 0 : 8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(e.store ? 0 : 8, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const DOC = '<?xml version="1.0"?><w:document xmlns:w="x"><w:body>'
  + '<w:p><w:r><w:t>Quarterly report</w:t></w:r></w:p>'
  + '<w:p><w:r><w:t xml:space="preserve">Revenue rose </w:t></w:r><w:r><w:t>12% &amp; costs fell.</w:t></w:r></w:p>'
  + '<w:p><w:r><w:t>Line one</w:t><w:br/><w:t>Line two</w:t><w:tab/><w:t>after a tab</w:t></w:r></w:p>'
  + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Region</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Total</w:t></w:r></w:p></w:tc></w:tr>'
  + '<w:tr><w:tc><w:p><w:r><w:t>North</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>1&#x20AC;200</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
  + '<w:p/><w:p><w:r><w:t>The end.</w:t></w:r></w:p></w:body></w:document>';

test('Word: paragraphs, breaks, tabs, tables and entities become plain text', () => {
  assert.strictEqual(docxText(DOC), 'Quarterly report\nRevenue rose 12% & costs fell.\nLine one\nLine two\tafter a tab\nRegion | Total\nNorth | 1€200\n\nThe end.');
});

test('Word: read from a real zip, compressed or stored', async () => {
  for (const store of [false, true]) {
    const file = zip([{ name: '[Content_Types].xml', data: '<Types/>', store }, { name: 'word/document.xml', data: DOC, store }]);
    const text = await readDocx(file, inflateRaw);
    assert.ok(text.startsWith('Quarterly report') && text.endsWith('The end.'), text);
  }
  assert.strictEqual(await readZipEntry(zip([{ name: 'a.txt', data: 'x' }]), 'missing', inflateRaw), null);
  await assert.rejects(readDocx(zip([{ name: 'a.txt', data: 'x' }]), inflateRaw), /not a Word document/);
  await assert.rejects(readDocx(new Uint8Array(100), inflateRaw), /not a zip file/);
});

test('which files are read as documents', () => {
  assert.strictEqual(kindOf('Report.PDF', ''), 'pdf');
  assert.strictEqual(kindOf('x', 'application/pdf'), 'pdf');
  assert.strictEqual(kindOf('notes.docx', ''), 'docx');
  assert.strictEqual(kindOf('old.doc', ''), null);
  assert.strictEqual(kindOf('a.txt', 'text/plain'), null);
});
