'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Vault } = require('../app/lib/vault');
const { VaultFiles } = require('../app/lib/vaultfiles');
const FileTags = require('../app/renderer/filetags');

async function setup() {
  const vault = new Vault({ dir: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-vf-')), 'AI Vault'), kdf: { N: 2 ** 10, r: 8, p: 1 } });
  await vault.create('a long test password');
  let t = Date.UTC(2026, 11, 9, 10, 0, 0);
  return { vault, files: new VaultFiles({ vault, now: () => (t += 1000) }) };
}
const ops = (s) => FileTags.parse(s);

test('vault files: folder, file, edit, move and delete inside Files; earlier versions kept', async () => {
  const { vault, files } = await setup();
  for (const o of ops('<vault_folder path="A/B"/><vault_file path="A/B/x.txt">one\ntwo</vault_file>')) assert.ok((await files.apply(o)).ok);
  assert.ok(vault.find('Files/A/B/.folder'));
  assert.strictEqual(await vault.readText('Files/A/B/x.txt'), 'one\ntwo');
  let r = await files.apply(ops('<vault_file path="A/B/x.txt">three</vault_file>')[0]);
  assert.ok(r.ok && r.replaced);
  r = await files.apply(ops('<vault_edit path="A/B/x.txt"><find>three</find><replace>four</replace></vault_edit>')[0]);
  assert.ok(r.ok);
  assert.strictEqual(await vault.readText('Files/A/B/x.txt'), 'four');
  const versions = vault.list('.versions/Files/A/B/').map((x) => x.rel);
  assert.strictEqual(versions.length, 2, versions.join(', '));
  r = await files.apply(ops('<vault_edit path="A/B/x.txt"><find>nope</find><replace>x</replace></vault_edit>')[0]);
  assert.ok(!r.ok && /wasn't found/.test(r.message));
  assert.ok(!(await files.apply(ops('<vault_edit path="A/none.txt"><find>a</find><replace>b</replace></vault_edit>')[0])).ok);
  // A whole folder moves.
  assert.ok((await files.apply(ops('<vault_move from="A/B" to="C"/>')[0])).ok);
  assert.strictEqual(await vault.readText('Files/C/x.txt'), 'four');
  assert.ok(!vault.find('Files/A/B/x.txt'));
  await files.apply(ops('<vault_file path="D.txt">d</vault_file>')[0]);
  assert.ok(!(await files.apply(ops('<vault_move from="D.txt" to="C/x.txt"/>')[0])).ok, 'nothing is overwritten by a move');
  // Delete a folder: its files kept in versions first.
  assert.ok((await files.apply(ops('<vault_delete path="C"/>')[0])).ok);
  assert.strictEqual(vault.list('Files/C/').length, 0);
  assert.ok(vault.list('.versions/Files/C/').length >= 1);
});

test('vault files: locked vault refused; the prompt lists files and includes a named one', async () => {
  const { vault, files } = await setup();
  await files.apply(ops('<vault_file path="Recipes/pasta.md">boil water</vault_file>')[0]);
  await files.apply(ops('<vault_file path="Notes/x.bin">zz</vault_file>')[0]);
  const block = await files.promptBlock('please update pasta.md');
  assert.match(block, /Folders: Notes, Recipes/);
  assert.match(block, /- Recipes\/pasta\.md/);
  assert.match(block, /Contents of "Recipes\/pasta\.md":\n```\nboil water\n```/);
  assert.ok(!/Contents of "Notes/.test(block));
  vault.lock();
  const r = await files.apply(ops('<vault_file path="a.txt">x</vault_file>')[0]);
  assert.ok(!r.ok && /locked/.test(r.message));
  assert.strictEqual(await files.promptBlock('x'), '');
});
