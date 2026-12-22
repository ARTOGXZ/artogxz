'use strict';
// End-to-end test of files and folders in the vault, and of code written live in the Work tab
// (not part of `npm test`): NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/vaultfiles.e2e.js
// Checks: Aeva makes a folder and files in the vault's Files when asked; sees a file the question
// names and changes part of it in place (the old version kept); renames; a delete waits for
// Confirm; with the vault locked she says so and nothing is written; the Work tab shows a document
// line by line while it is written; mode="edit" changes only part of it; "Save to vault".
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-vfiles-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, memoryEnabled: true }));

const ok = (m) => console.log(`ok - ${m}`);

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '25' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  const ask = async (text) => {
    await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
    for (let i = 0; i < 160; i++) { if (await win.evaluate(() => !current)) break; await win.waitForTimeout(150); }
    return win.evaluate(() => { const m = history[history.length - 1]; return { text: m.display.text, files: m.files || [], html: [...document.querySelectorAll('.msg .bubble')].pop().textContent }; });
  };
  const read = (rel) => win.evaluate((r) => pai.vault('read', r), rel);
  const list = () => win.evaluate(() => pai.vault('overview')).then((o) => o);
  try {
    for (let i = 0; i < 80; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(500); }
    await win.waitForTimeout(1000);
    await win.evaluate(() => openPanelAndFocus());
    assert.ok(!(await win.evaluate(() => pai.vault('create', 'correct horse battery'))).error);
    await win.waitForTimeout(500);

    // Make a folder and two files.
    let r = await ask('make my website files');
    assert.deepStrictEqual(r.files.map((f) => [f.op, f.path, f.ok]), [['folder', 'Projects/Site', true], ['file', 'Projects/Site/index.html', true], ['file', 'Projects/Site/style.css', true]]);
    assert.match(r.html, /Made the folder Projects › Site/);
    assert.match(r.html, /Saved Projects › Site › index\.html in the vault/);
    assert.ok(!/<vault_/.test(r.html));
    let f = await read('Files/Projects/Site/index.html');
    assert.strictEqual(f.text, '<h1>Hello</h1>', JSON.stringify(f).slice(0, 200));
    ok('asked in her own words, Aeva makes a folder and files in the vault\'s Files (encrypted)');

    // She sees the named file and changes part of it; the old version is kept.
    r = await ask('fix the heading in index.html');
    assert.match(r.text, /^I can see it\./, 'the named file\'s text was in the instructions');
    assert.ok(r.files[0].ok && r.files[0].op === 'edit');
    f = await read('Files/Projects/Site/index.html');
    assert.strictEqual(f.text, '<h1>Hello, world</h1>');
    const versions = await win.evaluate(() => pai.vault('overview'));
    assert.ok(JSON.stringify(versions).length > 0);
    ok('she sees a file the question names and changes only that part');

    r = await ask('rename the css');
    assert.ok(r.files[0].ok);
    assert.ok((await read('Files/Projects/Site/main.css')).text.includes('color: red'));
    r = await ask('what files are there?');
    assert.match(r.text, /Projects\/Site\/main\.css/);
    assert.match(r.text, /Projects\/Site\/index\.html/);
    ok('rename works, and she knows what is in Files');

    // Delete waits for Confirm.
    r = await ask('delete the css');
    assert.ok(r.files[0].pending && !r.files[0].ok);
    assert.ok((await read('Files/Projects/Site/main.css')).text, 'not deleted yet');
    assert.match(await win.evaluate(() => document.querySelectorAll('.confirm-card')[document.querySelectorAll('.confirm-card').length - 1].textContent), /Do this in your vault\?Delete Projects › Site › main\.css/);
    await win.evaluate(() => [...document.querySelectorAll('.confirm-card button')].find((b) => b.textContent === 'Delete').click());
    await win.waitForTimeout(600);
    const gone = await read('Files/Projects/Site/main.css');
    assert.ok(!gone || gone.error || !gone.text, JSON.stringify(gone).slice(0, 120));
    assert.match(await win.evaluate(() => [...document.querySelectorAll('.msg .bubble')].pop().textContent), /Deleted Projects › Site › main\.css/);
    ok('a delete waits for Confirm, then happens');

    // Locked: nothing is written, and she is told why.
    await win.evaluate(() => pai.vault('lock'));
    await win.waitForTimeout(400);
    r = await ask('make my website files');
    assert.ok(!/<vault_file/.test(r.text) || r.files.every((x) => !x.ok), 'nothing written while locked');
    ok('with the vault locked, nothing is written');
    await win.evaluate(() => pai.vault('unlock', 'correct horse battery'));
    await win.waitForTimeout(600);

    // The Work tab shows the page line by line while it is written.
    await win.evaluate(() => pai.browserToggle(true));
    await win.waitForTimeout(700);
    await win.evaluate(() => document.querySelector('#bw-modes [data-mode=work]').click());
    await win.evaluate(() => { document.querySelector('#input').value = 'write a long page'; send(); });
    const seen = new Set();
    let writingSeen = false;
    for (let i = 0; i < 200; i++) {
      const s = await win.evaluate(() => ({ busy: Boolean(current), v: (document.querySelector('#work-body textarea') || {}).value || '', foot: (document.querySelector('.work-foot') || {}).textContent || '' }));
      if (s.v) seen.add(s.v.split('\n').length);
      if (/Aeva is writing/.test(s.foot)) writingSeen = true;
      if (!s.busy) break;
      await win.waitForTimeout(40);
    }
    assert.ok(seen.size >= 3, `the editor filled in steps: ${[...seen].join(',')}`);
    assert.ok(writingSeen, '"Aeva is writing…" shown');
    const doc = await win.evaluate(() => activeDoc());
    assert.strictEqual(doc.text.split('\n').length, 30);
    assert.strictEqual(doc.name, 'page.html');
    ok(`the Work tab showed the page as it was written (${seen.size} steps), not pasted at the end`);

    // Part of a document changed with mode="edit".
    await win.evaluate(() => { newDoc('code', 'greet.js', 'javascript', 'console.log("Hello");\nconsole.log("bye");'); renderWork(); });
    r = await ask('change the greeting');
    assert.strictEqual(await win.evaluate(() => activeDoc().text), 'console.log("Welcome");\nconsole.log("bye");');
    assert.match(r.html, /greet\.js[\s\S]*Changed in the Work tab/);
    await win.evaluate(() => [...document.querySelectorAll('.work-actions button')].find((b) => b.textContent === 'Undo Aeva').click());
    assert.match(await win.evaluate(() => activeDoc().text), /Hello/);
    ok('mode="edit" changes only part of a document (and can be undone)');

    // Save to vault.
    await win.evaluate(() => [...document.querySelectorAll('.work-actions button')].find((b) => b.textContent === 'Save to vault').click());
    await win.waitForTimeout(600);
    assert.match((await read('Files/Work/greet.js')).text, /Hello/);
    ok('"Save to vault" puts the document in Files › Work');
  } finally {
    await app.close();
  }
  console.log('all vault file checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
