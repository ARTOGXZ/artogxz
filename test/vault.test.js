'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Vault, cleanRel } = require('../app/lib/vault');

const FAST = { N: 2 ** 10, r: 8, p: 1 }; // the real vault uses N = 2^17
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pai-vault-'));
const newVault = (dir = path.join(tmp(), 'AI Vault'), tmpRoot = tmp()) => new Vault({ dir, kdf: FAST, tmpRoot });
const allBytes = (dir) => fs.readdirSync(dir, { recursive: true })
  .map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile())
  .map((f) => fs.readFileSync(f)).reduce((a, b) => Buffer.concat([a, b]), Buffer.alloc(0));

test('creates a vault, gives a recovery code, and opens only with the right password', async () => {
  const v = newVault();
  const code = await v.create('correct horse battery');
  assert.match(code, /^[A-Z2-7]{4}(-[A-Z2-7]{4}){7}$/);
  await v.writeText('Files/Bank/Account details.txt', 'IBAN DE89 3704 0044 0532 0130 00');
  v.lock();
  assert.strictEqual(v.unlocked, false);
  await assert.rejects(() => v.readText('Files/Bank/Account details.txt'), /locked/);
  await assert.rejects(() => v.unlock('wrong password'), /Wrong password/);
  await v.unlock('correct horse battery');
  assert.strictEqual(await v.readText('Files/Bank/Account details.txt'), 'IBAN DE89 3704 0044 0532 0130 00');
});

test('nothing readable is left on the drive: no contents, no file or folder names', async () => {
  const v = newVault();
  await v.create('correct horse battery');
  await v.writeText('Files/Passport scan notes.md', 'Passport number X1234567');
  await v.writeText('About me.md', '- Name is Arto');
  const disk = allBytes(v.dir).toString('latin1');
  for (const secret of ['X1234567', 'Passport', 'Arto', 'About me', 'Files']) assert.ok(!disk.includes(secret), `"${secret}" found on disk`);
  const names = fs.readdirSync(v.dir, { recursive: true }).join(' ');
  assert.doesNotMatch(names, /Passport|About/);
});

test('a forgotten password can be reset with the recovery code', async () => {
  const dir = path.join(tmp(), 'AI Vault');
  const v = newVault(dir);
  const code = await v.create('first password!');
  await v.writeText('Files/a.txt', 'hello');
  v.lock();
  const again = newVault(dir);
  await assert.rejects(() => again.recover('AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH', 'new password!'), /recovery code is not right/);
  await again.recover(code.toLowerCase().replace(/-/g, ' '), 'new password!');
  assert.strictEqual(await again.readText('Files/a.txt'), 'hello');
  again.lock();
  await assert.rejects(() => again.unlock('first password!'), /Wrong password/);
  await again.unlock('new password!');
});

test('changing the password needs the old one', async () => {
  const v = newVault();
  await v.create('old password 1');
  await assert.rejects(() => v.changePassword('not it', 'new password 2'), /Wrong password/);
  await v.changePassword('old password 1', 'new password 2');
  v.lock();
  await v.unlock('new password 2');
  await assert.rejects(() => v.changePassword('new password 2', 'short'), /at least 10/);
  await assert.rejects(() => v.changePassword('new password 2', 'Password2024!'), /common password/);
});

test('large files are streamed in and out intact', async () => {
  const v = newVault();
  await v.create('correct horse battery');
  const src = path.join(tmp(), 'scan.pdf');
  const data = crypto.randomBytes(5 * 1024 * 1024 + 123);
  fs.writeFileSync(src, data);
  await v.importFile(src, 'Files/Documents/scan.pdf', 'application/pdf');
  const empty = path.join(tmp(), 'empty.txt');
  fs.writeFileSync(empty, '');
  await v.importFile(empty, 'Files/empty.txt', 'text/plain');
  const out = path.join(tmp(), 'out.pdf');
  await v.exportFile('Files/Documents/scan.pdf', out);
  assert.ok(fs.readFileSync(out).equals(data));
  const out2 = path.join(tmp(), 'out.txt');
  await v.exportFile('Files/empty.txt', out2);
  assert.strictEqual(fs.readFileSync(out2).length, 0);
  assert.deepStrictEqual(v.list('Files/').map((f) => f.rel).sort(), ['Files/Documents/scan.pdf', 'Files/empty.txt']);
});

