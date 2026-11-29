'use strict';
// Tailscale: lets the user's own phones reach Aeva from anywhere, privately.
//
// Tailscale (a separate app the user installs on the computer and the phones, signed in
// with the same account) makes an encrypted private network between them. "Tailscale
// Serve" then gives Aeva an HTTPS address on that network, for example
// https://mac-mini.tail1234.ts.net, that only the user's own devices can open. HTTPS also
// lets phone browsers use the microphone. Tailscale Funnel (public internet access) is
// never used.
//
// Aeva only runs the user's installed Tailscale command: "status --json" to read the
// state, "serve --bg <local address>" to turn the address on, and "serve --https=443 off"
// to turn it off. Phones still have to pair with a code (lib/remote.js).

const fs = require('fs');

const CANDIDATES = {
  darwin: ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'],
  win32: ['C:\\Program Files\\Tailscale\\tailscale.exe', 'C:\\Program Files (x86)\\Tailscale\\tailscale.exe'],
  linux: ['/usr/bin/tailscale', '/usr/sbin/tailscale', '/usr/local/bin/tailscale'],
};

function findCli({ platform = process.platform, exists = fs.existsSync, env = process.env } = {}) {
  if (env.PORTABLE_AI_TAILSCALE) return env.PORTABLE_AI_TAILSCALE; // tests: a stand-in
  return (CANDIDATES[platform] || []).find((p) => exists(p)) || null;
}

const trimDot = (s) => String(s || '').replace(/\.$/, '').toLowerCase();

// `tailscale status --json` -> what Aeva needs.
function parseStatus(json) {
  const s = typeof json === 'string' ? JSON.parse(json) : json;
  const self = s.Self || {};
  const name = trimDot(self.DNSName);
  return {
    state: s.BackendState || 'Unknown', // Running, NeedsLogin, Stopped, …
    running: s.BackendState === 'Running',
    name, // mac-mini.tail1234.ts.net
    ips: (self.TailscaleIPs || []).filter((ip) => /^100\./.test(ip)),
    https: (s.CertDomains || []).map(trimDot).includes(name) && Boolean(name),
  };
}

// `tailscale serve status --json` -> whether https://name/ is sent to this port.
function servesPort(json, port) {
  let cfg;
  try { cfg = typeof json === 'string' ? JSON.parse(json || '{}') : json || {}; } catch { return false; }
  for (const site of Object.values(cfg.Web || {})) {
    const root = site && site.Handlers && site.Handlers['/'];
    if (root && root.Proxy && new RegExp(`^(https?://)?(127\\.0\\.0\\.1|localhost):${port}/?$`).test(root.Proxy)) return true;
  }
  return false;
}

// A name Tailscale gives a device: one label, the tailnet's label, then ts.net.
const isTailnetName = (host) => /^[a-z0-9-]{1,63}\.[a-z0-9-]{1,63}\.ts\.net$/i.test(String(host || ''));

class Tailscale {
  constructor({ run, platform = process.platform, exists = fs.existsSync, env = process.env, log = () => {} }) {
    Object.assign(this, { run, platform, exists, env, log });
  }

  get cli() { return findCli({ platform: this.platform, exists: this.exists, env: this.env }); }

  // { installed, running, name, ips, https, serving, url, problem }
  async status(port) {
    const cli = this.cli;
    if (!cli) return { installed: false };
    const r = await this.run(cli, ['status', '--json'], { timeout: 8000 });
    let st;
    try {
      st = parseStatus(r.stdout);
    } catch {
      return { installed: true, running: false, problem: (r.stderr || r.stdout || 'Tailscale did not answer.').trim().split('\n')[0].slice(0, 200) };
    }
    const out = { installed: true, ...st, serving: false, url: '' };
    if (st.running && st.https && port) {
      const s = await this.run(cli, ['serve', 'status', '--json'], { timeout: 8000 });
      out.serving = s.code === 0 && servesPort(s.stdout, port);
      if (out.serving) out.url = `https://${st.name}`;
    }
    return out;
  }

  // Turns on https://<name> -> http://127.0.0.1:<port>, inside the tailnet only.
  async serve(port) {
    const cli = this.cli;
    if (!cli) throw new Error('Tailscale is not installed on this computer.');
    const p = Math.floor(Number(port));
    if (!(p > 0 && p < 65536)) throw new Error('Bad port.');
    const r = await this.run(cli, ['serve', '--bg', `http://127.0.0.1:${p}`], { timeout: 20000 });
    if (r.code !== 0) throw new Error(cleanError(r));
    this.log(`[tailscale] serving port ${p}`);
  }

  async unserve() {
    const cli = this.cli;
    if (!cli) return;
    const r = await this.run(cli, ['serve', '--https=443', 'off'], { timeout: 20000 });
    if (r.code !== 0 && !/not found|no serve config|nothing/i.test(`${r.stderr}${r.stdout}`)) throw new Error(cleanError(r));
  }
}

function cleanError(r) {
  const text = `${r.stderr || ''}\n${r.stdout || ''}`.trim();
  if (/HTTPS/i.test(text) && /enable|disabled|not enabled/i.test(text)) return 'HTTPS certificates are off for your tailnet. Turn them on in the Tailscale admin console (DNS → HTTPS Certificates).';
  if (/access denied|permission|operator/i.test(text)) return 'Tailscale refused: this user may not change its settings. On Linux run: sudo tailscale set --operator=$USER';
  return text.split('\n').filter(Boolean).slice(0, 2).join(' ').slice(0, 240) || 'Tailscale did not accept the request.';
}

module.exports = { Tailscale, parseStatus, servesPort, findCli, isTailnetName, cleanError };
