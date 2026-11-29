'use strict';
// Watches how hot the computer is, so the AI can ease off before it overheats.
//
// It uses whatever the computer reports to normal apps (no admin rights needed):
//   macOS    the system thermal state (nominal / fair / serious / critical) and the CPU speed limit
//   Windows  the CPU speed limit (it drops when Windows slows the processor to cool it) and the
//            ACPI thermal zone sensors (Win32_PerfFormattedData_Counters_ThermalZoneInformation)
//   Linux    the kernel's sensors in /sys/class/hwmon and /sys/class/thermal
//   NVIDIA   graphics card temperature from nvidia-smi (Windows and Linux)
// The result is one level: unknown, normal, warm, hot or critical. Levels go up at once and
// come down only after the computer has stayed cooler for a while, so it doesn't flicker.
// Computers also protect themselves (they slow down, then shut down), so this is a second,
// earlier line of protection, not the only one.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const LEVELS = ['unknown', 'normal', 'warm', 'hot', 'critical'];
const rank = (l) => LEVELS.indexOf(l);
const max = (a, b) => (rank(b) > rank(a) ? b : a);
const LABEL = { unknown: 'Not reported', normal: 'Normal', warm: 'Warm', hot: 'Hot', critical: 'Too hot' };
const MAC_STATE = { nominal: 'normal', fair: 'warm', serious: 'hot', critical: 'critical' };

const cpuLevel = (c) => (c >= 95 ? 'critical' : c >= 88 ? 'hot' : c >= 80 ? 'warm' : 'normal');
const gpuLevel = (c) => (c >= 90 ? 'critical' : c >= 84 ? 'hot' : c >= 78 ? 'warm' : 'normal');
const speedLevel = (p) => (p < 50 ? 'critical' : p < 75 ? 'hot' : p < 100 ? 'warm' : 'normal');

const CPU_SENSORS = /^(coretemp|k10temp|zenpower|cpu_thermal|cpu-thermal|x86_pkg_temp|soc_thermal|acpitz|thinkpad|applesmc)/i;
const GPU_SENSORS = /^(amdgpu|radeon|nouveau|i915|xe)/i;

function readText(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
}
function listDir(dir) {
  try { return fs.readdirSync(dir).map((f) => path.join(dir, f)); } catch { return []; }
}

// Linux: the hottest processor and graphics sensors, in °C.
function readLinuxSensors(root = '/sys/class') {
  let cpu = null;
  let gpu = null;
  for (const dir of listDir(path.join(root, 'hwmon'))) {
    const name = readText(path.join(dir, 'name'));
    for (const f of listDir(dir).filter((x) => /temp\d+_input$/.test(x))) {
      const c = Number(readText(f)) / 1000;
      if (!(c > 0 && c < 150)) continue;
      if (CPU_SENSORS.test(name)) cpu = Math.max(cpu || 0, c);
      else if (GPU_SENSORS.test(name)) gpu = Math.max(gpu || 0, c);
    }
  }
  if (cpu == null) {
    for (const dir of listDir(path.join(root, 'thermal')).filter((d) => /thermal_zone\d+$/.test(d))) {
      const type = readText(path.join(dir, 'type'));
      const c = Number(readText(path.join(dir, 'temp'))) / 1000;
      if (c > 0 && c < 150 && CPU_SENSORS.test(type)) cpu = Math.max(cpu || 0, c);
    }
  }
  return { cpu, gpu };
}

class ThermalGuard extends EventEmitter {
  // run(cmd, args, opts) -> {code, stdout}: used for nvidia-smi and PowerShell.
  constructor({ powerMonitor = null, platform = process.platform, run = null, linuxRoot = '/sys/class', now = () => Date.now(), coolDownMs = 45000 }) {
    super();
    this.pm = powerMonitor;
    this.platform = platform;
    this.run = run;
    this.linuxRoot = linuxRoot;
    this.now = now;
    this.coolDownMs = coolDownMs;
    this.hasNvidia = false;
    this.speedLimit = null;
    this.macState = null;
    this.cpuC = null;
    this.gpuC = null;
    this.zoneOk = platform === 'win32';
    this.zoneFails = 0;
    this.level = 'unknown';
    this.lowerSince = null;
    this.timer = null;
    this.busy = false;
  }

