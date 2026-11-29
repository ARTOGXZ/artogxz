#!/usr/bin/env node
'use strict';
// A stand-in for the `tailscale` command (what lib/tailscale.js runs). Its state is a JSON
// file named by MOCK_TAILSCALE_STATE: { backend, name, https, serve: "http://127.0.0.1:8765" }.
// Every call is appended to <state>.log so tests can check what was run.

const fs = require('fs');

const file = process.env.MOCK_TAILSCALE_STATE;
const st = JSON.parse(fs.readFileSync(file, 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(`${file}.log`, `${args.join(' ')}\n`);
const save = () => fs.writeFileSync(file, JSON.stringify(st));

if (args[0] === 'status' && args[1] === '--json') {
  const name = `${st.name}.`;
  process.stdout.write(JSON.stringify({
    BackendState: st.backend || 'Running',
    Self: { DNSName: name, HostName: st.name.split('.')[0], TailscaleIPs: ['100.101.102.103', 'fd7a:115c:a1e0::1'] },
    CertDomains: st.https ? [st.name] : null,
    MagicDNSSuffix: st.name.split('.').slice(1).join('.'),
  }));
} else if (args[0] === 'serve' && args[1] === 'status' && args[2] === '--json') {
  process.stdout.write(JSON.stringify(st.serve ? { TCP: { 443: { HTTPS: true } }, Web: { [`${st.name}:443`]: { Handlers: { '/': { Proxy: st.serve } } } } } : {}));
} else if (args[0] === 'serve' && args[1] === '--bg') {
  if (!st.https) { process.stderr.write('Serve requires HTTPS certificates to be enabled. To enable, visit: https://login.tailscale.com/f/serve\n'); process.exit(1); }
  st.serve = args[2];
  save();
  process.stdout.write(`Available within your tailnet:\n\nhttps://${st.name}/\n|-- proxy ${args[2]}\n`);
} else if (args[0] === 'serve' && args[1] === '--https=443' && args[2] === 'off') {
  st.serve = null;
  save();
} else {
  process.stderr.write(`unknown command: ${args.join(' ')}\n`);
  process.exit(2);
}
