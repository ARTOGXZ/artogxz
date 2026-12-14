'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { memoryOf, sizeOf, mb } = require('../app/lib/memuse');

test('memory use: sizes as top and Activity Monitor write them', () => {
  assert.strictEqual(sizeOf('4523M'), 4523 * 1024 ** 2);
  assert.strictEqual(sizeOf('812K+'), 812 * 1024);
  assert.strictEqual(sizeOf('1.5G'), 1.5 * 1024 ** 3);
  assert.strictEqual(sizeOf('n/a'), null);
  assert.strictEqual(mb(300 * 1024 ** 2), '300 MB');
  assert.strictEqual(mb(4.6 * 1024 ** 3), '4.6 GB');
});

test('memory use: the footprint on a Mac (top), RSS where top has none, working set on Windows', async () => {
  const calls = [];
  const mac = await memoryOf([101, 202], { platform: 'darwin', run: async (cmd, args) => {
    calls.push(cmd);
    if (cmd === 'top') return { code: 0, stdout: 'Processes: 400 total\nPID    MEM\n101    4523M\n' };
    return { code: 0, stdout: '  202  10240\n' };
  } });
  assert.deepStrictEqual(mac, { 101: 4523 * 1024 ** 2, 202: 10240 * 1024 });
  assert.deepStrictEqual(calls, ['top', 'ps']);
  const win = await memoryOf([7], { platform: 'win32', run: async () => ({ code: 0, stdout: '"llama-server.exe","7","Console","1","4,812,345 K"\r\n' }) });
  assert.deepStrictEqual(win, { 7: 4812345 * 1024 });
  const linux = await memoryOf([5, -1, 5], { platform: 'linux', run: async (_c, args) => ({ code: 0, stdout: args.includes('5') ? '5 2048\n' : '' }) });
  assert.deepStrictEqual(linux, { 5: 2048 * 1024 });
});

test('available memory on a Mac: free + inactive + speculative + purgeable pages from vm_stat', async () => {
  const { parseVmStat, availableMemory } = require('../app/lib/memuse');
  const text = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               3001.\nPages active:                           300000.\nPages inactive:                         250000.\nPages speculative:                        1000.\nPages wired down:                       200000.\nPages purgeable:                         20000.\n';
  assert.strictEqual(parseVmStat(text), (3001 + 250000 + 1000 + 20000) * 16384);
  assert.strictEqual(parseVmStat('nonsense'), null);
  assert.strictEqual(await availableMemory({ platform: 'linux', run: async () => ({ stdout: text }) }), null);
  assert.strictEqual(await availableMemory({ platform: 'darwin', run: async () => ({ stdout: text }) }), (3001 + 250000 + 1000 + 20000) * 16384);
  assert.strictEqual(await availableMemory({ platform: 'darwin', run: async () => { throw new Error('no vm_stat'); } }), null);
});
