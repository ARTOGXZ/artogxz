'use strict';
// The drive setup: every download pinned to a checksum, and zips unpacked safely.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crc32 = require('buffer-crc32');
const { safeUnzip, nameProblem } = require('../scripts/safe-unzip');

const REPO = path.join(__dirname, '..');
const catalog = require('../app/catalog.json');
const HEX = /^[a-f0-9]{64}$/;

// A small zip writer for the tests: entries { name, data, mode, deflate }.
function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = Buffer.from(e.data || '');
    const body = e.deflate ? zlib.deflateRawSync(raw) : raw;
    const crc = crc32.unsigned(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(e.deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(e.deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(((e.mode != null ? e.mode : (e.name.endsWith('/') ? 0o40755 : 0o100644)) << 16) >>> 0, 38);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);
    offset += lh.length + name.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-unzip-')); }

test('safe unzip: a normal zip unpacks (folders, deflated files, file modes)', async () => {
  const dir = tmp();
  const zip = path.join(dir, 'ok.zip');
  fs.writeFileSync(zip, makeZip([
    { name: 'bin/' }, { name: 'bin/llama-server.exe', data: 'MZ program', mode: 0o100755 },
    { name: 'bin/readme.txt', data: 'hello '.repeat(100), deflate: true },
  ]));
  const out = path.join(dir, 'out');
  const r = await safeUnzip(zip, out);
  assert.deepStrictEqual(r, { files: 2, bytes: 10 + 600 });
  assert.strictEqual(fs.readFileSync(path.join(out, 'bin', 'readme.txt'), 'utf8'), 'hello '.repeat(100));
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(out, 'bin', 'llama-server.exe')).mode & 0o777, 0o755);
});

test('safe unzip: refuses zip slip, absolute names, backslashes, links, writing through a link, duplicates; nothing lands outside', async () => {
  const cases = {
    '../evil.txt': /"\.\." part|invalid relative path/,
    'a/../../evil.txt': /"\.\." part|invalid relative path/,
    '/tmp/aeva-evil.txt': /absolute path/,
    'C:/evil.txt': /absolute path/,
    'a\\..\\..\\evil.txt': /backslash|invalid characters|invalid relative path/,
  };
  for (const [name, why] of Object.entries(cases)) {
    const dir = tmp();
    const zip = path.join(dir, 'bad.zip');
    fs.writeFileSync(zip, makeZip([{ name: 'fine.txt', data: 'x' }, { name, data: 'pwned' }]));
    await assert.rejects(safeUnzip(zip, path.join(dir, 'out')), why, name);
    assert.ok(!fs.existsSync(path.join(dir, 'evil.txt')) && !fs.existsSync('/tmp/aeva-evil.txt'), `${name}: nothing outside`);
  }
  // A symbolic link entry (pointing out), then a file "through" it: refused at the link.
  const dir = tmp();
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(outside);
  const zip = path.join(dir, 'link.zip');
  fs.writeFileSync(zip, makeZip([{ name: 'lnk', data: outside, mode: 0o120777 }, { name: 'lnk/evil.txt', data: 'pwned' }]));
  await assert.rejects(safeUnzip(zip, path.join(dir, 'out')), /symbolic link/);
  assert.deepStrictEqual(fs.readdirSync(outside), []);
  // A folder that is already a link on disk (as if made by an earlier step): not written through.
  const out = path.join(dir, 'out2');
  fs.mkdirSync(out);
  const zip2 = path.join(dir, 'through.zip');
  fs.writeFileSync(zip2, makeZip([{ name: 'sub/evil.txt', data: 'pwned' }]));
  fs.symlinkSync(outside, path.join(out, 'sub'));
  await assert.rejects(safeUnzip(zip2, out), /not empty/);
  // The same name twice (Ab.txt / ab.txt are one file on exFAT and NTFS).
  const zip3 = path.join(dir, 'dup.zip');
  fs.writeFileSync(zip3, makeZip([{ name: 'Ab.txt', data: '1' }, { name: 'ab.txt', data: '2' }]));
  await assert.rejects(safeUnzip(zip3, path.join(dir, 'out3')), /used twice/);
  assert.deepStrictEqual(fs.readdirSync(outside), []);
  assert.strictEqual(nameProblem('ok/name.txt'), '');
  assert.match(nameProblem('bad\u0001name'), /control character/);
});

test('every download the setup makes has a pinned SHA-256 (no "latest", no checksums read from the server at setup time)', () => {
  const src = fs.readFileSync(path.join(REPO, 'scripts', 'make-drive.js'), 'utf8');
  // Electron, for every platform the builder offers.
  const electron = [...src.matchAll(/electron: '([\w-]+)'/g)].map((m) => `electron-v${catalog.electron}-${m[1]}.zip`);
  assert.strictEqual(electron.length, 5);
  for (const f of electron) assert.match(catalog.electronFiles[f].sha256, HEX, f);
  // llama.cpp, every engine file of every platform.
  const engines = [...src.matchAll(/'(bin-[\w.-]+)'/g)].map((m) => `llama-${catalog.engine.tag}-${m[1]}`);
  assert.ok(engines.length >= 6);
  for (const f of engines) assert.match(catalog.engine.files[f].sha256, HEX, f);
  // Models, voice, note search, speech-to-text: a fixed commit and a hash for every file.
  for (const m of [...catalog.models, catalog.voice, catalog.embed, catalog.stt, catalog.sttAccurate]) {
    assert.match(m.revision, /^[0-9a-f]{40}$/, `${m.id || m.name}: commit`);
    for (const f of [m.file, m.mmproj, ...(m.files || [])].filter(Boolean)) assert.match(m.sha256[f], HEX, `${m.id || m.name}: ${f}`);
    if (m.mmprojRepo) assert.match(m.mmprojRevision, /^[0-9a-f]{40}$/);
  }
  for (const t of Object.values(catalog.tor.files)) assert.match(t.sha256, HEX);
  assert.match(catalog.wake.integrity, /^sha512-/);
  // The builder no longer asks GitHub or Electron for checksums, and can't skip checking.
  assert.doesNotMatch(src, /api\.github\.com|SHASUMS256|meta\.sha256|--no-verify'\) opts/);
  assert.match(src, /no pinned checksum in app\/catalog\.json/);
  assert.doesNotMatch(src, /extract-zip/);
});

test('setup scripts: Node.js is a fixed version with pinned checksums, unpacked only after checking names; npm ci from the lockfile', () => {
  const mac = fs.readFileSync(path.join(REPO, 'SETUP-DRIVE-MAC.command'), 'utf8');
  const win = fs.readFileSync(path.join(REPO, 'scripts', 'setup-drive.ps1'), 'utf8');
  for (const s of [mac, win]) {
    assert.doesNotMatch(s, /latest-v\d+\.x|SHASUMS256\.txt"/, 'not "latest", not the server\'s own checksum list');
    assert.match(s, /v24\.23\.0/);
    assert.match(s, /npm ci --omit=dev --ignore-scripts/);
  }
  assert.strictEqual([...mac.matchAll(/NODE_SHA256="([a-f0-9]{64})"/g)].length, 2, 'arm64 and x64');
  assert.strictEqual([...win.matchAll(/'(x64|arm64)' = '[a-f0-9]{64}'/g)].length, 2);
  assert.match(mac, /tar -tzf .*grep -qE/, 'the names are checked before unpacking');
  assert.match(win, /ZipFile\]::OpenRead/);
  const lock = JSON.parse(fs.readFileSync(path.join(REPO, 'package-lock.json'), 'utf8'));
  assert.match(lock.packages['node_modules/yauzl'].integrity, /^sha512-/);
});
