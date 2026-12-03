'use strict';
// Finds devices on the local network for Settings → Devices, in about 3 seconds:
//   SSDP (239.255.255.250:1900): Roku ("roku:ecp"), Philips Hue bridges ("hue-bridgeid"),
//     Samsung TVs ("samsung.com:device:RemoteControlReceiver")
//   Yeelight: its own SSDP on port 1982 ("wifi_bulb")
//   WiZ: a getPilot broadcast to UDP 38899
//   Govee: a "scan" to 239.255.255.250:4001, answers on 4002 (only with LAN Control on)
//   PJLink class 2 projectors: "%2SRCH" broadcast to UDP 4352, answers on 4352
// Android TVs can't be found this way (ADB doesn't announce itself): they are added by address.
// Only devices that answer are listed; nothing is added until the user chooses.

const dgram = require('dgram');
const os = require('os');

const SSDP = { host: '239.255.255.250', port: 1900 };

function broadcastAddresses(ifaces = os.networkInterfaces()) {
  const out = new Set(['255.255.255.255']);
  for (const list of Object.values(ifaces || {})) {
    for (const a of list || []) {
      if (a.internal || (a.family !== 'IPv4' && a.family !== 4) || !a.netmask) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      out.add(ip.map((b, i) => (b & mask[i]) | (~mask[i] & 255)).join('.'));
    }
  }
  return [...out];
}

function headers(text) {
  const h = {};
  for (const line of String(text).split(/\r?\n/).slice(1)) {
    const i = line.indexOf(':');
    if (i > 0) h[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return h;
}

// What an SSDP answer is, or null.
function classifySsdp(text, host) {
  const h = headers(text);
  const all = `${h.st || ''} ${h.usn || ''} ${h.server || ''}`;
  if (/roku:ecp/i.test(all) || /roku/i.test(h.server || '')) return { kind: 'roku', host, port: 8060, name: 'Roku' };
  if (h['hue-bridgeid'] || /IpBridge/i.test(h.server || '')) return { kind: 'hue', host, port: 80, name: 'Hue lights' };
  if (/samsung\.com:device:RemoteControlReceiver/i.test(all)) return { kind: 'samsung', host, port: 8002, name: 'Samsung TV' };
  return null;
}

function classifyYeelight(text, host) {
  const h = headers(text);
  const loc = (h.location || '').match(/^yeelight:\/\/([\d.]+):(\d+)/);
  if (!loc) return null;
  return { kind: 'yeelight', host: loc[1] || host, port: Number(loc[2]) || 55443, name: (h.name || `Yeelight ${h.model || ''}`).trim().slice(0, 40), id: h.id };
}

function socket(onMessage, port = 0) {
  return new Promise((resolve) => {
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    s.on('message', (msg, rinfo) => onMessage(msg.toString('utf8'), rinfo.address));
    s.on('error', () => { try { s.close(); } catch { /* closed */ } resolve(null); });
    s.bind(port, () => { try { s.setBroadcast(true); } catch { /* not allowed */ } resolve(s); });
  });
}

async function discover({ timeoutMs = 3000, ifaces } = {}) {
  const found = new Map();
  const add = (d) => { if (d && d.host && !found.has(`${d.kind}:${d.host}`)) found.set(`${d.kind}:${d.host}`, d); };
  const sockets = [];
  const send = (s, msg, port, host) => { if (s) s.send(Buffer.from(msg), port, host, () => {}); };

  const ssdp = await socket((t, host) => add(classifySsdp(t, host)));
  sockets.push(ssdp);
  for (const st of ['ssdp:all', 'roku:ecp', 'urn:samsung.com:device:RemoteControlReceiver:1']) {
    send(ssdp, ['M-SEARCH * HTTP/1.1', `HOST: ${SSDP.host}:${SSDP.port}`, 'MAN: "ssdp:discover"', 'MX: 2', `ST: ${st}`, '', ''].join('\r\n'), SSDP.port, SSDP.host);
  }
  const yee = await socket((t, host) => add(classifyYeelight(t, host)));
  sockets.push(yee);
  send(yee, ['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1982', 'MAN: "ssdp:discover"', 'ST: wifi_bulb', ''].join('\r\n'), 1982, '239.255.255.250');

  const wiz = await socket((t, host) => {
    try { const j = JSON.parse(t); if (j.result && (j.result.mac || j.method === 'getPilot')) add({ kind: 'wiz', host, port: 38899, name: 'WiZ light', id: j.result.mac }); } catch { /* not WiZ */ }
  });
  sockets.push(wiz);
  for (const b of broadcastAddresses(ifaces)) send(wiz, JSON.stringify({ method: 'getPilot', params: {} }), 38899, b);

  const govee = await socket((t) => {
    try { const d = JSON.parse(t).msg; if (d && d.cmd === 'scan' && d.data && d.data.ip) add({ kind: 'govee', host: d.data.ip, port: 4003, name: `Govee ${d.data.sku || 'light'}`, id: d.data.device }); } catch { /* not Govee */ }
  }, 4002);
  sockets.push(govee);
  send(govee, JSON.stringify({ msg: { cmd: 'scan', data: { account_topic: 'reserve' } } }), 4001, '239.255.255.250');

  const pj = await socket((t, host) => { if (/^%2ACKN=/.test(t)) add({ kind: 'pjlink', host, port: 4352, name: 'Projector' }); }, 4352);
  sockets.push(pj);
  for (const b of broadcastAddresses(ifaces)) send(pj, '%2SRCH\r', 4352, b);

  await new Promise((r) => setTimeout(r, timeoutMs));
  for (const s of sockets) if (s) { try { s.close(); } catch { /* closed */ } }
  return [...found.values()];
}

module.exports = { discover, classifySsdp, classifyYeelight, broadcastAddresses, headers };
