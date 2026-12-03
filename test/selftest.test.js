'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runChecks, report, summary } = require('../app/lib/selftest');

test('self-test: runs each check, catches errors and time limits, and writes a report', async () => {
  const seen = [];
  const results = await runChecks([
    { id: 'a', group: 'Model', name: 'Works', run: async () => ({ ok: true, detail: '12 tokens/s' }) },
    { id: 'b', group: 'Model', name: 'Warns', run: async () => ({ ok: true, warn: true, detail: 'slow' }) },
    { id: 'c', group: 'Internet', name: 'Throws', run: async () => { throw new Error('Tor is not on this drive'); } },
    { id: 'd', group: 'Internet', name: 'Hangs', timeoutMs: 30, run: () => new Promise(() => {}) },
    { id: 'e', group: 'Phone', name: 'Off', run: async () => ({ skip: true, ok: true, detail: 'off' }) },
  ], { onProgress: (p) => seen.push(`${p.index}/${p.total}${p.running ? ' running' : ''}`) });
  assert.deepStrictEqual(results.map((r) => [r.ok, r.warn, r.skip]), [[true, false, false], [true, true, false], [false, false, false], [false, false, false], [true, false, true]]);
  assert.match(results[3].detail, /no answer in 0 s/);
  assert.strictEqual(seen[0], '0/5 running');
  assert.strictEqual(seen[seen.length - 1], '5/5');
  assert.deepStrictEqual(summary(results), { passed: 1, warnings: 1, failed: 2, skipped: 1 });
  const text = report(results, { header: ['Computer: Mac mini'] });
  assert.match(text, /Result: 1 passed, 1 with a warning, 2 failed, 1 not applicable/);
  assert.match(text, /\[Internet\]\n✗ Throws: Tor is not on this drive/);
  assert.match(text, /! Warns: slow/);
  assert.match(text, /– Off: off/);
});
