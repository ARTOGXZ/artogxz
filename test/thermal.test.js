'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { ThermalGuard, readLinuxSensors } = require('../app/lib/thermal');

function fakeSys(sensors) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-sys-'));
  sensors.forEach(([name, temps], i) => {
    const dir = path.join(root, 'hwmon', `hwmon${i}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'name'), `${name}\n`);
    temps.forEach((c, j) => fs.writeFileSync(path.join(dir, `temp${j + 1}_input`), `${Math.round(c * 1000)}\n`));
  });
  return root;
}

test('Linux: reads the hottest processor and graphics sensors, ignoring others', () => {
  const root = fakeSys([['coretemp', [61, 74.5]], ['nvme', [99]], ['amdgpu', [66]], ['iwlwifi_1', [45]]]);
  assert.deepStrictEqual(readLinuxSensors(root), { cpu: 74.5, gpu: 66 });
});

test('Linux: levels follow the processor temperature', async () => {
  const root = fakeSys([['k10temp', [70]]]);
  const g = new ThermalGuard({ platform: 'linux', linuxRoot: root, coolDownMs: 0 });
  await g.poll();
  assert.strictEqual(g.level, 'normal');
  fs.writeFileSync(path.join(root, 'hwmon', 'hwmon0', 'temp1_input'), '89000');
  await g.poll();
  assert.strictEqual(g.level, 'hot');
  assert.deepStrictEqual(g.snapshot().readings, [['Processor', '89 °C']]);
  fs.writeFileSync(path.join(root, 'hwmon', 'hwmon0', 'temp1_input'), '96000');
  await g.poll();
  assert.strictEqual(g.snapshot().label, 'Too hot');
});

test('macOS: uses the system thermal state and reacts to changes at once', () => {
  const pm = new EventEmitter();
  pm.getCurrentThermalState = () => 'nominal';
  const g = new ThermalGuard({ powerMonitor: pm, platform: 'darwin' }).start();
  g.stop();
  assert.strictEqual(g.level, 'normal');
  const seen = [];
  g.on('level', (l) => seen.push(l));
  pm.emit('thermal-state-change', { state: 'serious' });
  assert.strictEqual(g.level, 'hot');
  pm.emit('thermal-state-change', { state: 'critical' });
  assert.deepStrictEqual(seen, ['hot', 'critical']);
});

test('cools down only after staying cooler for a while (no flicker)', () => {
  let t = 0;
  const pm = new EventEmitter();
  pm.getCurrentThermalState = () => 'serious';
  const g = new ThermalGuard({ powerMonitor: pm, platform: 'darwin', now: () => t, coolDownMs: 45000 }).start();
  g.stop();
  assert.strictEqual(g.level, 'hot');
  pm.emit('thermal-state-change', { state: 'nominal' });
  t = 20000; g.update();
  assert.strictEqual(g.level, 'hot', 'still hot after 20 s');
  t = 50000; g.update();
  assert.strictEqual(g.level, 'normal');
});

test('Windows: CPU slow-down, thermal zones and NVIDIA temperatures', async () => {
  const pm = new EventEmitter();
  const calls = [];
  const run = async (cmd) => {
    calls.push(cmd);
    if (cmd === 'nvidia-smi') return { code: 0, stdout: '86\n' };
    return { code: 0, stdout: '3332,3182' }; // 60.05 °C and 45.05 °C in tenths of a kelvin
  };
  const g = new ThermalGuard({ powerMonitor: pm, platform: 'win32', run, coolDownMs: 0 });
  g.hasNvidia = true;
  g.start();
  g.stop();
  await g.poll();
  assert.ok(calls.includes('powershell.exe') && calls.includes('nvidia-smi'));
  assert.strictEqual(g.level, 'hot', 'the graphics card at 86 °C is hot');
  assert.deepStrictEqual(g.snapshot().readings, [['System sensor', '60 °C'], ['Graphics card', '86 °C']]);
  pm.emit('speed-limit-change', { limit: 40 });
  assert.strictEqual(g.level, 'critical');
});

test('Windows without thermal sensors: stops asking, still reacts to slow-downs', async () => {
  const pm = new EventEmitter();
  let n = 0;
  const run = async () => { n++; return { code: 1, stdout: '' }; };
  const g = new ThermalGuard({ powerMonitor: pm, platform: 'win32', run });
  for (let i = 0; i < 5; i++) await g.poll();
  assert.strictEqual(n, 3);
  assert.strictEqual(g.level, 'unknown');
  assert.strictEqual(g.snapshot().label, 'Not reported');
  g.start(); g.stop();
  pm.emit('speed-limit-change', { limit: 90 });
  assert.strictEqual(g.level, 'warm');
});
