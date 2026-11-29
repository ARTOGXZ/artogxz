#!/usr/bin/env node
'use strict';
// Turns an .ico file into a .syso file (a COFF object with a .rsrc section) that
// the Go linker puts into a Windows .exe, so the program shows that icon.
//
//   node scripts/windows-icon-syso.js app/assets/icon.ico out.syso
//
// Layout follows the PE/COFF specification: resource directory tree
// (type → id → language → data entry), then the icon data; each data entry's
// address is fixed up by an IMAGE_REL_AMD64_ADDR32NB relocation.

const fs = require('fs');

const RT_ICON = 3;
const RT_GROUP_ICON = 14;
const LANG = 0x0409; // English (United States)

function readIco(buf) {
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error('not an .ico file');
  const count = buf.readUInt16LE(4);
  const images = [];
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 16;
    const size = buf.readUInt32LE(o + 8);
    const offset = buf.readUInt32LE(o + 12);
    images.push({ entry: buf.subarray(o, o + 12), data: buf.subarray(offset, offset + size) });
  }
  return images;
}

function buildSyso(ico) {
  const images = readIco(ico);
  // The icon group: like the .ico header, but each entry ends with the icon's resource id.
  const group = Buffer.alloc(6 + images.length * 14);
  group.writeUInt16LE(0, 0);
  group.writeUInt16LE(1, 2);
  group.writeUInt16LE(images.length, 4);
  images.forEach((img, i) => {
    img.entry.copy(group, 6 + i * 14, 0, 12);
    group.writeUInt16LE(i + 1, 6 + i * 14 + 12);
  });

  // Resources in the order of the tree: icons 1..n, then group 1.
  const leaves = [
    ...images.map((img, i) => ({ type: RT_ICON, id: i + 1, data: img.data })),
    { type: RT_GROUP_ICON, id: 1, data: group },
  ];

  const dirSize = (n) => 16 + n * 8;
  // Sizes of the directory levels, to place everything.
  const rootSize = dirSize(2);
  const iconTypeSize = dirSize(images.length);
  const groupTypeSize = dirSize(1);
  const langSize = dirSize(1);
  const iconTypeAt = rootSize;
  const groupTypeAt = iconTypeAt + iconTypeSize;
  const langAt = groupTypeAt + groupTypeSize; // one language directory per leaf
  const entriesAt = langAt + leaves.length * langSize;
  let dataAt = entriesAt + leaves.length * 16;
  const align = (n) => (n + 7) & ~7;
  dataAt = align(dataAt);
  const dataOffsets = [];
  let end = dataAt;
  for (const leaf of leaves) {
    dataOffsets.push(end);
    end = align(end + leaf.data.length);
  }

  const sec = Buffer.alloc(end);
  const dirHeader = (at, n) => { sec.writeUInt16LE(n, at + 14); };
  const dirEntry = (at, i, id, target, isDir) => {
    sec.writeUInt32LE(id, at + 16 + i * 8);
    sec.writeUInt32LE((target | (isDir ? 0x80000000 : 0)) >>> 0, at + 16 + i * 8 + 4);
  };
  dirHeader(0, 2);
  dirEntry(0, 0, RT_ICON, iconTypeAt, true);
  dirEntry(0, 1, RT_GROUP_ICON, groupTypeAt, true);
  dirHeader(iconTypeAt, images.length);
  images.forEach((_img, i) => dirEntry(iconTypeAt, i, i + 1, langAt + i * langSize, true));
  dirHeader(groupTypeAt, 1);
  dirEntry(groupTypeAt, 0, 1, langAt + images.length * langSize, true);
  const relocs = [];
  leaves.forEach((leaf, i) => {
    const lang = langAt + i * langSize;
    dirHeader(lang, 1);
    dirEntry(lang, 0, LANG, entriesAt + i * 16, false);
    const e = entriesAt + i * 16;
    sec.writeUInt32LE(dataOffsets[i], e); // fixed up to an address by the relocation below
    sec.writeUInt32LE(leaf.data.length, e + 4);
    relocs.push(e);
    leaf.data.copy(sec, dataOffsets[i]);
  });

  // COFF file: header, one section header, section data, relocations, one symbol.
  const HEADER = 20;
  const SECTION = 40;
  const rawAt = HEADER + SECTION;
  const relocAt = rawAt + sec.length;
  const symAt = relocAt + relocs.length * 10;
  const out = Buffer.alloc(symAt + 18 + 4);
  out.writeUInt16LE(0x8664, 0); // AMD64
  out.writeUInt16LE(1, 2); // sections
  out.writeUInt32LE(0, 4); // time stamp
  out.writeUInt32LE(symAt, 8);
  out.writeUInt32LE(1, 12); // symbols
  out.writeUInt16LE(0, 16); // optional header size
  out.writeUInt16LE(0, 18); // characteristics
  out.write('.rsrc', HEADER, 'latin1');
  out.writeUInt32LE(sec.length, HEADER + 16); // size of raw data
  out.writeUInt32LE(rawAt, HEADER + 20);
  out.writeUInt32LE(relocAt, HEADER + 24);
  out.writeUInt16LE(relocs.length, HEADER + 32);
  out.writeUInt32LE(0x40000040, HEADER + 36); // initialized data, readable
  sec.copy(out, rawAt);
  relocs.forEach((at, i) => {
    const r = relocAt + i * 10;
    out.writeUInt32LE(at, r);
    out.writeUInt32LE(0, r + 4); // symbol 0: the section
    out.writeUInt16LE(3, r + 8); // IMAGE_REL_AMD64_ADDR32NB
  });
  out.write('.rsrc', symAt, 'latin1');
  out.writeUInt32LE(0, symAt + 8); // value
  out.writeInt16LE(1, symAt + 12); // section 1
  out.writeUInt16LE(0, symAt + 14); // type
  out.writeUInt8(3, symAt + 16); // static
  out.writeUInt8(0, symAt + 17); // no aux symbols
  out.writeUInt32LE(4, symAt + 18); // empty string table
  return out;
}

if (require.main === module) {
  const [ico, dest] = process.argv.slice(2);
  if (!ico || !dest) {
    console.error('Usage: node scripts/windows-icon-syso.js <icon.ico> <out.syso>');
    process.exit(1);
  }
  fs.writeFileSync(dest, buildSyso(fs.readFileSync(ico)));
}

module.exports = { buildSyso, readIco };
