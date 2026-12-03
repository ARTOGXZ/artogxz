#!/usr/bin/env node
'use strict';
// A stand-in for the tor program, for tests: prints Tor's startup lines and runs a SOCKS5
// proxy on 127.0.0.1 that forwards connections and logs each destination (host:port, as
// the client gave it) to MOCK_TOR_LOG. MOCK_TOR_SLOW_MS delays "Bootstrapped 100%".

const net = require('net');
const fs = require('fs');

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const logFile = process.env.MOCK_TOR_LOG;
const note = (s) => { if (logFile) fs.appendFileSync(logFile, `${s}\n`); };
note(`args ${JSON.stringify(args)}`);

const server = net.createServer((client) => {
  client.once('data', (hello) => {
    if (hello[0] !== 5) { client.destroy(); return; }
    client.write(Buffer.from([5, 0])); // no authentication
    client.once('data', (req) => {
      let host;
      let off;
      if (req[3] === 3) { const len = req[4]; host = req.subarray(5, 5 + len).toString(); off = 5 + len; } // a host name
      else if (req[3] === 1) { host = [...req.subarray(4, 8)].join('.'); off = 8; } // an IPv4 address
      else { client.destroy(); return; }
      const port = req.readUInt16BE(off);
      note(`connect ${host}:${port} (${req[3] === 3 ? 'name' : 'address'})`);
      const up = net.connect(port, host === 'localhost' ? '127.0.0.1' : host, () => {
        client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
        client.pipe(up);
        up.pipe(client);
      });
      up.on('error', () => { try { client.end(Buffer.from([5, 4, 0, 1, 0, 0, 0, 0, 0, 0])); } catch { /* gone */ } });
      client.on('error', () => up.destroy());
    });
  });
  client.on('error', () => {});
});

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  console.log(`Dec 03 04:00:00.000 [notice] Tor 0.4.9.0 (stand-in) running on Linux.`);
  console.log(`Dec 03 04:00:00.100 [notice] Socks listener listening on port ${port}.`);
  console.log('Dec 03 04:00:00.200 [notice] Bootstrapped 5% (conn): Connecting to a relay');
  console.log('Dec 03 04:00:00.300 [notice] Bootstrapped 50% (loading_descriptors): Loading relay descriptors');
  setTimeout(() => console.log('Dec 03 04:00:01.000 [notice] Bootstrapped 100% (done): Done'), Number(process.env.MOCK_TOR_SLOW_MS || 300));
  note(`listening ${port} data=${arg('--DataDirectory')}`);
});
process.on('SIGTERM', () => process.exit(0));
