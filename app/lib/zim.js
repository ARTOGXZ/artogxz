'use strict';
// Reads Kiwix .zim files (the offline Wikipedia from download.kiwix.org) without any other program.
//
// A .zim file is a list of entries (an article, a redirect to one, or a picture), sorted by
// namespace and path, with their contents packed into compressed clusters. Aeva only reads:
//   - the header and the sorted list of entries, to find an article by its path ("Albert_Einstein")
//     with a binary search: about 25 small reads, a few milliseconds even on a USB drive;
//   - the one cluster that holds the article, decompressed with zstd (Node's own zlib);
//   - the metadata (M/Title, M/Date, …) for Settings.
// Nothing is written, and the file is never loaded whole (the full English Wikipedia is 13 GB+).
// Older files compressed with xz can't be read (Node has no xz): Kiwix has made zstd files since 2021.
//
// Format: https://wiki.openzim.org/wiki/ZIM_file_format

const fs = require('fs');
const zlib = require('zlib');

const MAGIC = 72173914;
const REDIRECT = 0xffff;
const LINK_TARGET = 0xfffe;
const DELETED = 0xfffd;
const CLUSTER_CACHE = 4; // decompressed clusters kept (each a few MB at most)

class ZimError extends Error {}

class ZimFile {
  constructor(file) {
    this.file = file;
    this.fh = null;
    this.clusters = new Map(); // cluster number -> Buffer (decompressed), newest last
  }

  async open() {
    this.fh = await fs.promises.open(this.file, 'r');
    const st = await this.fh.stat();
    this.size = st.size;
    const h = await this.read(0, 80);
    if (h.readUInt32LE(0) !== MAGIC) throw new ZimError('this is not a .zim file');
    this.major = h.readUInt16LE(4);
    this.minor = h.readUInt16LE(6);
    if (this.major !== 5 && this.major !== 6) throw new ZimError(`this .zim file is version ${this.major}, which Aeva can't read`);
    this.entryCount = h.readUInt32LE(24);
    this.clusterCount = h.readUInt32LE(28);
    this.pathPtrPos = Number(h.readBigUInt64LE(32));
    this.clusterPtrPos = Number(h.readBigUInt64LE(48));
    this.mimeListPos = Number(h.readBigUInt64LE(56));
    this.mainPage = h.readUInt32LE(64);
    this.checksumPos = Number(h.readBigUInt64LE(72));
    // MIME types: zero-terminated strings, ended by an empty one.
    const ml = await this.read(this.mimeListPos, Math.min(4096, this.size - this.mimeListPos));
    this.mimes = [];
    for (let p = 0; p < ml.length;) {
      const end = ml.indexOf(0, p);
      if (end <= p) break;
      this.mimes.push(ml.toString('utf8', p, end));
      p = end + 1;
    }
    // Articles are in namespace C since format 6.1 (2021), in A before.
    this.articleNs = (await this.findPath('C', '', { exactOnly: false })) ? 'C' : 'A';
    return this;
  }

  async close() {
    if (this.fh) await this.fh.close().catch(() => {});
    this.fh = null;
    this.clusters.clear();
  }

  async read(pos, len) {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await this.fh.read(buf, 0, len, pos);
    return bytesRead < len ? buf.subarray(0, bytesRead) : buf;
  }

  // Entry number i: { index, ns, path, title, mime, redirect?, cluster?, blob? }.
  async entry(i) {
    if (!(i >= 0 && i < this.entryCount)) throw new ZimError('no such entry');
    const ptr = Number((await this.read(this.pathPtrPos + i * 8, 8)).readBigUInt64LE(0));
    let b = await this.read(ptr, 512);
    const mime = b.readUInt16LE(0);
    const ns = String.fromCharCode(b[3]);
    const redirect = mime === REDIRECT;
    const start = redirect ? 12 : 16;
    let e1 = b.indexOf(0, start);
    let e2 = e1 < 0 ? -1 : b.indexOf(0, e1 + 1);
    if (e2 < 0) { // a very long path or title
      b = await this.read(ptr, 8192);
      e1 = b.indexOf(0, start);
      e2 = b.indexOf(0, e1 + 1);
    }
    const path = b.toString('utf8', start, e1);
    const title = b.toString('utf8', e1 + 1, e2) || path;
    const out = { index: i, ns, path, title, mime: redirect ? 'redirect' : this.mimes[mime] || '' };
    if (redirect) out.redirect = b.readUInt32LE(8);
    else if (mime !== LINK_TARGET && mime !== DELETED) { out.cluster = b.readUInt32LE(8); out.blob = b.readUInt32LE(12); }
    return out;
  }

