'use strict';
// Devices on the local network (Settings → Devices): projectors, TVs and lights the user
// added. Aeva controls only these, only at private network addresses (192.168.x.x, 10.x.x.x,
// 172.16-31.x.x), with the commands each kind supports (drivers.js).
//
// data/devices.json: what was added (no secrets). Pairing tokens, PJLink passwords and this
// computer's ADB key are kept in data/devices.enc, encrypted with the computer's key store
// (like the mail password), so on another computer a TV asks to be allowed again.

const path = require('path');
const crypto = require('crypto');
const { DRIVERS, COMMANDS, androidInstallApk, androidUserApps, androidUninstall } = require('./drivers');
const { readJson, writeJson } = require('../store');

const MAX_DEVICES = 40;

// Only addresses on the local network, written as numbers (no names that could point elsewhere).
function localAddress(host) {
  const m = String(host || '').trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((x) => x > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254 && c > 0);
}

const cleanName = (s) => String(s || '').replace(/[\r\n<>"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);

class Devices {
  // secrets: a SecretFile (lib/secrets.js). log(text). drivers: for tests.
  // testHosts: extra addresses the tests' stand-ins use (PORTABLE_AI_TEST_DEVICE_HOSTS).
  constructor({ dataDir, secrets, log = () => {}, drivers = DRIVERS, testHosts = [] }) {
    this.file = path.join(dataDir, 'devices.json');
    this.testHosts = testHosts;
    this.local = (h) => localAddress(h) || this.testHosts.includes(String(h));
    this.secrets = secrets;
    this.log = log;
    this.drivers = drivers;
  }

  list() {
    const all = readJson(this.file, []);
    return Array.isArray(all) ? all.filter((d) => d && this.drivers[d.kind] && this.local(d.host)) : [];
  }

  save(list) { writeJson(this.file, list); }

  secretFor(id) {
    try { return (this.secrets && this.secrets.get(`device:${id}`)) || null; } catch { return null; }
  }

  setSecret(id, value) {
    if (!this.secrets) throw new Error('this computer has no secure place to keep the device\'s pairing');
    if (value == null) this.secrets.remove ? this.secrets.remove(`device:${id}`) : this.secrets.set(`device:${id}`, null);
    else this.secrets.set(`device:${id}`, value);
  }

  // The kinds the user can add, for Settings.
  kinds() {
    return Object.values(this.drivers).map((d) => ({ kind: d.kind, label: d.label, commands: d.commands, pairs: Boolean(d.pair) || ['samsung', 'android'].includes(d.kind), password: d.kind === 'pjlink' }));
  }

  // Adds a device. Hue is paired here (its button must have been pressed). Returns the device.
  async add({ kind, host, port, name, password } = {}) {
    const drv = this.drivers[kind];
    if (!drv) throw new Error('unknown kind of device');
    const h = String(host || '').trim();
    if (!this.local(h)) throw new Error('give the device\'s address on your network, like 192.168.1.40 (shown in its network settings or your router\'s list)');
    const list = this.list();
    if (list.length >= MAX_DEVICES) throw new Error(`at most ${MAX_DEVICES} devices`);
    if (list.some((d) => d.kind === kind && d.host === h)) throw new Error('that device is already added');
    const p = port ? Number(port) : drv.port;
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('not a valid port');
    let base = cleanName(name) || drv.label.split(' (')[0].split(' / ')[0];
    let n = base;
    for (let i = 2; list.some((d) => d.name.toLowerCase() === n.toLowerCase()); i++) n = `${base} ${i}`;
    base = n;
    const dev = { id: crypto.randomBytes(6).toString('hex'), kind, name: base, host: h, port: p, added: Date.now() };
    if (drv.pair) {
      const username = await drv.pair(dev);
      this.setSecret(dev.id, { username });
    } else if (password) {
      this.setSecret(dev.id, { password: String(password).slice(0, 64) });
    }
    this.save([...list, dev]);
    this.log(`[devices] added a ${drv.label}`);
    return dev;
  }

  rename(id, name) {
    const n = cleanName(name);
    if (!n) throw new Error('give it a name');
    const list = this.list();
    if (list.some((d) => d.id !== id && d.name.toLowerCase() === n.toLowerCase())) throw new Error('another device already has that name');
    this.save(list.map((d) => (d.id === id ? { ...d, name: n } : d)));
  }

  setPassword(id, password) {
    const s = this.secretFor(id) || {};
    this.setSecret(id, { ...s, password: String(password || '').slice(0, 64) });
  }

  remove(id) {
    this.save(this.list().filter((d) => d.id !== id));
    try { this.setSecret(id, null); } catch { /* nothing kept */ }
  }

  // The device a command names: its exact name, else the one device whose name or kind
  // contains the word ("projector", "TV", "lights").
  find(name) {
    const list = this.list();
    const n = String(name || '').trim().toLowerCase();
    if (!n) return null;
    const exact = list.find((d) => d.name.toLowerCase() === n);
    if (exact) return exact;
    const partial = list.filter((d) => d.name.toLowerCase().includes(n) || n.includes(d.name.toLowerCase()));
    if (partial.length === 1) return partial[0];
    const byKind = list.filter((d) => {
      const label = this.drivers[d.kind].label.toLowerCase();
      return (/projector/.test(n) && /projector/.test(label)) || (/\btv\b|television/.test(n) && /\btv\b/.test(label)) || (/light|lamp|bulb/.test(n) && /light|hue/.test(label));
    });
    return byKind.length === 1 ? byKind[0] : null;
  }

  // Carries out one command from a <do action="device" …> tag. Returns { ok, message, label }.
  async command(a, { onNeedsApproval = () => {} } = {}) {
    const dev = this.find(a.device);
    const label = `${a.device || 'Device'}: ${a.command || ''}${a.value ? ` ${a.value}` : ''}`;
    if (!dev) {
      const names = this.list().map((d) => d.name);
      return { ok: false, label, message: names.length ? `no device called "${cleanName(a.device)}" (yours: ${names.join(', ')})` : 'no devices added yet (Settings → Devices)' };
    }
    const drv = this.drivers[dev.kind];
    const cmd = String(a.command || '').toLowerCase();
    if (!COMMANDS.includes(cmd) || !drv.commands.includes(cmd)) return { ok: false, label, message: `${dev.name} can't do "${cleanName(cmd)}" (it can: ${drv.commands.join(', ')})` };
    if (!this.local(dev.host)) return { ok: false, label, message: 'not a local network address' };
    try {
      const message = await drv.run(dev, this.secretFor(dev.id), cmd, a.value, {
        target: a.target ? cleanName(a.target) : '',
        saveSecret: (s) => this.setSecret(dev.id, s),
        onNeedsApproval: () => onNeedsApproval(dev),
      });
      this.log(`[devices] ${drv.kind} ${cmd}: ok`);
      return { ok: true, label: `${dev.name}: ${cmd}${a.value ? ` ${a.value}` : ''}`, message: String(message || 'done') };
    } catch (err) {
      this.log(`[devices] ${drv.kind} ${cmd}: ${err.message}`);
      return { ok: false, label: `${dev.name}: ${cmd}${a.value ? ` ${a.value}` : ''}`, message: err.message };
    }
  }

  // Android devices, from Settings → Devices only (the user confirms first in main.js).
  androidDevice(id) {
    const dev = this.list().find((d) => d.id === id);
    if (!dev || dev.kind !== 'android') throw new Error('not an Android device');
    return dev;
  }
  async installApk(id, data, { onProgress, onNeedsApproval } = {}) {
    const dev = this.androidDevice(id);
    const r = await androidInstallApk(dev, this.secretFor(id), data, { onProgress, onNeedsApproval: () => onNeedsApproval && onNeedsApproval(dev), saveSecret: (s) => this.setSecret(id, s) });
    this.log('[devices] android: installed an app');
    return r;
  }
  userApps(id, { onNeedsApproval } = {}) {
    const dev = this.androidDevice(id);
    return androidUserApps(dev, this.secretFor(id), { onNeedsApproval: () => onNeedsApproval && onNeedsApproval(dev), saveSecret: (s) => this.setSecret(id, s) });
  }
  async uninstall(id, pkg) {
    const dev = this.androidDevice(id);
    const r = await androidUninstall(dev, this.secretFor(id), pkg, { saveSecret: (s) => this.setSecret(id, s) });
    this.log('[devices] android: removed an app');
    return r;
  }

  // What the model is told: each device's name, kind and commands.
  promptList() {
    return this.list().map((d) => ({ name: d.name, label: this.drivers[d.kind].label, commands: this.drivers[d.kind].commands }));
  }
}

module.exports = { Devices, localAddress };
