'use strict';
// Tor from the drive: hides the computer's IP address from the sites Aeva searches and
// reads, and from the weather service. Starts the tor program from Aeva System/runtime/
// <platform>/tor/ (put there by the setup, Tor 16.0.3) as a client only, with a SOCKS port
// on 127.0.0.1 that only this computer can reach. main.js sends those requests through it
// (an Electron session with a socks5 proxy: host names are resolved by Tor, so DNS doesn't
// show the IP either).
//
// Nothing is kept on the computer: tor's working folder is a new temporary folder each
// start, removed on stop. On macOS and Linux the program runs from a copy in the temporary
// folder (programs on an exFAT drive may not be runnable or may be refused).
//
// If Tor isn't ready, main.js refuses those requests instead of sending them directly.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const EventEmitter = require('events');

const READY_TIMEOUT_MS = 3 * 60 * 1000;   // first start: Tor downloads its directory
const MAX_RESTARTS = 3;

function torProgram(dir, platform = process.platform) {
  return path.join(dir, platform === 'win32' ? 'tor.exe' : 'tor');
}

// macOS: sign the copies again on this Mac (ad hoc, as the launcher does for the AI engine).
// The tor program in Tor's 16.0.3 macOS download has a broken signature: its first page was
// changed after it was signed, so Apple Silicon Macs kill it at once (SIGKILL, no message).
// Re-signing makes the signature match the file. The quarantine flag is cleared too.
function signForMac(files) {
  const { execFileSync } = require('child_process');
  try { execFileSync('/usr/bin/xattr', ['-c', ...files], { stdio: 'ignore' }); } catch { /* no flags to clear */ }
  try {
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', ...files], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    const why = String((err.stderr && err.stderr.toString()) || err.message).trim().split('\n').pop();
    throw new Error(`macOS could not sign the Tor program (${why})`);
  }
}

// A runnable copy of the tor folder outside the drive, named after the program's content.
// On macOS the name also says it is signed, so copies made before signing are made again.
function runnableCopy(dir, { platform = process.platform, tmp = os.tmpdir(), sign = signForMac } = {}) {
  if (platform === 'win32') return dir;
  const hash = crypto.createHash('sha256').update(fs.readFileSync(torProgram(dir, platform))).digest('hex').slice(0, 12);
  const dest = path.join(tmp, `aeva-tor-bin-${hash}${platform === 'darwin' ? '-signed' : ''}`);
  if (!fs.existsSync(path.join(dest, '.complete'))) {
    fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
    const copied = [];
    for (const f of fs.readdirSync(dir)) {
      if (f.startsWith('.')) continue;
      fs.copyFileSync(path.join(dir, f), path.join(dest, f));
      fs.chmodSync(path.join(dest, f), 0o755);
      copied.push(path.join(dest, f));
    }
    // The libraries first, then the program that loads them.
    if (platform === 'darwin') sign([...copied.filter((f) => f.endsWith('.dylib')), ...copied.filter((f) => !f.endsWith('.dylib'))]);
    fs.writeFileSync(path.join(dest, '.complete'), '');
  }
  return dest;
}

// The settings Tor starts with: a client only, nothing written outside the temporary folder.
function torArgs({ dataDir, torrc, pid = process.pid }) {
  return [
    '--defaults-torrc', torrc, '-f', torrc,            // empty: ignore any torrc on the computer
    '--SocksPort', '127.0.0.1:auto',
    '--DataDirectory', dataDir,
    '--ClientOnly', '1',
    '--AvoidDiskWrites', '1',
    '--Log', 'notice stdout',
    '--__OwningControllerProcess', String(pid),        // Tor ends if Aeva ends
  ];
}

class Tor extends EventEmitter {
  // dir: Aeva System/runtime/<platform>/tor
  constructor({ dir, log = () => {}, spawnFn = spawn, platform = process.platform, tmp = os.tmpdir(), readyTimeoutMs = READY_TIMEOUT_MS, sign = null }) {
    super();
    Object.assign(this, { dir, log, spawnFn, platform, tmp, readyTimeoutMs, sign });
    this.proc = null;
    this.dataDir = null;
    this.restarts = 0;
    this.wanted = false;
    this.status = { state: 'off', progress: 0, port: null, error: '' };
  }

  get available() { return Boolean(this.dir) && fs.existsSync(torProgram(this.dir, this.platform)); }
  get ready() { return this.status.state === 'ready' && Boolean(this.status.port); }

  set(patch) {
    this.status = { ...this.status, ...patch };
    this.emit('status', this.status);
  }

