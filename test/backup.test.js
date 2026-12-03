'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { backup, list, inside } = require('../app/lib/backup');

function fakeVault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-vault-'));
  fs.writeFileSync(path.join(dir, 'vault.key'), 'KEY');
  fs.writeFileSync(path.join(dir, 'index.enc'), 'INDEX');
  fs.mkdirSync(path.join(dir, 'items'));
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(dir, 'items', `${i}.pav`), Buffer.alloc(1000 + i));
  return dir;
}

test('backup: copies the encrypted vault as it is, keeps the newest 3', () => {
  const vaultDir = fakeVault();
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-backups-'));
  const names = [];
  for (let d = 1; d <= 5; d++) names.push(backup({ vaultDir, dest, now: new Date(2026, 11, d, 7, 5) }).name);
  assert.strictEqual(names[0], 'Aeva vault backup 2026-12-01 07.05');
  assert.deepStrictEqual(list(dest), names.slice(2));
  const copy = path.join(dest, names[4]);
  assert.strictEqual(fs.readFileSync(path.join(copy, 'vault.key'), 'utf8'), 'KEY');
  assert.strictEqual(fs.readFileSync(path.join(copy, 'items', '2.pav')).length, 1002);
  // Same minute twice: a second name, not an overwrite.
  const again = backup({ vaultDir, dest, now: new Date(2026, 11, 5, 7, 5) });
  assert.match(again.name, /\(2\)$/);
  // Nothing left half-written.
  assert.ok(!fs.readdirSync(dest).some((n) => n.endsWith('.partial')));
});

test('backup: refuses without a vault, without the folder, or inside the vault', () => {
  const vaultDir = fakeVault();
  assert.throws(() => backup({ vaultDir: fs.mkdtempSync(path.join(os.tmpdir(), 'x-')), dest: os.tmpdir() }), /no vault/);
  assert.throws(() => backup({ vaultDir, dest: path.join(os.tmpdir(), 'no-such-folder-aeva') }), /can't be found/);
  assert.throws(() => backup({ vaultDir, dest: path.join(vaultDir, 'items') }), /outside the vault/);
  assert.ok(inside('/a/b/c', '/a/b'));
  assert.ok(!inside('/a/bc', '/a/b'));
});
