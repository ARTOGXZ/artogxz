#!/usr/bin/env node
'use strict';
// A stand-in for aeva-tailnet (tailnet/main.go): same arguments, the key on the first input
// line, JSON status lines out, stops when input closes. Behaviour:
//   MOCK_TAILNET_DIR/signed-in exists  -> Running (otherwise NeedsLogin with a sign-in link)
//   MOCK_TAILNET_PROBLEM=https-off     -> reports that problem once running
//   MOCK_TAILNET_IP=<address>          -> its Tailscale address once running ('' for none)
// It records its arguments and the key's hash in MOCK_TAILNET_DIR/calls.log.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const dir = process.env.MOCK_TAILNET_DIR;
const args = process.argv.slice(2);
const arg = (n) => args[args.indexOf(n) + 1];
let buf = '';
let key = null;
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

process.stdin.on('data', (d) => {
  buf += d;
  if (!key && buf.includes('\n')) {
    key = buf.slice(0, buf.indexOf('\n')).trim();
    fs.appendFileSync(path.join(dir, 'calls.log'), `${JSON.stringify({ args, keyHash: crypto.createHash('sha256').update(key).digest('hex') })}\n`);
    if (!/^[0-9a-f]{64}$/.test(key)) { out({ event: 'error', message: 'the key must be 32 bytes' }); process.exit(1); }
    fs.writeFileSync(arg('--state'), Buffer.concat([Buffer.from('ATN1'), crypto.randomBytes(40)]));
    tick();
    setInterval(tick, 300);
  }
});
process.stdin.on('end', () => process.exit(0));

let last = '';
function tick() {
  const signedIn = fs.existsSync(path.join(dir, 'signed-in'));
  const name = `${arg('--name')}.tail1234.ts.net`;
  const ev = signedIn
    ? { event: 'status', state: 'Running', authURL: '', name, ip: process.env.MOCK_TAILNET_IP != null ? process.env.MOCK_TAILNET_IP : '100.101.102.103', https: process.env.MOCK_TAILNET_PROBLEM !== 'https-off', ...(process.env.MOCK_TAILNET_PROBLEM ? { problem: process.env.MOCK_TAILNET_PROBLEM } : {}) }
    : { event: 'status', state: 'NeedsLogin', authURL: 'https://login.tailscale.com/a/abc123def', name: '', https: false };
  const s = JSON.stringify(ev);
  if (s !== last) { last = s; out(ev); }
}