  start() {
    if (this.pm) {
      if (this.platform === 'darwin' && typeof this.pm.getCurrentThermalState === 'function') {
        this.macState = this.pm.getCurrentThermalState();
        this.pm.on('thermal-state-change', (e) => { this.macState = e && e.state ? e.state : this.pm.getCurrentThermalState(); this.update(); });
      }
      if (this.platform === 'darwin' || this.platform === 'win32') {
        this.pm.on('speed-limit-change', (e) => { this.speedLimit = e && typeof e.limit === 'number' ? e.limit : this.speedLimit; this.update(); });
      }
    }
    this.poll();
    this.schedule();
    return this;
  }

  stop() { clearTimeout(this.timer); }

  // Checks more often while the AI is working.
  setBusy(busy) {
    if (this.busy === busy) return;
    this.busy = busy;
    this.schedule();
    if (busy) this.poll();
  }

  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.poll().finally(() => this.schedule()); }, this.busy ? 5000 : 15000);
    if (this.timer.unref) this.timer.unref();
  }

  async poll() {
    try {
      if (this.platform === 'linux') {
        const r = readLinuxSensors(this.linuxRoot);
        this.cpuC = r.cpu;
        if (r.gpu != null) this.gpuC = r.gpu;
      }
      if (this.platform === 'win32' && this.zoneOk && this.run) await this.readWindowsZones();
      if (this.hasNvidia && this.run) await this.readNvidia();
    } catch { /* a sensor that fails is simply skipped */ }
    this.update();
  }

  async readNvidia() {
    const r = await this.run('nvidia-smi', ['--query-gpu=temperature.gpu', '--format=csv,noheader,nounits'], { timeout: 5000 });
    const temps = r.stdout.split(/\r?\n/).map(Number).filter((n) => n > 0 && n < 150);
    if (r.code === 0 && temps.length) this.gpuC = Math.max(...temps);
  }

  async readWindowsZones() {
    const r = await this.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '(Get-CimInstance -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop | ForEach-Object { $_.HighPrecisionTemperature }) -join ","'], { timeout: 8000 });
    // Tenths of a kelvin.
    const temps = r.stdout.split(',').map((x) => Number(x) / 10 - 273.15).filter((c) => c > 5 && c < 150);
    if (r.code === 0 && temps.length) {
      this.cpuC = Math.max(...temps);
      this.zoneFails = 0;
    } else if (++this.zoneFails >= 3) {
      this.zoneOk = false; // this computer doesn't offer it; stop asking
    }
  }

  measuredLevel() {
    let level = 'unknown';
    if (this.macState && MAC_STATE[this.macState]) level = max(level, MAC_STATE[this.macState]);
    if (this.speedLimit != null) level = max(level, speedLevel(this.speedLimit));
    if (this.cpuC != null) level = max(level, cpuLevel(this.cpuC));
    if (this.gpuC != null) level = max(level, gpuLevel(this.gpuC));
    return level;
  }

  update() {
    const measured = this.measuredLevel();
    const before = this.level;
    if (rank(measured) >= rank(this.level)) {
      this.level = measured;
      this.lowerSince = null;
    } else if (this.lowerSince == null) {
      this.lowerSince = this.now();
    } else if (this.now() - this.lowerSince >= this.coolDownMs) {
      this.level = measured;
      this.lowerSince = null;
    }
    this.emit('update', this.snapshot());
    if (this.level !== before) this.emit('level', this.level, before);
  }

  snapshot() {
    const readings = [];
    if (this.macState) readings.push(['macOS thermal state', { nominal: 'Normal', fair: 'Fair', serious: 'Serious', critical: 'Critical' }[this.macState] || this.macState]);
    if (this.cpuC != null) readings.push([this.platform === 'win32' ? 'System sensor' : 'Processor', `${Math.round(this.cpuC)} °C`]);
    if (this.gpuC != null) readings.push(['Graphics card', `${Math.round(this.gpuC)} °C`]);
    if (this.speedLimit != null && this.speedLimit < 100) readings.push(['Processor speed limit', `${Math.round(this.speedLimit)} % (slowed to cool down)`]);
    return {
      level: this.level,
      label: LABEL[this.level],
      readings,
      detail: readings.map(([k, v]) => `${k}: ${v}`).join('\n'),
      measured: readings.length > 0 || this.speedLimit != null,
    };
  }
}

module.exports = { ThermalGuard, readLinuxSensors, cpuLevel, gpuLevel, speedLevel, LEVELS, LABEL };
