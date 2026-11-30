'use strict';
// Tailscale from the drive: starts and watches aeva-tailnet (see tailnet/main.go), which
// joins the user's tailnet as its own device and serves https://<name>.ts.net for the
// phone server. Nothing is installed on the computer.
//
// The device's keys and HTTPS certificate are kept in one file on the drive, encrypted
// with a key derived from the vault, so the drive alone is no way into the tailnet. It
// therefore starts only after the vault is unlocked. The key goes to the helper on its
// standard input, never on the command line. Closing that input stops the helper.
//
// On macOS the helper is copied to a temporary folder first: programs run straight from
// a USB drive can be refused. On Windows and Linux it runs from the drive.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

function helperPath(binDir, platformKey) {
  const name = platformKey.startsWith('win') ? 'aeva-tailnet.exe' : 'aeva-tailnet';
  return path.join(binDir, platformKey, name);
}

// A copy outside the drive (macOS), named after its content so a new version is copied again.
function runnableCopy(file, { platform = process.platform, tmp = os.tmpdir() } = {}) {
  if (platform !== 'darwin') return file;
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 12);
  const dir = path.join(tmp, `aeva-tailnet-bin-${hash}`);
  const dest = path.join(dir, path.basename(file));
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.copyFileSync(file, `${dest}.tmp`);
    fs.chmodSync(`${dest}.tmp`, 0o755);
    fs.renameSync(`${dest}.tmp`, dest);
  }
  return dest;
}

const SIGN_IN = /^https:\/\/login\.tailscale\.com\/a\/[A-Za-z0-9]+$/;
// Tailscale gives its devices addresses in 100.64.0.0/10.
const TAILSCALE_IP = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/;

class TailnetHelper extends EventEmitter {
  // binDir: app/bin; statePath: the encrypted file on the drive.
  constructor({ binDir, platformKey, statePath, log = () => {}, spawnFn = spawn, platform = process.platform, extraArgs = [] }) {
    super();
    Object.assign(this, { binDir, platformKey, statePath, log, spawnFn, platform, extraArgs });
    this.proc = null;
    this.status = { running: false };
  }

  get available() { return fs.existsSync(helperPath(this.binDir, this.platformKey)); }
  get running() { return Boolean(this.proc); }

  // key: 32 bytes from vault.deriveKey('tailnet'). port: the phone server's port.
  start({ key, port, name = 'aeva' }) {
    if (this.proc) return;
    if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Bad key.');
    if (!/^[a-z0-9-]{1,40}$/.test(name)) throw new Error('Bad device name.');
    const exe = runnableCopy(helperPath(this.binDir, this.platformKey), { platform: this.platform });
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    const args = ['--state', this.statePath, '--name', name, '--to', `http://127.0.0.1:${Math.floor(port)}`, ...this.extraArgs];
    const proc = this.spawnFn(exe, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc = proc;
    this.status = { running: true, state: 'Starting' };
    this.emit('status', this.status);
    proc.stdin.on('error', () => {});
    proc.stdin.write(`${key.toString('hex')}\n`);
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) this.onLine(line);
      }
    });
    proc.stderr.on('data', () => {}); // Tailscale's own logs are not kept
    proc.on('exit', (code) => {
      if (this.proc !== proc) return;
      this.proc = null;
      const error = this.status.error || (code ? `The Tailscale helper stopped (code ${code}).` : '');
      this.status = { running: false, ...(error ? { error } : {}) };
      this.log(`[tailnet] stopped${error ? `: ${error}` : ''}`);
      this.emit('status', this.status);
    });
    proc.on('error', (err) => {
      this.status = { running: false, error: err.message };
      this.emit('status', this.status);
    });
  }

  onLine(line) {
    let ev;
    try { ev = JSON.parse(line); } catch { return; }
    if (ev.event === 'error') {
      this.status = { ...this.status, error: String(ev.message || 'error').slice(0, 300) };
    } else if (ev.event === 'status') {
      const name = /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/i.test(ev.name || '') ? ev.name.toLowerCase() : '';
      this.status = {
        running: true,
        state: String(ev.state || ''),
        // Only Tailscale's own sign-in page is passed on, to be opened in the browser.
        signIn: SIGN_IN.test(ev.authURL || '') ? ev.authURL : '',
        name,
        https: Boolean(ev.https),
        problem: ['magicdns-off', 'https-off'].includes(ev.problem) ? ev.problem : (ev.problem ? 'other' : ''),
        problemText: ev.problem && !['magicdns-off', 'https-off'].includes(ev.problem) ? String(ev.problem).slice(0, 200) : '',
      };
      this.status.ip = TAILSCALE_IP.test(ev.ip || '') ? ev.ip : '';
      // HTTPS when the tailnet has MagicDNS and HTTPS certificates on; otherwise the plain
      // address, which needs no tailnet setting (WireGuard encrypts it; no phone microphone).
      this.status.secure = this.status.state === 'Running' && Boolean(name) && this.status.https && !this.status.problem;
      this.status.ready = this.status.secure || (this.status.state === 'Running' && Boolean(this.status.ip));
      this.status.url = this.status.secure ? `https://${name}` : this.status.ready ? `http://${this.status.ip}` : '';
    } else return;
    this.emit('status', this.status);
  }

  stop() {
    const p = this.proc;
    if (!p) return;
    try { p.stdin.end(); } catch { /* already closed */ }
    setTimeout(() => { if (this.proc === p) { try { p.kill(); } catch { /* gone */ } } }, 5000).unref();
  }
}

module.exports = { TailnetHelper, helperPath, runnableCopy, SIGN_IN, TAILSCALE_IP };