  // The entry with this namespace and path, by binary search over the sorted list, or null.
  // exactOnly false: the first entry at or after it in the namespace (to test that one exists).
  async findPath(ns, path, { exactOnly = true } = {}) {
    const want = Buffer.from(`${ns}/${path}`, 'utf8');
    let lo = 0;
    let hi = this.entryCount - 1;
    let after = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const e = await this.entry(mid);
      const c = Buffer.compare(Buffer.from(`${e.ns}/${e.path}`, 'utf8'), want);
      if (c === 0) return e;
      if (c < 0) lo = mid + 1; else { after = e; hi = mid - 1; }
    }
    if (exactOnly) return null;
    return after && after.ns === ns ? after : null;
  }

  // Follows redirects (at most 5) to the real entry.
  async resolve(e) {
    for (let n = 0; e && e.redirect != null && n < 5; n++) e = await this.entry(e.redirect);
    return e && e.redirect == null ? e : null;
  }

  async cluster(n) {
    if (this.clusters.has(n)) {
      const c = this.clusters.get(n);
      this.clusters.delete(n);
      this.clusters.set(n, c);
      return c;
    }
    const ptrs = await this.read(this.clusterPtrPos + n * 8, 16);
    const start = Number(ptrs.readBigUInt64LE(0));
    const end = n + 1 < this.clusterCount ? Number(ptrs.readBigUInt64LE(8)) : this.checksumPos || this.size;
    const raw = await this.read(start, end - start);
    const info = raw[0];
    const kind = info & 0x0f;
    let data;
    if (kind === 0 || kind === 1) data = raw.subarray(1);
    else if (kind === 5) {
      if (typeof zlib.zstdDecompressSync !== 'function') throw new ZimError('this version of Aeva can\'t decompress zstd');
      data = zlib.zstdDecompressSync(raw.subarray(1));
    } else if (kind === 4) throw new ZimError('this .zim file uses an older compression (xz) that Aeva can\'t read: download a newer copy');
    else throw new ZimError(`unknown compression ${kind}`);
    const c = { data, wide: Boolean(info & 0x10) };
    this.clusters.set(n, c);
    while (this.clusters.size > CLUSTER_CACHE) this.clusters.delete(this.clusters.keys().next().value);
    return c;
  }

  async blob(clusterNo, blobNo) {
    const { data, wide } = await this.cluster(clusterNo);
    const size = wide ? 8 : 4;
    const off = (k) => (wide ? Number(data.readBigUInt64LE(k * size)) : data.readUInt32LE(k * size));
    const count = off(0) / size - 1;
    if (!(blobNo < count)) throw new ZimError('damaged .zim file (no such blob)');
    return data.subarray(off(blobNo), off(blobNo + 1));
  }

  async content(e) {
    const r = await this.resolve(e);
    if (!r || r.cluster == null) return null;
    return { entry: r, data: await this.blob(r.cluster, r.blob) };
  }

  // Metadata: Title, Description, Language, Date, Name, Creator, Publisher, Flavour, …
  async metadata(name) {
    const e = await this.findPath('M', name);
    if (!e) return '';
    const c = await this.content(e);
    return c ? c.data.toString('utf8').trim() : '';
  }

  // How many articles there are: the size of the front-article list, or all entries.
  async articleCount() {
    const e = await this.findPath('X', 'listing/titleOrdered/v1');
    if (e && e.cluster != null) return (await this.blob(e.cluster, e.blob)).length / 4;
    const c = await this.metadata('Counter');
    const m = c.match(/text\/html=(\d+)/);
    return m ? Number(m[1]) : this.entryCount;
  }

  // An article by its title, trying the usual spellings of a Wikipedia title ("eiffel tower" ->
  // "Eiffel_Tower", "Eiffel_tower"). Redirects are followed. Returns { entry, html } or null.
  async article(title) {
    for (const path of titlePaths(title)) {
      const e = await this.findPath(this.articleNs, path);
      if (!e) continue;
      const c = await this.content(e);
      if (c && /html/.test(c.entry.mime)) return { entry: c.entry, html: c.data.toString('utf8') };
    }
    return null;
  }
}

// The paths a title may have in a Wikipedia .zim: spaces are underscores, the first letter is a
// capital; then the words as given, Title Case, and only the first word capitalised.
function titlePaths(title) {
  const t = String(title || '').replace(/[_\s]+/g, ' ').trim().slice(0, 200);
  if (!t) return [];
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
  const small = new Set(['of', 'the', 'and', 'in', 'on', 'at', 'for', 'to', 'a', 'an', 'de', 'von', 'van', 'du', 'la', 'le']);
  const words = t.split(' ');
  const forms = [
    cap(t),
    words.map((w, i) => (i > 0 && small.has(w.toLowerCase()) ? w.toLowerCase() : cap(w))).join(' '),
    cap(t.toLowerCase()),
    words.map((w) => (w.length > 1 && w === w.toUpperCase() ? w : cap(w.toLowerCase()))).join(' '),
    t,
    ...(words.length === 1 && t.length <= 6 ? [t.toUpperCase()] : []), // nasa -> NASA
  ];
  return [...new Set(forms.map((f) => f.replace(/ /g, '_')))];
}

module.exports = { ZimFile, ZimError, titlePaths, MAGIC };
