'use strict';
// Detects the host device and decides how much model it can run.
// The GPU list comes from the engine itself (llama-server --list-devices),
// so it reflects exactly what llama.cpp can use on this machine.

const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const { engineBinary } = require('./paths');

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 20000, windowsHide: true, maxBuffer: 4 << 20, ...opts }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function engineEnv(dir) {
  const env = { ...process.env };
  if (process.platform === 'linux') env.LD_LIBRARY_PATH = [dir, env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  if (process.platform === 'darwin') env.DYLD_LIBRARY_PATH = [dir, env.DYLD_LIBRARY_PATH].filter(Boolean).join(':');
  return env;
}

// "  Vulkan0: NVIDIA GeForce RTX 3060 (12288 MiB, 11034 MiB free)"
function parseDevices(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*([^\s:][^:]*?):\s+(.+?)\s+\((\d+) MiB, (\d+) MiB free\)\s*$/);
    if (m) out.push({ id: m[1], name: m[2], totalMiB: Number(m[3]), freeMiB: Number(m[4]) });
  }
  return out;
}

function classifyDevice(d) {
  const n = d.name;
  if (/llvmpipe|lavapipe|swiftshader|software|basic render/i.test(n)) return 'software';
  if (/^(MTL|Metal)/i.test(d.id) || /^Apple /i.test(n)) return 'metal';
  if (/^CPU/i.test(d.id)) return 'cpu';
  if (/Intel.*(UHD|Iris|HD Graphics)/i.test(n) || /Intel\(R\) Arc\(TM\) Graphics$/i.test(n)) return 'integrated';
  if (/AMD Radeon\(TM\) (\d+M )?Graphics|Radeon.*Vega|Adreno|Mali/i.test(n)) return 'integrated';
  return 'discrete';
}

const round1 = (x) => Math.round(x * 10) / 10;

// Memory the model may use on this device, split by where it would run.
function computeBudget({ totalRamGB, cpuThreads, gpus }) {
  const ramBudgetGB = round1(totalRamGB * 0.55);
  const metal = gpus.find((g) => g.kind === 'metal');
  if (metal) {
    // Apple Silicon: unified memory, the Metal device reports its working-set limit.
    const metalGB = Math.min(metal.totalMiB / 1024, totalRamGB * 0.75);
    return { accel: 'metal', budgetGB: round1(metalGB * 0.9), vramGB: 0, ramBudgetGB, cpuThreads };
  }
  const gpu = gpus.filter((g) => g.kind === 'discrete').sort((a, b) => b.totalMiB - a.totalMiB)[0];
  if (gpu && gpu.totalMiB >= 3500) {
    const vramGB = round1(Math.min(gpu.freeMiB, gpu.totalMiB) / 1024);
    return { accel: 'gpu', gpuName: gpu.name, budgetGB: round1(Math.max(vramGB * 0.9, ramBudgetGB)), vramGB, ramBudgetGB, cpuThreads };
  }
  return { accel: 'cpu', budgetGB: ramBudgetGB, vramGB: 0, ramBudgetGB, cpuThreads };
}

// Whether a model runs at a usable speed within the budget.
function fits(model, b) {
  if (b.accel === 'metal') return model.needGB <= b.budgetGB;
  if (b.accel === 'gpu' && model.needGB <= b.vramGB * 0.9) return true;
  // Otherwise it runs mostly on the CPU: it must fit in RAM and be light per token.
  const maxActive = b.cpuThreads >= 4 ? 5 : 2;
  return model.needGB <= b.ramBudgetGB && model.activeParamsB <= maxActive;
}

async function listDevices(engineDir) {
  const bin = engineBinary(engineDir);
  if (!fs.existsSync(bin)) return { ok: false, error: `engine not found: ${bin}`, devices: [] };
  const r = await run(bin, ['--list-devices'], { cwd: engineDir, env: engineEnv(engineDir), timeout: 30000 });
  const ok = /Available devices/i.test(r.stdout + r.stderr);
  return { ok, error: ok ? null : (r.stderr || r.stdout).trim().slice(-400), devices: parseDevices(r.stdout + '\n' + r.stderr) };
}

async function deviceIdentity() {
  try {
    if (process.platform === 'darwin') {
      const r = await run('system_profiler', ['SPHardwareDataType', '-json'], { timeout: 10000 });
      const h = JSON.parse(r.stdout).SPHardwareDataType[0];
      return { name: h.machine_name || 'Mac', chip: h.chip_type || h.cpu_type || '', kind: /book/i.test(h.machine_name || '') ? 'laptop' : 'desktop' };
    }
    if (process.platform === 'win32') {
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer,Model,PCSystemType | ConvertTo-Json -Compress'], { timeout: 10000 });
      const c = JSON.parse(r.stdout);
      return { name: [c.Manufacturer, c.Model].filter(Boolean).join(' ') || 'Windows PC', chip: '', kind: c.PCSystemType === 2 ? 'laptop' : 'desktop' };
    }
    const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
    const chassis = Number(read('/sys/class/dmi/id/chassis_type'));
    const name = [read('/sys/class/dmi/id/sys_vendor'), read('/sys/class/dmi/id/product_name')].filter(Boolean).join(' ');
    return { name: name || 'Linux computer', chip: '', kind: [8, 9, 10, 14, 31, 32].includes(chassis) ? 'laptop' : 'desktop' };
  } catch {
    return { name: { darwin: 'Mac', win32: 'Windows PC' }[process.platform] || 'Computer', chip: '', kind: 'unknown' };
  }
}

// Tries each engine build in order (e.g. Vulkan, then CPU) and keeps the first that starts.
async function detect(engineDirs) {
  const cpus = os.cpus();
  const base = {
    platform: process.platform,
    arch: process.arch,
    osName: { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] || process.platform,
    cpuModel: (cpus[0] && cpus[0].model || '').trim(),
    cpuThreads: cpus.length,
    totalRamGB: round1(os.totalmem() / 2 ** 30),
  };
  const identity = await deviceIdentity();
  let engineDir = null;
  let gpus = [];
  const errors = [];
  for (const dir of engineDirs) {
    const r = await listDevices(dir);
    if (r.ok) {
      engineDir = dir;
      gpus = r.devices.map((d) => ({ ...d, kind: classifyDevice(d) })).filter((d) => d.kind !== 'cpu' && d.kind !== 'software');
      break;
    }
    errors.push(`${dir}: ${r.error}`);
  }
  const hw = { ...base, identity, engineDir, engineErrors: errors, gpus };
  hw.budget = computeBudget(hw);
  return hw;
}

module.exports = { run, engineEnv, parseDevices, classifyDevice, computeBudget, fits, detect };