test('detects files changed or swapped outside the app', async () => {
  const v = newVault();
  await v.create('correct horse battery');
  await v.writeText('Files/a.txt', 'aaaa');
  await v.writeText('Files/b.txt', 'bbbb');
  const a = v.find('Files/a.txt');
  const b = v.find('Files/b.txt');
  // Swap the two encrypted files: the item id is bound into each one.
  const pa = v.blobPath(a.id);
  const pb = v.blobPath(b.id);
  const ba = fs.readFileSync(pa);
  fs.writeFileSync(pa, fs.readFileSync(pb));
  fs.writeFileSync(pb, ba);
  await assert.rejects(() => v.readText('Files/a.txt'), /damaged or was changed/);
  // Flip one byte.
  const bytes = fs.readFileSync(pa);
  bytes[20] ^= 1;
  fs.writeFileSync(pa, bytes);
  await assert.rejects(() => v.exportFile('Files/a.txt', path.join(tmp(), 'x')), /damaged or was changed/);
});

test('temporary copies for opening files are deleted when the vault locks', async () => {
  const tmpRoot = tmp();
  const v = newVault(path.join(tmp(), 'AI Vault'), tmpRoot);
  await v.create('correct horse battery');
  await v.writeText('Files/letter.txt', 'private');
  const opened = await v.exportTemp('Files/letter.txt');
  assert.strictEqual(fs.readFileSync(opened, 'utf8'), 'private');
  assert.ok(opened.startsWith(tmpRoot));
  v.lock();
  assert.strictEqual(fs.existsSync(opened), false);
  assert.deepStrictEqual(fs.readdirSync(tmpRoot), []);
});

test('move, remove and path checks', async () => {
  const v = newVault();
  await v.create('correct horse battery');
  await v.writeText('Files/x.txt', 'x');
  await v.move('Files/x.txt', 'Files/Old/x.txt');
  assert.strictEqual(await v.readText('Files/Old/x.txt'), 'x');
  await v.remove('Files/Old/x.txt');
  assert.strictEqual(v.list().length, 0);
  assert.strictEqual(fs.readdirSync(path.join(v.dir, 'items')).length, 0, 'the encrypted file is deleted too');
  for (const bad of ['../x', 'Files/../../x', '/etc/passwd', 'Files//x', '']) assert.throws(() => cleanRel(bad), /Invalid vault path/);
});

test('derived keys: only while unlocked, stable across unlocks and password changes, different per label', async () => {
  const v = newVault();
  const recovery = await v.create('first password');
  const a = v.deriveKey('tailnet');
  assert.strictEqual(a.length, 32);
  assert.notDeepStrictEqual(a, v.deriveKey('something else'));
  v.lock();
  assert.throws(() => v.deriveKey('tailnet'), /locked/);
  await v.unlock('first password');
  assert.deepStrictEqual(v.deriveKey('tailnet'), a);
  await v.changePassword('first password', 'second password');
  assert.deepStrictEqual(v.deriveKey('tailnet'), a); // the data key stays; only its lock changes
  v.lock();
  await v.recover(recovery, 'third password');
  assert.deepStrictEqual(v.deriveKey('tailnet'), a);
});

test('password rules: length, common passwords (with digits added), runs, repeats, mixed kinds; enforced by create, change and recover', async () => {
  const R = require('../app/renderer/pwrules');
  const bad = {
    'short1!': /at least 10/,
    'Password2024!': /common password/,
    'P@ssw0rd123': /common password/,
    'iloveyouiloveyou': /common password/,
    'qwerty123456': /common password|run/,
    '1234567890': /run/,
    'qwertyuiop1': /run/,
    'aaaaaaaaaaaa': /different characters/,
    'abababababab': /different characters/,
    'lowercaseonly': /Mix in/,
  };
  for (const [pw, why] of Object.entries(bad)) assert.match(R.problem(pw), why, pw);
  for (const pw of ['correct horse battery', 'Bengaluru-Mac-77', 'lemonpasta42', 'Tr0ub4dor&3x']) assert.strictEqual(R.problem(pw), '', pw);
  assert.strictEqual(R.strength('lemonpasta42'), 2);
  assert.strictEqual(R.strength('correct horse battery'), 3);
  const v = newVault();
  await assert.rejects(() => v.create('password1234'), /common password/);
  assert.strictEqual(v.exists(), false, 'nothing was created');
  const code = await v.create('correct horse battery');
  await assert.rejects(() => v.recover(code, '1234567890'), /run/);
});
