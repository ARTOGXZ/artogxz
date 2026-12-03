'use strict';
// "Check everything" (Settings → Check everything): tries each part of Aeva on this
// computer and says what works and why not. main.js defines the checks; this runs them one
// at a time, each with a time limit, and writes the report.
//
// The report is made to be shared: it never holds search words, file names, mail, notes or
// chats. The model tests use fixed questions, so what the model wrote is safe to include.

// A check: { id, group, name, run: async () => ({ ok, detail, warn?, skip? }) }
//   ok: works. warn: works, with a caveat. skip: not applicable here (not counted).
async function runChecks(checks, { onProgress = () => {}, timeoutMs = 90000, now = () => Date.now() } = {}) {
  const results = [];
  for (let i = 0; i < checks.length; i++) {
    const c = checks[i];
    onProgress({ index: i, total: checks.length, id: c.id, name: c.name, running: true, results });
    const started = now();
    let r;
    let timer = null;
    try {
      r = await Promise.race([
        Promise.resolve().then(() => c.run()),
        new Promise((_res, rej) => { timer = setTimeout(() => rej(new Error(`no answer in ${Math.round((c.timeoutMs || timeoutMs) / 1000)} s`)), c.timeoutMs || timeoutMs); }),
      ]);
    } catch (err) {
      r = { ok: false, detail: err.message || String(err) };
    } finally {
      clearTimeout(timer);
    }
    results.push({ id: c.id, group: c.group || '', name: c.name, ok: Boolean(r.ok), warn: Boolean(r.warn), skip: Boolean(r.skip), detail: String(r.detail || ''), ms: now() - started, data: r.data });
    onProgress({ index: i + 1, total: checks.length, id: c.id, name: c.name, running: false, results });
  }
  return results;
}

const mark = (r) => (r.skip ? '–' : !r.ok ? '✗' : r.warn ? '!' : '✓');

function summary(results) {
  const counted = results.filter((r) => !r.skip);
  return {
    passed: counted.filter((r) => r.ok && !r.warn).length,
    warnings: counted.filter((r) => r.ok && r.warn).length,
    failed: counted.filter((r) => !r.ok).length,
    skipped: results.length - counted.length,
  };
}

// The text to paste or send: one line per check, grouped.
function report(results, { header = [] } = {}) {
  const s = summary(results);
  const lines = ['Aeva self-test', ...header, `Result: ${s.passed} passed, ${s.warnings} with a warning, ${s.failed} failed${s.skipped ? `, ${s.skipped} not applicable` : ''}`, ''];
  let group = null;
  for (const r of results) {
    if (r.group !== group) { group = r.group; if (group) lines.push(`[${group}]`); }
    lines.push(`${mark(r)} ${r.name}${r.detail ? `: ${r.detail}` : ''}`);
  }
  return lines.join('\n');
}

module.exports = { runChecks, report, summary, mark };
