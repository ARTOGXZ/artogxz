'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SecretFile, electronCipher } = require('../app/lib/secrets');
const { memoryCipher } = require('./fixtures/memory-cipher');

test('secrets are stored encrypted and read back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-sec-'));
  const cipher = memoryCipher();
  const s = new SecretFile({ dir, name: 'accounts', cipher, id: 'mac1' });
  s.set('gmail', { user: 'me@gmail.com', password: 'abcd efgh ijkl mnop' });
  const raw = fs.readFileSync(path.join(dir, 'accounts-mac1.enc'));
  assert.ok(!raw.toString('latin1').includes('abcd'), 'password not in plain text');
  assert.ok(!raw.toString('latin1').includes('gmail'), 'nothing readable');
  const again = new SecretFile({ dir, name: 'accounts', cipher, id: 'mac1' });
  assert.deepStrictEqual(again.get('gmail'), { user: 'me@gmail.com', password: 'abcd efgh ijkl mnop' });
  again.remove('gmail');
  assert.strictEqual(new SecretFile({ dir, name: 'accounts', cipher, id: 'mac1' }).get('gmail'), undefined);
});

test('another computer cannot read them, and its own file is separate', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-sec-'));
  new SecretFile({ dir, name: 'accounts', cipher: memoryCipher(), id: 'mac1' }).set('gmail', { password: 'x' });
  const other = new SecretFile({ dir, name: 'accounts', cipher: memoryCipher(), id: 'mac1' });
  assert.strictEqual(other.get('gmail'), undefined); // wrong key: treated as empty
  const pc = new SecretFile({ dir, name: 'accounts', cipher: memoryCipher(), id: 'pc2' });
  pc.set('gmail', { password: 'y' });
  assert.ok(fs.existsSync(path.join(dir, 'accounts-mac1.enc')), 'the Mac file is kept');
});

test('nothing is stored without a real key store', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-sec-'));
  const weak = electronCipher({ isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'basic_text' }, 'linux');
  assert.strictEqual(weak.available(), false);
  const s = new SecretFile({ dir, name: 'accounts', cipher: weak, id: 'x' });
  assert.throws(() => s.set('gmail', { password: 'x' }), /secure place/);
  assert.ok(electronCipher({ isEncryptionAvailable: () => true }, 'darwin').available());
  assert.ok(!electronCipher({ isEncryptionAvailable: () => false }, 'darwin').available());
});

