'use strict';
// End-to-end test of personal things while the vault is locked (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/privacy.e2e.js
// Checks: Work documents written before the vault was set up move into it (the plain file is
// removed); reminder texts are hidden on screen while locked and back when unlocked; the
// browser's sign-ins (cookies) are taken out while locked and come back when unlocked.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-privacy-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, browserStaySignedIn: true }));
const ok = (m) => console.log(`ok - ${m}`);
const PW = 'correct horse battery';

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  const cookies = () => app.evaluate(async ({ session }) => (await session.fromPartition('aeva-browser').cookies.get({})).map((c) => c.name));
  try {
    for (let i = 0; i < 80; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(500); }
    await win.evaluate(() => openPanelAndFocus());

    // Work documents before the vault: moved into it.
    await win.evaluate(() => pai.work('save', { v: 1, docs: [{ id: 'd1', name: 'secret plan.md', lang: 'markdown', text: 'my secret plan', updated: 1 }], active: 'd1' }));
    const plain = path.join(dataDir, 'chats', 'work.json');
    assert.ok(fs.existsSync(plain));
    assert.ok(!(await win.evaluate((pw) => pai.vault('create', pw), PW)).error);
    await win.waitForTimeout(300);
    assert.ok(!fs.existsSync(plain), 'the plain file is gone');
    assert.strictEqual((await win.evaluate(() => pai.work('load'))).docs[0].text, 'my secret plan');
    ok('Work documents written before the vault move into it (the plain file is removed)');

    // A reminder and a sign-in, then lock.
    const added = await win.evaluate(() => { const d = new Date(Date.now() + 3 * 3600 * 1000); const p = (n) => String(n).padStart(2, '0'); return pai.addReminder(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`, 'call the bank about my loan'); }); assert.ok(added.ok, JSON.stringify(added));
    await win.evaluate(() => pai.browserToggle(true));
    await win.waitForTimeout(800);
    await app.evaluate(async ({ session }) => { await session.fromPartition('aeva-browser').cookies.set({ url: 'https://mail.example.com/', name: 'SID', value: 'signed-in', expirationDate: Date.now() / 1000 + 3600 }); });
    await win.waitForTimeout(300);
    assert.ok((await cookies()).includes('SID'));
    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(1000);
    let timers = await win.evaluate(() => app.timers);
    assert.ok(timers.length === 1 && timers[0].text === 'Reminder', JSON.stringify(timers));
    assert.ok(!(await win.evaluate(() => document.body.innerText)).includes('call the bank'));
    ok('vault locked: the reminder\'s text isn\'t shown (its time is)');
    assert.ok(!(await cookies()).includes('SID'), 'signed out while locked');
    ok('vault locked: the browser\'s sign-ins are taken out');

    await win.evaluate((pw) => pai.vault('unlock', pw), PW);
    await win.waitForTimeout(1200);
    timers = await win.evaluate(() => app.timers);
    assert.strictEqual(timers[0].text, 'call the bank about my loan');
    assert.ok((await cookies()).includes('SID'), 'signed in again');
    ok('unlocked: the reminder\'s text and the sign-ins are back');

    // A plain Work file left from before (an older version, or made before the vault): moved in on unlock.
    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(400);
    fs.writeFileSync(plain, JSON.stringify({ v: 1, docs: [{ id: 'old1', name: 'old notes.md', lang: 'markdown', text: 'left over', updated: 1 }], active: 'old1' }));
    fs.writeFileSync(path.join(dataDir, 'chats', 'current.json'), JSON.stringify([{ role: 'user', parts: [{ type: 'text', text: 'an old question' }], display: { text: 'an old question' } }, { role: 'assistant', parts: [{ type: 'text', text: 'an old answer' }], display: { text: 'an old answer' } }]));
    await win.evaluate((pw) => pai.vault('unlock', pw), PW);
    await win.waitForTimeout(1500);
    assert.ok(!fs.existsSync(plain) && !fs.existsSync(path.join(dataDir, 'chats', 'current.json')), 'plain files removed');
    const names = (await win.evaluate(() => pai.work('load'))).docs.map((d) => d.name);
    assert.deepStrictEqual(names, ['secret plan.md', 'old notes.md']);
    assert.ok(await win.evaluate(() => ws.docs.some((d) => d.name === 'old notes.md')), 'shown in the Work tab');
    ok('plain Work documents and a chat left on the drive are moved into the vault when it is unlocked (the plain files removed)');
  } finally {
    await app.close();
  }
  console.log('all privacy checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
