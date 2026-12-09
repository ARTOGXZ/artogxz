'use strict';
// End-to-end test of the morning summary and the vault lock (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/brieflock.e2e.js
// The summary holds mail and calendar. With a vault set up and locked: the window and a paired
// phone get "locked" instead of it, the start screen card shows no counts and offers Unlock;
// unlocked, it is shown; locked again, hidden again.
const { _electron } = require('playwright');
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SecretFile } = require('../../app/lib/secrets');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-brieflock-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
const remotePort = 18000 + Math.floor(Math.random() * 1000);
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, remoteAccess: true, remotePort, briefTime: '23:59' }));

// The same stand-in key store the app uses with PORTABLE_AI_TEST_KEYSTORE.
const key = crypto.createHash('sha256').update('e2e-key').digest();
const cipher = {
  available: () => true,
  encrypt(str) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); const body = Buffer.concat([c.update(str, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); },
  decrypt(b) { const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); },
};
const SECRET = 'Payslip from Acme Corp';
new SecretFile({ dir: dataDir, name: 'brief', cipher }).set('latest', {
  at: new Date().toISOString(), important: [{ from: 'HR', subject: SECRET, summary: 'your salary', open: null }], jobs: [], orders: [], careful: [],
  calendar: [{ title: 'Doctor appointment', start: new Date().toISOString(), end: new Date().toISOString() }], errors: [], counts: { mails: 1 }, seconds: 1,
});
new SecretFile({ dir: dataDir, name: 'accounts', cipher }).set('gmail', { email: 'x@example.com', token: 'stand-in' });

const ok = (m) => console.log(`ok - ${m}`);

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  try {
    for (let i = 0; i < 80; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(500); }
    await win.evaluate(() => openPanelAndFocus());
    assert.strictEqual((await win.evaluate(() => pai.getBrief())).important[0].subject, SECRET, 'no vault yet: shown as before');

    // A vault, locked.
    assert.ok(!(await win.evaluate(() => pai.vault('create', 'correct horse battery'))).error);
    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(500);
    let got = await win.evaluate(() => pai.getBrief());
    assert.deepStrictEqual(got, { locked: true });
    const card = await win.evaluate(() => { renderWelcome(); return document.querySelector('.brief-card').textContent; });
    assert.match(card, /Locked\. Unlock your vault to see it\.Unlock/, card);
    assert.ok(!/important|event/.test(card), 'no counts');
    assert.strictEqual(await win.evaluate(() => app.brief.counts), null);
    const page = await win.evaluate(() => document.body.innerText);
    assert.ok(!page.includes(SECRET) && !page.includes('Doctor appointment'), 'nothing of it on screen');
    ok('vault locked: the window gets "locked", the card shows no counts and offers Unlock');

    // Unlocked: shown; locked again: hidden.
    await win.evaluate(() => pai.vault('unlock', 'correct horse battery'));
    await win.waitForTimeout(500);
    got = await win.evaluate(() => pai.getBrief());
    assert.strictEqual(got.important[0].subject, SECRET);
    assert.ok(await win.evaluate(() => app.brief.counts && app.brief.counts.important === 1));
    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(500);
    assert.deepStrictEqual(await win.evaluate(() => pai.getBrief()), { locked: true });
    assert.strictEqual(await win.evaluate(() => app.brief.counts), null);
    ok('unlocked it is shown; locked again it is hidden again');
    // A paired phone: locked too.
    await win.evaluate(() => pai.vault('unlock', 'correct horse battery'));
    await win.waitForTimeout(400);
    const info = await win.evaluate(() => pai.remote('info'));
    const base = `http://127.0.0.1:${remotePort}`;
    const res = await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', Origin: base }, body: JSON.stringify({ code: info.code }) }).catch((e) => ({ status: 0, e }));
    if (res.status === 200) {
      const cookie = res.headers.get('set-cookie').split(';')[0];
      await win.evaluate(() => pai.vault('lock'));
      await win.waitForTimeout(400);
      const b = await (await fetch(`${base}/api/brief`, { headers: { Cookie: cookie, Origin: base } })).json();
      assert.ok(!JSON.stringify(b).includes(SECRET), JSON.stringify(b).slice(0, 200));
      assert.deepStrictEqual(b.brief, { locked: true });
      ok('a paired phone gets "locked" too');
    } else {
      throw new Error(`pairing answered ${res.status}`);
    }

  } finally {
    await app.close();
  }
  console.log('all morning-summary lock checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
