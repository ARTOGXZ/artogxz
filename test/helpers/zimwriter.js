'use strict';
// Writes a small .zim file for tests (lib/zim.js): entries in namespace C (articles), M
// (metadata) and X (the title list), redirects, and clusters stored plain or zstd-compressed.
const fs = require('fs');
const zlib = require('zlib');
const crypto = require('crypto');

// entries: [{ ns, path, title?, mime?, content? (string|Buffer), redirectTo? (ns/path) }]
function writeZim(file, entries, { compress = 'zstd', perCluster = 3, newNamespaces = true } = {}) {
  const list = entries.map((e) => ({ ...e })).sort((a, b) => Buffer.compare(Buffer.from(`${a.ns}/${a.path}`), Buffer.from(`${b.ns}/${b.path}`)));
  const index = new Map(list.map((e, i) => [`${e.ns}/${e.path}`, i]));
  // The front-article title list (X/listing/titleOrdered/v1), added after sorting would change indexes,
  // so it is placed with a known count: the HTML articles in C.
  const mimes = [...new Set(list.filter((e) => !e.redirectTo).map((e) => e.mime || 'text/html'))];
  // Clusters.
  const blobsOf = [];
  const contentEntries = list.filter((e) => !e.redirectTo);
  for (let i = 0; i < contentEntries.length; i += perCluster) blobsOf.push(contentEntries.slice(i, i + perCluster));
  blobsOf.forEach((group, c) => group.forEach((e, b) => { e.cluster = c; e.blob = b; }));
  const clusterBufs = blobsOf.map((group) => {
    const blobs = group.map((e) => (Buffer.isBuffer(e.content) ? e.content : Buffer.from(String(e.content || ''), 'utf8')));
    const offs = [];
    let at = (blobs.length + 1) * 4;
    for (const b of blobs) { offs.push(at); at += b.length; }
    offs.push(at);
    const head = Buffer.alloc(offs.length * 4);
    offs.forEach((o, k) => head.writeUInt32LE(o, k * 4));
    const data = Buffer.concat([head, ...blobs]);
    return compress === 'zstd' ? Buffer.concat([Buffer.from([5]), zlib.zstdCompressSync(data)]) : Buffer.concat([Buffer.from([1]), data]);
  });
  const dirents = list.map((e) => {
    const strs = Buffer.from(`${e.path}\0${e.title && e.title !== e.path ? e.title : ''}\0`, 'utf8');
    if (e.redirectTo) {
      const h = Buffer.alloc(12);
      h.writeUInt16LE(0xffff, 0); h[2] = 0; h[3] = e.ns.charCodeAt(0); h.writeUInt32LE(0, 4);
      h.writeUInt32LE(index.get(e.redirectTo), 8);
      return Buffer.concat([h, strs]);
    }
    const h = Buffer.alloc(16);
    h.writeUInt16LE(mimes.indexOf(e.mime || 'text/html'), 0); h[2] = 0; h[3] = e.ns.charCodeAt(0); h.writeUInt32LE(0, 4);
    h.writeUInt32LE(e.cluster, 8); h.writeUInt32LE(e.blob, 12);
    return Buffer.concat([h, strs]);
  });
  const mimeBuf = Buffer.concat([...mimes.map((m) => Buffer.from(`${m}\0`)), Buffer.from([0])]);
  let pos = 80;
  const mimePos = pos; pos += mimeBuf.length;
  const pathPtrPos = pos; pos += list.length * 8;
  const direntPos = [];
  for (const d of dirents) { direntPos.push(pos); pos += d.length; }
  const clusterPtrPos = pos; pos += clusterBufs.length * 8;
  const clusterPos = [];
  for (const c of clusterBufs) { clusterPos.push(pos); pos += c.length; }
  const checksumPos = pos;
  const header = Buffer.alloc(80);
  header.writeUInt32LE(72173914, 0); header.writeUInt16LE(6, 4); header.writeUInt16LE(newNamespaces ? 3 : 0, 6);
  crypto.randomBytes(16).copy(header, 8);
  header.writeUInt32LE(list.length, 24); header.writeUInt32LE(clusterBufs.length, 28);
  header.writeBigUInt64LE(BigInt(pathPtrPos), 32); header.writeBigUInt64LE(0xffffffffffffffffn, 40);
  header.writeBigUInt64LE(BigInt(clusterPtrPos), 48); header.writeBigUInt64LE(BigInt(mimePos), 56);
  header.writeUInt32LE(0xffffffff, 64); header.writeUInt32LE(0xffffffff, 68); header.writeBigUInt64LE(BigInt(checksumPos), 72);
  const ptrs = Buffer.alloc(list.length * 8); direntPos.forEach((p, i) => ptrs.writeBigUInt64LE(BigInt(p), i * 8));
  const cptrs = Buffer.alloc(clusterBufs.length * 8); clusterPos.forEach((p, i) => cptrs.writeBigUInt64LE(BigInt(p), i * 8));
  const body = Buffer.concat([header, mimeBuf, ptrs, ...dirents, cptrs, ...clusterBufs]);
  fs.writeFileSync(file, Buffer.concat([body, crypto.createHash('md5').update(body).digest()]));
  return file;
}

module.exports = { writeZim };
