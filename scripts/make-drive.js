#!/usr/bin/env node
'use strict';
// Builds an Aeva drive: copies the app, downloads the AI engine (llama.cpp)
// and app runtime (Electron) for each platform, and downloads the models.
// Run it on any computer with Node.js 20+ and internet access:
//
//   node scripts/make-drive.js E:\            (Windows)
//   node scripts/make-drive.js /Volumes/AI    (macOS)
//
// Re-running it resumes interrupted downloads and skips files that are already there.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const layout = require('./drive-layout');
const { readTgz } = require('./tarball');
const { safeUnzip } = require('./safe-unzip');
const REPO_ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(REPO_ROOT, 'app');
const catalog = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'catalog.json'), 'utf8'));

const PLATFORMS = {
  'win-x64': { electron: 'win32-x64', engines: { engine: 'bin-win-vulkan-x64.zip' }, unpack: true },
  'win-arm64': { electron: 'win32-arm64', engines: { engine: 'bin-win-cpu-arm64.zip' }, unpack: true },
  'mac-arm64': { electron: 'darwin-arm64', engines: { engine: 'bin-macos-arm64.tar.gz' }, unpack: false },
  'mac-x64': { electron: 'darwin-x64', engines: { engine: 'bin-macos-x64.tar.gz' }, unpack: false },
  'linux-x64': { electron: 'linux-x64', engines: { 'engine-vulkan': 'bin-ubuntu-vulkan-x64.tar.gz', 'engine-cpu': 'bin-ubuntu-x64.tar.gz' }, unpack: true },
};
const DEFAULT_LABEL = 'Aeva AI';
const DEFAULT_PLATFORMS = ['win-x64', 'mac-arm64', 'mac-x64', 'linux-x64'];
const RUNTIME_GB = { 'win-x64': 0.45, 'win-arm64': 0.4, 'mac-arm64': 0.2, 'mac-x64': 0.2, 'linux-x64': 0.5 };

function usage(msg) {
  if (msg) console.error(`\n${msg}\n`);
  console.log(`Usage: node scripts/make-drive.js <drive-folder> [options]

Options:
  --platforms LIST   Comma-separated: ${Object.keys(PLATFORMS).join(', ')}
                     (default: ${DEFAULT_PLATFORMS.join(',')})
  --models LIST      "default" (all except optional), "all", "none", or model ids
                     (e.g. "default,gemma4-12b-uncensored" adds one to the usual ones):
${catalog.models.map((m) => `                       ${m.id.padEnd(16)} ${m.tier.padEnd(9)} ${String(m.sizeGB).padStart(6)} GB${m.optional ? '  (optional)' : ''}`).join('\n')}
  --label NAME       Rename the drive (default: "${DEFAULT_LABEL}"); --no-label keeps its name
  --no-voice         Skip the natural voice (Kokoro, ${catalog.voice.sizeGB} GB); the computer's voice is used
  --no-embed         Skip the note search model (${Math.round(catalog.embed.sizeGB * 1000)} MB); notes are found by keywords only
  --no-stt           Skip speech-to-text (${Math.round((catalog.stt.sizeGB + catalog.sttAccurate.sizeGB) * 1000)} MB); spoken questions aren't shown as text
  --stt-fast-only    Only the small speech-to-text model (${Math.round(catalog.stt.sizeGB * 1000)} MB, less accurate), not Parakeet (${Math.round(catalog.sttAccurate.sizeGB * 1000)} MB)
  --no-tor           Skip Tor (about 10 MB a platform); searches then can't hide your IP address
  --no-wake          Skip the wake word runtime ("Aeva"; ${Math.round(catalog.wake.sizeGB * 1000)} MB)
  --no-cloud         Skip the Claude connection (online AI; under 10 MB). Gemini and others need nothing extra
  --no-speaker       Skip voice recognition (answering only your voice; about ${Math.round(catalog.speaker.sizeGB * 1000)} MB)
  (Every download is checked against the SHA-256 pinned in app/catalog.json.)
  --yes              Don't ask before starting`);
  process.exit(msg ? 1 : 0);
}