  start() {
    this.wanted = true;
    if (this.proc) return;
    if (!this.available) { this.set({ state: 'missing', error: 'Tor is not on this drive. Run the drive setup again to add it.' }); return; }
    let bin;
    try {
      bin = runnableCopy(this.dir, { platform: this.platform, tmp: this.tmp, ...(this.sign ? { sign: this.sign } : {}) });
      this.dataDir = fs.mkdtempSync(path.join(this.tmp, 'aeva-tor-data-'));
      fs.chmodSync(this.dataDir, 0o700);
    } catch (err) {
      this.set({ state: 'error', error: `Tor could not be prepared: ${err.message}` });
      return;
    }
    const torrc = path.join(this.dataDir, 'torrc');
    fs.writeFileSync(torrc, '');
    this.logged = 0;
    this.set({ state: 'starting', progress: 0, port: null, error: '' });
    this.log('[tor] starting');
    const proc = this.spawnFn(torProgram(bin, this.platform), torArgs({ dataDir: this.dataDir, torrc }), {
      cwd: bin, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      // Linux: the libraries next to the program.
      env: this.platform === 'linux' ? { ...process.env, LD_LIBRARY_PATH: bin } : process.env,
    });
    this.proc = proc;
    let buf = '';
    const onLine = (line) => {
      const port = line.match(/Socks listener listening on port (\d+)/i) || line.match(/Opened Socks listener (?:connection \(ready\) )?on 127\.0\.0\.1:(\d+)/i);
      if (port) this.set({ port: Number(port[1]) });
      const boot = line.match(/Bootstrapped (\d+)%/);
      if (boot) {
        const progress = Number(boot[1]);
        this.set({ progress });
        if (progress === 100 && this.status.port) {
          clearTimeout(this.timer);
          this.restarts = 0;
          this.set({ state: 'ready', error: '' });
          this.log(`[tor] ready on port ${this.status.port}`);
        }
      }
      if (/\[err\]/.test(line)) this.lastError = line.replace(/^.*\[err\]\s*/, '').slice(0, 200);
      // Tor's warnings and errors go to the log (at most 30 per start), for finding problems.
      if (/\[(warn|err)\]/.test(line) && (this.logged = (this.logged || 0) + 1) <= 30) this.log(`[tor] ${line.replace(/^.*?\[(warn|err)\]/, '$1:').slice(0, 300)}`);
    };
    const feed = (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); }
    };
    proc.stdout.on('data', feed);
    proc.stderr.on('data', feed);
    this.timer = setTimeout(() => {
      if (this.status.state !== 'starting') return;
      this.log('[tor] did not connect in time');
      this.set({ state: 'error', error: 'Tor could not connect. Check the internet connection; some networks block Tor.' });
      this.kill();
    }, this.readyTimeoutMs);
    proc.on('error', (err) => {
      this.set({ state: 'error', error: `Tor could not start: ${err.message}` });
    });
    proc.on('exit', (code, signal) => {
      clearTimeout(this.timer);
      if (this.proc === proc) this.proc = null;
      this.cleanup();
      const was = this.status.state;
      // Killed by the system rather than ending by itself: say so.
      const how = signal
        ? (signal === 'SIGKILL' && this.platform === 'darwin' ? 'macOS stopped it (SIGKILL), usually because it refused the program\'s signature' : `stopped by signal ${signal}`)
        : `exit code ${code}`;
      if (was !== 'error') this.set({ state: this.wanted ? 'error' : 'off', port: null, error: this.wanted ? `Tor stopped (${this.lastError || how}).` : '' });
      else this.set({ port: null });
      this.log(`[tor] stopped (${signal ? `signal ${signal}` : `exit ${code}`})`);
      // Unexpected stop: try again a few times, waiting longer each time.
      if (this.wanted && this.restarts < MAX_RESTARTS) {
        this.restarts++;
        setTimeout(() => { if (this.wanted && !this.proc) this.start(); }, 2000 * this.restarts).unref?.();
      }
    });
  }

  kill() {
    if (this.proc) { try { this.proc.kill(); } catch { /* gone */ } }
  }

  stop() {
    this.wanted = false;
    clearTimeout(this.timer);
    this.kill();
    if (!this.proc) { this.cleanup(); this.set({ state: 'off', progress: 0, port: null, error: '' }); }
  }

  cleanup() {
    if (this.dataDir) { try { fs.rmSync(this.dataDir, { recursive: true, force: true }); } catch { /* best effort */ } }
    this.dataDir = null;
  }
}

module.exports = { Tor, torArgs, torProgram, runnableCopy };
