'use strict';
// How much memory Aeva's processes use (the self-test's "Memory use" line). Numbers only.
//
// On a Mac, the engine keeps most of what it loads in GPU buffers (Apple Silicon shares the
// memory), which the usual process size (RSS) doesn't count. So the "memory footprint" that
// Activity Monitor shows is read with top; RSS (ps) is used where top gives nothing, and on
// Linux. On Windows, the working set from tasklist.
//
// run(cmd, args, { timeout }) -> { code, stdout, stderr } (lib/hardware.js run).

// "4523M", "812K+", "1.2G", "512B" -> bytes, or null.
function sizeOf(s) {
  const m = String(s || '').trim().match(/^([\d.]+)\s*([BKMGT])?B?[+-]?$/i);
  if (!m) return null;
  const k = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }[(m[2] || 'B').toUpperCase()];
  return Math.round(Number(m[1]) * k);
}

// pids -> { pid: bytes } for the ones that could be read.
async function memoryOf(pids, { platform = process.platform, run }) {
  const want = [...new Set(pids.filter((p) => Number.isInteger(p) && p > 0))];
  const out = {};
  if (!want.length) return out;
  if (platform === 'darwin') {
    try {
      const r = await run('top', ['-l', '1', '-stats', 'pid,mem', ...want.flatMap((p) => ['-pid', String(p)])], { timeout: 15000 });
      for (const line of String(r.stdout || '').split('\n')) {
        const m = line.trim().match(/^(\d+)\s+(\S+)$/);
        if (m && want.includes(Number(m[1]))) { const b = sizeOf(m[2]); if (b != null) out[m[1]] = b; }
      }
    } catch { /* ps below */ }
  }
  if (platform === 'win32') {
    for (const p of want) {
      try {
        const r = await run('tasklist', ['/FI', `PID eq ${p}`, '/FO', 'CSV', '/NH'], { timeout: 10000 });
        const m = String(r.stdout || '').match(/"([\d.,\s ]+)\s*K"\s*$/m);
        if (m) out[p] = Number(m[1].replace(/[^\d]/g, '')) * 1024;
      } catch { /* not read */ }
    }
    return out;
  }
  const missing = want.filter((p) => out[p] == null);
  if (missing.length) {
    try {
      const r = await run('ps', ['-o', 'pid=,rss=', '-p', missing.join(',')], { timeout: 10000 });
      for (const line of String(r.stdout || '').split('\n')) {
        const m = line.trim().match(/^(\d+)\s+(\d+)$/);
        if (m) out[m[1]] = Number(m[2]) * 1024;
      }
    } catch { /* not read */ }
  }
  return out;
}

const gb = (b) => `${(b / 1024 ** 3).toFixed(b >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
const mb = (b) => (b >= 1024 ** 3 ? gb(b) : `${Math.round(b / 1024 ** 2)} MB`);

// Memory the computer can give to apps now, in bytes (null: not read; the caller uses os.freemem).
// macOS's "free" pages leave out inactive and purgeable memory, which it hands back at once, so
// os.freemem() says almost nothing is free on a Mac that is fine. vm_stat has the pages:
// available = free + inactive + speculative + purgeable. Elsewhere os.freemem() is right
// (Linux: MemAvailable; Windows: available physical memory).
function parseVmStat(text) {
  const t = String(text || '');
  const ps = t.match(/page size of (\d+) bytes/);
  if (!ps) return null;
  const pages = (name) => { const m = t.match(new RegExp(`^Pages ${name}:\\s+(\\d+)`, 'm')); return m ? Number(m[1]) : 0; };
  const n = pages('free') + pages('inactive') + pages('speculative') + pages('purgeable');
  return n ? n * Number(ps[1]) : null;
}
async function availableMemory({ platform = process.platform, run }) {
  if (platform !== 'darwin') return null;
  try { return parseVmStat((await run('vm_stat', [], { timeout: 5000 })).stdout); } catch { return null; }
}

module.exports = { memoryOf, sizeOf, gb, mb, parseVmStat, availableMemory };