function parseArgs(argv) {
  const opts = { label: DEFAULT_LABEL, platforms: DEFAULT_PLATFORMS, models: 'default', engineTag: catalog.engine.tag, yes: false, target: null, voice: true, wake: true, embed: true, stt: true, sttAccurate: true, tor: true, speaker: true, cloud: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[++i]; if (!v) usage(`${a} needs a value`); return v; };
    if (a === '-h' || a === '--help') usage();
    else if (a === '--platforms') opts.platforms = val().split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--models') opts.models = val();
    else if (a === '--engine-tag' || a === '--no-verify') usage(`${a} is no longer offered: every download is pinned to the checksums in app/catalog.json`);
    else if (a === '--no-voice') opts.voice = false;
    else if (a === '--no-wake') opts.wake = false;
    else if (a === '--no-speaker') opts.speaker = false;
    else if (a === '--no-cloud') opts.cloud = false;
    else if (a === '--no-embed') opts.embed = false;
    else if (a === '--no-stt') opts.stt = false;
    else if (a === '--stt-fast-only') opts.sttAccurate = false;
    else if (a === '--no-tor') opts.tor = false;
    else if (a === '--label') opts.label = val().slice(0, 11);
    else if (a === '--no-label') opts.label = '';
    else if (a === '--yes' || a === '-y') opts.yes = true;
    else if (a.startsWith('--')) usage(`Unknown option ${a}`);
    else opts.target = path.resolve(a);
  }
  if (!opts.target) usage('Give the drive folder to build into.');
  for (const p of opts.platforms) if (!PLATFORMS[p]) usage(`Unknown platform ${p}`);
  return opts;
}

function selectModels(spec) {
  if (spec === 'none') return [];
  if (spec === 'default') return catalog.models.filter((m) => !m.optional);
  if (spec === 'all') return catalog.models;
  // "default,gemma4-12b-uncensored": the usual models plus extra ones.
  const ids = [...new Set(spec.split(',').map((s) => s.trim()).flatMap((id) => (id === 'default' ? catalog.models.filter((m) => !m.optional).map((m) => m.id) : [id])))];
  return ids.map((id) => catalog.models.find((m) => m.id === id) || usage(`Unknown model ${id}`));
}

// ---------- downloads ----------

const fmtGB = (b) => `${(b / 1e9).toFixed(2)} GB`;

function progressBar(label, total, startAt) {
  let done = startAt;
  let last = 0;
  const t0 = Date.now();
  const tty = process.stdout.isTTY;
  return new Transform({
    transform(chunk, _enc, cb) {
      done += chunk.length;
      const now = Date.now();
      if (now - last > (tty ? 250 : 5000)) {
        last = now;
        const pct = total ? ((done / total) * 100).toFixed(1) : '?';
        const mbps = ((done - startAt) / 1e6 / Math.max(0.001, (now - t0) / 1000)).toFixed(1);
        const line = `  ${label}: ${pct}% of ${total ? fmtGB(total) : '?'} (${mbps} MB/s)`;
        if (tty) process.stdout.write(`\r${line}   `); else console.log(line);
      }
      cb(null, chunk);
    },
    flush(cb) {
      const secs = Math.max(0.001, (Date.now() - t0) / 1000);
      const line = `  ${label}: downloaded ${fmtGB(done - startAt)} in ${Math.round(secs)} s`;
      if (tty) process.stdout.write(`\r${line}${' '.repeat(20)}\n`); else console.log(line);
      cb();
    },
  });
}

async function sha256File(file) {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

async function fetchWithRetry(url, init = {}, tries = 4) {
  let err;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow', ...init });
      if (res.ok || res.status === 206 || res.status === 404 || res.status === 416) return res;
      err = new Error(`HTTP ${res.status} for ${url}`);
    } catch (e) {
      err = e;
    }
    await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  throw err;
}

