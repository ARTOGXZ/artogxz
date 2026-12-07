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
