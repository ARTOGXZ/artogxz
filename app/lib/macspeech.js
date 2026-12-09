'use strict';
// The Mac's own speech recognition (the engine behind Dictation), as a choice for writing down
// what the user says (Settings → Voice → Speech-to-text → "Apple (this Mac)"). On this Mac only:
// the helper refuses languages the Mac can't recognise on the device, so recordings never go to
// Apple's servers.
//
// It needs a small helper app, "Aeva Speech" (app/native/mac-speech), built on the user's Mac
// with Apple's Command Line Tools (swiftc), because it uses Apple's Speech framework and macOS
// asks for Speech Recognition permission for it. build() makes it (from Settings, or the drive
// setup); it is kept on the drive in Aeva System/data. Each recording: a 16 kHz WAV file, the
// helper started with `open` (so macOS treats it as its own app), and its JSON answer read back.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const APP_NAME = 'Aeva Speech.app';
const EXE = 'AevaSpeech';

function defaultRun(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 60000, maxBuffer: 4 << 20, ...opts }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

// 16-bit mono WAV from 16 kHz float samples.
function wav(samples, rate = 16000) {
  const n = samples.length;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return b;
}

class MacSpeech {
  // dir: where the helper app is kept (the drive). srcDir: app/native/mac-speech.
  constructor({ dir, srcDir = path.join(__dirname, '..', 'native', 'mac-speech'), platform = process.platform, run = defaultRun, tmpDir = os.tmpdir(), log = () => {} }) {
    Object.assign(this, { dir, srcDir, platform, run, tmpDir, log });
    this.error = null;
    this.building = null;
  }

  get appPath() { return path.join(this.dir, APP_NAME); }
  get installed() { return this.platform === 'darwin' && fs.existsSync(path.join(this.appPath, 'Contents', 'MacOS', EXE)); }

  state() {
    return { supported: this.platform === 'darwin', installed: this.installed, building: Boolean(this.building), error: this.error };
  }

  // Whether Apple's Command Line Tools (swiftc) are on this Mac.
  async canBuild() {
    if (this.platform !== 'darwin') return false;
    const r = await this.run('xcrun', ['--find', 'swiftc'], { timeout: 15000 });
    return r.code === 0 && Boolean(r.stdout.trim());
  }

  // Builds the helper app. Returns { ok, message }. Built in a folder on the Mac's own disk
  // (code signing doesn't work on exFAT), then copied to the drive.
  build() {
    if (this.building) return this.building;
    this.building = this.buildNow().finally(() => { this.building = null; });
    return this.building;
  }

  async buildNow() {
    if (this.platform !== 'darwin') return { ok: false, message: 'Only on a Mac.' };
    if (!(await this.canBuild())) {
      // Opens Apple's installer for the Command Line Tools (free, from Apple); the user agrees there.
      await this.run('xcode-select', ['--install'], { timeout: 15000 });
      this.error = 'Apple\'s Command Line Tools are needed to set this up';
      return { ok: false, needsTools: true, message: 'This needs Apple\'s free Command Line Tools. macOS should now show an installer (about 10 minutes): install them, then press Set up again.' };
    }
    const work = fs.mkdtempSync(path.join(this.tmpDir, 'aeva-speech-'));
    try {
      const app = path.join(work, APP_NAME);
      const macos = path.join(app, 'Contents', 'MacOS');
      fs.mkdirSync(macos, { recursive: true });
      fs.copyFileSync(path.join(this.srcDir, 'Info.plist'), path.join(app, 'Contents', 'Info.plist'));
      const exe = path.join(macos, EXE);
      const c = await this.run('xcrun', ['swiftc', '-O', '-swift-version', '5', '-o', exe, path.join(this.srcDir, 'AevaSpeech.swift'), '-framework', 'Speech', '-framework', 'Foundation'], { timeout: 10 * 60 * 1000 });
      if (c.code !== 0 || !fs.existsSync(exe)) throw new Error(`it didn't compile: ${(c.stderr || c.stdout).trim().split('\n').slice(-3).join(' ').slice(0, 300)}`);
      const s = await this.run('codesign', ['--force', '--sign', '-', app], { timeout: 60000 });
      if (s.code !== 0) throw new Error(`it couldn't be signed: ${s.stderr.trim().slice(0, 200)}`);
      fs.mkdirSync(this.dir, { recursive: true });
      fs.rmSync(this.appPath, { recursive: true, force: true });
      const d = await this.run('ditto', ['--norsrc', '--noextattr', app, this.appPath], { timeout: 60000 });
      if (d.code !== 0) throw new Error(`it couldn't be copied to the drive: ${d.stderr.trim().slice(0, 200)}`);
      this.error = null;
      this.log('[speech] the Mac\'s speech recognition helper was built');
      return { ok: true, message: 'Set up. The first time it writes something down, macOS asks to allow Speech Recognition for "Aeva Speech".' };
    } catch (err) {
      this.error = err.message;
      this.log(`[speech] the helper was not built: ${err.message}`);
      return { ok: false, message: `Couldn't set it up: ${err.message}` };
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  // samples: 16 kHz mono Float32Array. Resolves with the text ('' for no words).
  async transcribe(samples, { locale = '' } = {}) {
    if (!this.installed) throw new Error('the Mac\'s speech recognition isn\'t set up (Settings → Voice)');
    const work = fs.mkdtempSync(path.join(this.tmpDir, 'aeva-said-'));
    const input = path.join(work, 'said.wav');
    const output = path.join(work, 'said.json');
    try {
      fs.writeFileSync(input, wav(samples));
      // -W: wait for it to end; -n: a new copy each time; -g, -j: in the background, hidden.
      const r = await this.run('open', ['-W', '-n', '-g', '-j', '-a', this.appPath, '--args', input, output, locale], { timeout: 50000 });
      let out = null;
      try { out = JSON.parse(fs.readFileSync(output, 'utf8')); } catch { out = null; }
      if (!out) throw new Error(`the Mac's speech recognition gave no answer${r.code ? ` (${(r.stderr || '').trim().slice(0, 160) || `code ${r.code}`})` : ''}; if macOS asked about Speech Recognition, allow it and try again`);
      if (out.error) throw new Error(out.error);
      this.error = null;
      return String(out.text || '').trim();
    } catch (err) {
      this.error = err.message;
      throw err;
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
}

module.exports = { MacSpeech, wav, APP_NAME };