// Resumable download to dest; checks the size and the SHA-256 pinned in app/catalog.json.
// A file without a pinned checksum is not downloaded at all.
async function download(url, dest, { size, sha256, label }) {
  if (!/^[a-f0-9]{64}$/i.test(String(sha256 || ''))) throw new Error(`${label}: no pinned checksum in app/catalog.json, so it is not downloaded`);
  if (fs.existsSync(dest) && (!size || fs.statSync(dest).size === size)) {
    console.log(`  ${label}: already on the drive`);
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  let start = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (size && start > size) { fs.rmSync(part); start = 0; }
  if (!size || start < size) {
    const res = await fetchWithRetry(url, start ? { headers: { Range: `bytes=${start}-` } } : {});
    if (res.status === 404) throw new Error(`Not found: ${url}`);
    if (start && res.status !== 206) start = 0; // server ignored the range: start over
    const total = size || start + Number(res.headers.get('content-length') || 0);
    await pipeline(Readable.fromWeb(res.body), progressBar(label, total, start), fs.createWriteStream(part, { flags: start ? 'a' : 'w' }));
  }
  const got = fs.statSync(part).size;
  if (size && got !== size) throw new Error(`${label}: expected ${size} bytes, got ${got}. Run again to resume.`);
  {
    process.stdout.write(`  ${label}: checking integrity... `);
    const actual = await sha256File(part);
    if (actual !== sha256.toLowerCase()) {
      fs.rmSync(part);
      throw new Error(`${label}: checksum mismatch (file removed, run again)`);
    }
    console.log('ok');
  }
  fs.renameSync(part, dest);
}

// ---------- sources ----------

// The engine's files, from the pinned list in app/catalog.json (checksums taken when the
// release was pinned; before, they were read from GitHub's API at setup time, and the files
// were downloaded unchecked when the API couldn't be reached).
function engineAsset(tag, suffix) {
  const name = `llama-${tag}-${suffix}`;
  const pinned = (catalog.engine.files || {})[name];
  if (!pinned) throw new Error(`${name} has no pinned checksum in app/catalog.json.`);
  return { name, url: `https://github.com/${catalog.engine.repo}/releases/download/${tag}/${name}`, size: pinned.size, sha256: pinned.sha256 };
}

// revision: a commit to pin to (community repositories can change); default: main.
async function hfFileInfo(repo, revision) {
  const res = await fetchWithRetry(`https://huggingface.co/api/models/${repo}${revision ? `/revision/${revision}` : ''}?blobs=true`);
  if (!res.ok) throw new Error(`Hugging Face: cannot read ${repo} (HTTP ${res.status})`);
  const body = await res.json();
  return Object.fromEntries((body.siblings || []).map((s) => [s.rfilename, { size: s.size, sha256: s.lfs && s.lfs.sha256 }]));
}

// ---------- file helpers ----------

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

// Downloads the npm package, checks it against the integrity hash in the catalog, and
// keeps only the files the app uses. A stamp file skips it on the next run.
async function installWake(dir) {
  const w = catalog.wake;
  const stamp = path.join(dir, '.source');
  let had = '';
  try { had = fs.readFileSync(stamp, 'utf8').trim(); } catch { /* not there */ }
  if (had === `${w.npm}@${w.version}` && w.files.every((f) => fs.existsSync(path.join(dir, f)))) {
    console.log(`  ${w.name}: already on the drive`);
    return;
  }
  const url = `https://registry.npmjs.org/${w.npm}/-/${w.npm}-${w.version}.tgz`;
  process.stdout.write(`  ${w.name}: downloading... `);
  const res = await fetchWithRetry(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  // Always checked against the integrity hash pinned in the catalog.
  const [algo, want] = w.integrity.split('-');
  if (crypto.createHash(algo).update(buf).digest('base64') !== want) throw new Error(`${w.name}: checksum mismatch, run again`);
  const entries = readTgz(buf);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of w.files) {
    const e = entries.find((x) => x.name === `package/${f}`);
    if (!e) throw new Error(`${w.npm}@${w.version} has no ${f}. Update app/catalog.json.`);
    fs.writeFileSync(path.join(dir, f), e.data);
  }
  fs.writeFileSync(stamp, `${w.npm}@${w.version}\n`);
  console.log('ok');
}

// Voice recognition (app/lib/speaker.js): sherpa-onnx's native package for Node, its part for each
// chosen platform (checked against the integrity hashes pinned in the catalog), side by side so
// the package finds its platform part, plus the speaker-embedding model (SHA-256 pinned).
//   models/speaker/sherpa-onnx-node/…   models/speaker/sherpa-onnx-darwin-arm64/…   models/speaker/<model>.onnx
async function installSpeaker(dir, platforms) {
  const s = catalog.speaker;
  const want = [{ npm: s.npm, integrity: s.integrity }, ...platforms.map((p) => s.platforms[p]).filter(Boolean)];
  for (const pkg of want) {
    const to = path.join(dir, pkg.npm);
    const stamp = path.join(to, '.source');
    let had = '';
    try { had = fs.readFileSync(stamp, 'utf8').trim(); } catch { /* not there */ }
    if (had === `${pkg.npm}@${s.version}`) { console.log(`  ${pkg.npm}: already on the drive`); continue; }
    const url = `https://registry.npmjs.org/${pkg.npm}/-/${pkg.npm}-${s.version}.tgz`;
    process.stdout.write(`  ${pkg.npm}: downloading... `);
    const res = await fetchWithRetry(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const [algo, hash] = pkg.integrity.split('-');
    if (crypto.createHash(algo).update(buf).digest('base64') !== hash) throw new Error(`${pkg.npm}: checksum mismatch, run again`);
    fs.rmSync(to, { recursive: true, force: true });
    for (const e of readTgz(buf)) {
      const rel = e.name.replace(/^package\//, '');
      if (!rel || rel.split(/[\\/]/).some((x) => x === '..' || x === '') || path.isAbsolute(rel)) continue; // nothing outside its folder
      const dest = path.join(to, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, e.data);
    }
    fs.writeFileSync(stamp, `${pkg.npm}@${s.version}\n`);
    console.log('ok');
  }
  await download(s.model.url, path.join(dir, s.model.file), { size: s.model.size, sha256: s.model.sha256, label: 'voice recognition model' });
}

// The Claude connection (app/lib/cloud.js): Anthropic's SDK and the packages it loads, each
// checked against the integrity hash pinned in the catalog, as node_modules/<name>/ so they find
// each other. Type definitions, source maps and the ES-module copies aren't needed and are skipped.
async function installCloud(dir) {
  const c = catalog.cloud;
  for (const pkg of c.packages) {
    const to = path.join(dir, ...pkg.npm.split('/'));
    const stamp = path.join(to, '.source');
    let had = '';
    try { had = fs.readFileSync(stamp, 'utf8').trim(); } catch { /* not there */ }
    if (had === `${pkg.npm}@${pkg.version}`) { console.log(`  ${pkg.npm}: already on the drive`); continue; }
    const base = pkg.npm.split('/').pop();
    const url = `https://registry.npmjs.org/${pkg.npm}/-/${base}-${pkg.version}.tgz`;
    process.stdout.write(`  ${pkg.npm}: downloading... `);
    const res = await fetchWithRetry(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const [algo, hash] = pkg.integrity.split('-');
    if (crypto.createHash(algo).update(buf).digest('base64') !== hash) throw new Error(`${pkg.npm}: checksum mismatch, run again`);
    fs.rmSync(to, { recursive: true, force: true });
    for (const e of readTgz(buf)) {
      const rel = e.name.replace(/^package\//, '');
      if (!rel || rel.split(/[\\/]/).some((x) => x === '..' || x === '') || path.isAbsolute(rel)) continue; // nothing outside its folder
      if (/\.(map|d\.ts|d\.mts|d\.cts|mjs|mts|ts)$/.test(rel)) continue;
      const dest = path.join(to, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, e.data);
    }
    fs.writeFileSync(stamp, `${pkg.npm}@${pkg.version}\n`);
    console.log('ok');
  }
}

// Into an empty folder, refusing anything that would land outside it (scripts/safe-unzip.js).
async function unzipTo(zipFile, destDir) {
  fs.rmSync(destDir, { recursive: true, force: true });
  await safeUnzip(zipFile, destDir);
}

function writeText(file, text, crlf = false) {
  fs.writeFileSync(file, crlf ? text.replace(/\r?\n/g, '\r\n') : text);
}

// FAT32 drives cannot hold files of 4 GiB or more, and several models are bigger.
function fileSystemOf(root) {
  const { execFileSync } = require('child_process');
  const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    if (process.platform === 'darwin') {
      const m = run('diskutil', ['info', root]).match(/File System Personality:\s*(.+)/);
      return m ? m[1].trim() : null;
    }
    if (process.platform === 'win32') {
      const letter = path.parse(root).root.replace(/[:\\/]/g, '');
      return letter ? run('powershell.exe', ['-NoProfile', '-Command', `(Get-Volume -DriveLetter ${letter}).FileSystem`]).trim() : null;
    }
    return run('stat', ['-f', '-c', '%T', root]).trim();
  } catch {
    return null;
  }
}

function clearQuarantine(paths) {
  if (process.platform !== 'darwin') return;
  try {
    require('child_process').execFileSync('xattr', ['-cr', ...paths], { stdio: 'ignore' });
  } catch { /* not critical */ }
}

function ask(question) {
  return new Promise((resolve) => {
    process.stdout.write(question);
    process.stdin.resume();
    process.stdin.once('data', (d) => { process.stdin.pause(); resolve(String(d).trim().toLowerCase()); });
  });
}

// ---------- main ----------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const models = selectModels(opts.models);
  const root = opts.target;
  if (!fs.existsSync(root)) throw new Error(`${root} does not exist. Plug in the drive and give its path.`);

  const needGB = models.reduce((n, m) => n + m.sizeGB, 0) + opts.platforms.reduce((n, p) => n + RUNTIME_GB[p], 0) + (opts.voice ? catalog.voice.sizeGB : 0)
    + (opts.stt ? catalog.stt.sizeGB + (opts.sttAccurate ? catalog.sttAccurate.sizeGB : 0) : 0);
  let freeGB = null;
  try { const s = fs.statfsSync(root); freeGB = (s.bavail * s.bsize) / 1e9; } catch { /* unknown */ }
  console.log(`\nAeva drive builder`);
  console.log(`  Drive folder: ${root}`);
  console.log(`  Platforms:    ${opts.platforms.join(', ')}`);
  console.log(`  Models:       ${models.map((m) => `${m.name} (${m.sizeGB} GB)`).join(', ') || 'none'}`);
  console.log(`  Voice:        ${opts.voice ? `${catalog.voice.name} (${catalog.voice.sizeGB} GB)` : 'computer\'s own voice only'}`);
  console.log(`  Speech:       ${opts.stt ? `${catalog.stt.name}${opts.sttAccurate ? ` + ${catalog.sttAccurate.name}` : ''}` : 'none'}`);
  console.log(`  Engine:       llama.cpp ${opts.engineTag}, Electron ${catalog.electron}`);
  console.log(`  Space needed: up to ${needGB.toFixed(1)} GB${freeGB != null ? `, free: ${freeGB.toFixed(1)} GB` : ''}`);
  if (freeGB != null && freeGB < needGB) console.log('  Warning: the drive may not have enough free space (files already on it are skipped).');
  const fsType = fileSystemOf(root);
  if (fsType) console.log(`  Format:       ${fsType}`);
  const big = models.filter((m) => m.sizeGB > 4.29);
  if (fsType && /fat/i.test(fsType) && !/exfat/i.test(fsType) && big.length) {
    throw new Error(`The drive is formatted as ${fsType}, which cannot store files over 4 GB (${big.map((m) => m.name).join(', ')} need that).
Reformat it as exFAT. This ERASES everything on the drive:
  Mac:     Disk Utility > select the USB drive > Erase > Format: ExFAT, Scheme: GUID Partition Map
  Windows: File Explorer > right-click the drive > Format > File system: exFAT
Or use only the smaller models:  --models gemma4-e2b,qwen3vl-2b`);
  }
  if (!opts.yes && process.stdin.isTTY) {
    if (!['y', 'yes'].includes(await ask('\nContinue? [y/N] '))) return;
  }

  // 1. Layout, app, launchers, marker. Everything but the launchers, the vault and
  // READ ME goes in one hidden folder, so it isn't deleted by accident.
  console.log('\n[1/3] Copying the app');
  const { moved, removed } = layout.migrateLayout(root);
  if (moved.length) console.log(`  Moved ${moved.join(', ')} into "${layout.SYSTEM}"`);
  if (removed.length) console.log(`  Replaced the old launchers (${removed.join(', ')})`);
  const sys = path.join(root, layout.SYSTEM);
  fs.rmSync(path.join(sys, 'app'), { recursive: true, force: true });
  copyDir(APP_DIR, path.join(sys, 'app'));
  const { app: macApp, exe: winExe } = layout.writeLaunchers(root, REPO_ROOT);
  if (process.platform === 'darwin') {
    console.log(layout.buildMacApplet(root, REPO_ROOT)
      ? '  Mac launcher: built on this Mac'
      : '  Mac launcher: could not be built on this Mac; using the script version');
  }
  writeText(path.join(root, '.portable-ai'), `${JSON.stringify({ app: 'portable-ai', version: 2, layout: layout.SYSTEM }, null, 2)}\n`);
  // Files copied from a downloaded zip carry macOS's quarantine flag, which would block the launcher.
  clearQuarantine([path.join(sys, 'app'), path.join(sys, 'launchers'), macApp, winExe, path.join(root, 'READ ME.txt')]);
  for (const d of ['models', 'data']) fs.mkdirSync(path.join(sys, d), { recursive: true });

  // 2. Runtimes
  console.log('\n[2/3] Downloading the app runtime and AI engine');
  const runtime = path.join(sys, 'runtime');
  const tmp = path.join(runtime, '.downloads');
  fs.mkdirSync(tmp, { recursive: true });
  for (const key of opts.platforms) {
    const p = PLATFORMS[key];
    const dir = path.join(runtime, key);
    fs.mkdirSync(dir, { recursive: true });
    console.log(` ${key}`);
    const ezip = `electron-v${catalog.electron}-${p.electron}.zip`;
    const ezipPath = path.join(p.unpack ? tmp : dir, p.unpack ? ezip : 'electron.zip');
    let unpacked = '';
    try { unpacked = fs.readFileSync(path.join(dir, 'electron', 'version'), 'utf8').trim(); } catch { /* not there */ }
    if (p.unpack && unpacked === catalog.electron) {
      console.log(`  Electron ${p.electron}: already on the drive`);
    } else {
      const pinned = catalog.electronFiles[ezip] || {};
      await download(`https://github.com/electron/electron/releases/download/v${catalog.electron}/${ezip}`, ezipPath,
        { sha256: pinned.sha256, size: pinned.size, label: `Electron ${p.electron}` });
      if (p.unpack) await unzipTo(ezipPath, path.join(dir, 'electron'));
    }

    for (const [name, suffix] of Object.entries(p.engines)) {
      const a = engineAsset(opts.engineTag, suffix);
      if (a.name.endsWith('.zip')) {
        // Unpacked engines remember which download they came from, so a re-run skips them.
        const stamp = path.join(dir, name, '.source');
        let had = '';
        try { had = fs.readFileSync(stamp, 'utf8').trim(); } catch { /* not there */ }
        if (had === `${a.name} ${a.sha256}`) {
          console.log(`  ${a.name}: already on the drive`);
          continue;
        }
        const zipPath = path.join(tmp, a.name);
        await download(a.url, zipPath, { size: a.size, sha256: a.sha256, label: a.name });
        await unzipTo(zipPath, path.join(dir, name));
        writeText(stamp, `${a.name} ${a.sha256}\n`);
      } else {
        await download(a.url, path.join(dir, `${name}.tar.gz`), { size: a.size, sha256: a.sha256, label: a.name });
      }
    }
  }
  // Tor, to hide the computer's IP address when Aeva searches (lib/tor.js). Only the Tor
  // program and its libraries are kept (about 9-11 MB a platform), checked against the
  // pinned SHA-256, like every other download.
  if (opts.tor) {
    for (const key of opts.platforms) {
      const t = catalog.tor.files[key];
      if (!t) continue;
      const dir = path.join(runtime, key, 'tor');
      const stamp = path.join(dir, '.source');
      let had = '';
      try { had = fs.readFileSync(stamp, 'utf8').trim(); } catch { /* not there */ }
      if (had === `${t.file} ${t.sha256}`) { console.log(`  Tor ${catalog.tor.version} (${key}): already on the drive`); continue; }
      const tgz = path.join(tmp, t.file);
      let lastErr = null;
      for (const base of catalog.tor.urls) {
        try { await download(`${base}${t.file}`, tgz, { sha256: t.sha256, label: `Tor ${catalog.tor.version} (${key})` }); lastErr = null; break; } catch (e) { lastErr = e; }
      }
      if (lastErr) throw lastErr;
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const files = readTgz(fs.readFileSync(tgz)).filter((f) => /^(\.\/)?tor\/(tor(\.exe)?|lib[^/]+)$/.test(f.name));
      for (const f of files) fs.writeFileSync(path.join(dir, path.basename(f.name)), f.data, { mode: 0o755 });
      if (!files.some((f) => /\/tor(\.exe)?$/.test(f.name))) throw new Error(`Tor (${key}): the download has no tor program`);
      writeText(stamp, `${t.file} ${t.sha256}\n`);
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  writeText(path.join(runtime, 'VERSION'), `electron-${catalog.electron}_llama-${opts.engineTag}\n`);

  // 3. Models
  console.log('\n[3/3] Downloading models');
  for (const m of [...models, ...(opts.voice ? [catalog.voice] : []), ...(opts.embed ? [catalog.embed] : [])]) {
    // mmprojRepo: the vision file comes from another repository (the official one).
    // Each file comes from a pinned commit of its repository and must match the SHA-256 in
    // the catalog (Hugging Face's own figure is no longer used: a repository can change).
    const parts = [{ repo: m.repo, revision: m.revision, file: m.file }];
    // mmprojAs: saved under its own name (a repository's "mmproj-F16.gguf" is too generic).
    if (m.mmproj) parts.push(m.mmprojRepo ? { repo: m.mmprojRepo, revision: m.mmprojRevision, file: m.mmproj, as: m.mmprojAs } : { repo: m.repo, revision: m.revision, file: m.mmproj, as: m.mmprojAs });
    for (const { repo, revision, file, as } of parts) {
      if (!revision) throw new Error(`${repo}: no pinned commit in app/catalog.json`);
      const info = await hfFileInfo(repo, revision);
      const meta = info[file];
      if (!meta) throw new Error(`${repo} has no ${file} at ${revision}. Update app/catalog.json.`);
      await download(`https://huggingface.co/${repo}/resolve/${revision}/${encodeURIComponent(file)}`, path.join(sys, 'models', as || file),
        { size: meta.size, sha256: m.sha256 && m.sha256[file], label: as || file });
    }
  }

  // The wake word ("Aeva"): sherpa-onnx's WebAssembly runtime, from its npm package.
  // Wake word and speech-to-text share sherpa-onnx's runtime.
  if (opts.wake || opts.stt) await installWake(path.join(sys, 'models', 'wake'));
  // Voice recognition: answering only the owner's voice (Settings → Voice).
  if (opts.speaker) await installSpeaker(path.join(sys, 'models', 'speaker'), opts.platforms);
  // Online AI (Settings → Online AI): Anthropic's SDK for Claude, loaded from the drive.
  if (opts.cloud) await installCloud(path.join(sys, 'models', 'cloud', 'node_modules'));
  // Speech-to-text: Moonshine tiny (fast) and Parakeet (accurate; not with --stt-fast-only).
  if (opts.stt) {
    for (const s of [catalog.stt, opts.sttAccurate ? catalog.sttAccurate : null].filter(Boolean)) {
      const info = await hfFileInfo(s.repo, s.revision);
      for (const file of s.files) {
        const meta = info[file];
        if (!meta) throw new Error(`${s.repo} has no ${file} at ${s.revision}. Update app/catalog.json.`);
        await download(`https://huggingface.co/${s.repo}/resolve/${s.revision}/${encodeURIComponent(file)}`, path.join(sys, 'models', s.folder || 'stt', file),
          { size: meta.size, sha256: s.sha256[file], label: `speech-to-text ${s.folder ? 'accurate ' : ''}${file}` });
      }
    }
  }

  // The Mac's own speech recognition (app/lib/macspeech.js): its helper is built here when Apple's
  // Command Line Tools are installed; otherwise Settings → Voice offers to set it up later.
  if (process.platform === 'darwin') {
    const { MacSpeech } = require(path.join(APP_DIR, 'lib', 'macspeech.js'));
    const ms = new MacSpeech({ dir: path.join(root, layout.SYSTEM, 'data', 'apple-speech') });
    if (await ms.canBuild()) {
      const r = await ms.build();
      console.log(r.ok ? '  Mac speech recognition helper: built' : `  Mac speech recognition helper: ${r.message}`);
    } else {
      console.log('  Mac speech recognition helper: not built (needs Apple\'s Command Line Tools); Settings → Voice can set it up later');
    }
  }

  // 4. Tidy up: hide the system folder, then name the drive (last: on a Mac its path changes).
  const hidden = layout.hideSystem(root);
  let where = root;
  if (opts.label) {
    const renamed = layout.renameVolume(root, opts.label);
    if (renamed) where = renamed;
    else if (process.platform !== 'linux') console.log(`  Could not rename the drive to "${opts.label}". Rename it yourself: Finder or File Explorer > right-click the drive > Rename.`);
  }

  console.log(`\nDone. The drive is ready${where !== root ? ` and is now called "${path.basename(where)}"` : ''}.
  Mac:      double-click "Aeva (Mac)"
  Windows:  double-click "Aeva (Windows)"
  Linux:    bash "${layout.SYSTEM}/launchers/start-linux.sh"
  ${hidden ? `The "${layout.SYSTEM}" folder is hidden so it isn't deleted by accident.` : `Keep the "${layout.SYSTEM}" folder: Aeva needs it.`}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`\nError: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { installSpeaker, installCloud }; // for checks of the voice-recognition and Claude downloads
