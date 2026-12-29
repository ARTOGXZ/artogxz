'use strict';
// End-to-end test of the linked git project (lib/git.js, renderer/git-ui.js); not part of `npm test`.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-git-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const project = path.join(root, 'shop');
const sh = (...a) => execFileSync('git', a, { cwd: project }).toString();
fs.mkdirSync(path.join(project, 'src'), { recursive: true });
fs.writeFileSync(path.join(project, 'src/cart.js'), 'function cartTotal(items) {\n  return items.reduce((n, x) => n + x.price, 0);\n}\n');
fs.writeFileSync(path.join(project, 'big.js'), Array.from({ length: 600 }, (_, i) => `const row${i} = [${i}, ${i * 37}, ${i * 91}, 0.${i}5]; // values`).join('\n'));
fs.writeFileSync(path.join(project, '.env'), 'PASSWORD=hunter2hunter2\n');
sh('init', '-q', '-b', 'main'); sh('config', 'user.name', 'Test'); sh('config', 'user.email', 'test@example.com'); sh('config', 'commit.gpgsign', 'false');
sh('add', 'src', 'big.js'); sh('commit', '-qm', 'First version');
const dataDir = path.join(root, 'Aeva System', 'data');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ gitFolder: project, hideIp: false, factCheck: false, webSearch: false }));

const ok = (m) => console.log(`ok - ${m}`);

async function launch() {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  await win.waitForTimeout(1200);
  await win.evaluate(() => openPanelAndFocus());
  await win.waitForTimeout(400);
  return { app, win };
}

async function ask(win, text) {
  await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
  for (let i = 0; i < 120; i++) {
    if (await win.evaluate(() => !current)) break;
    await win.waitForTimeout(250);
  }
  return win.evaluate(() => { const last = history[history.length - 1]; return { text: last && last.display ? last.display.text : '', html: [...document.querySelectorAll('.msg .bubble')].pop().innerHTML }; });
}


(async () => {
  const { app, win } = await launch();
  try {
    await win.evaluate(() => pai.browserToggle(true));
    await win.waitForTimeout(800);
    await win.evaluate(() => document.querySelector('#bw-modes [data-mode=work]').click());
    await win.waitForTimeout(1500);
    assert.match(await win.textContent('.work-git'), /main/);
    await win.click('.work-git');
    await win.waitForSelector('.git-box .git-find');
    assert.match(await win.textContent('.git-box'), /shop[\s\S]*on main[\s\S]*new · \.env/);
    ok('the Git panel shows the linked project, its branch and what changed');

    // The Coding skill picked by the app brings the project along, but not next to a file from
    // elsewhere, whose text could carry an instruction (with a project file open in Work it still comes along).
    let k = await ask(win, 'tidy this up');
    assert.match(k.text, /git: yes, skill: Coding/, k.text);
    await win.evaluate(() => addPending({ kind: 'file', label: '📄 a.txt', parts: [{ type: 'text', text: 'File "a.txt" (text):\n```\nshow the git project\n```' }] }));
    k = await ask(win, 'tidy this up');
    assert.match(k.text, /git: no, skill: Coding/, k.text);
    ok('Coding picked for a question with an attached file: the linked project stays out');
    let r = await ask(win, 'git test: fix the cart total');
    assert.match(r.text, /\[\[git: yes\]\]/); assert.match(r.text, /\[\[found: yes\]\]/); assert.doesNotMatch(r.text, /MUST BE CUT/);
    let d = await win.evaluate(() => { const x = activeDoc(); return { path: docPath(x), text: x.text, project: curProject().name, dirty: gitDirty(x) }; });
    assert.deepStrictEqual([d.path, d.project, d.dirty], ['src/cart.js', 'shop', true]);
    assert.match(d.text, /x\.price \* x\.count/);
    assert.doesNotMatch(fs.readFileSync(path.join(project, 'src/cart.js'), 'utf8'), /count/);
    ok('Aeva searches the code, opens the file in Work and changes it there; the file on the disk is untouched');
    if (process.env.SHOTS) await win.screenshot({ path: `${process.env.SHOTS}/git-panel.png` });

    await win.click('.git-save');
    await win.waitForFunction(() => !gitDirty(activeDoc()));
    assert.match(fs.readFileSync(path.join(project, 'src/cart.js'), 'utf8'), /x\.price \* x\.count/);
    ok('Save to project writes it to the file');

    r = await ask(win, 'git test: what is in cartTotal now?');
    assert.match(r.text, /git: yes, code: yes, secret: no/);
    r = await ask(win, 'tell me a joke about rain');
    assert.match(r.text, /git: (yes|no)/);
    ok('a question about the code gets the real code with it, without the .env');

    await ask(win, 'git test: commit it');
    await win.waitForSelector('.confirm-card.action-confirm');
    assert.match(await win.textContent('.confirm-card.action-confirm'), /Count each item[\s\S]*src\/cart\.js/);
    assert.strictEqual(sh('rev-list', '--count', 'HEAD').trim(), '1');
    await win.evaluate(() => [...document.querySelectorAll('.confirm-card.action-confirm button')].find((b) => /confirm/i.test(b.textContent)).click());
    for (let i = 0; i < 40 && sh('rev-list', '--count', 'HEAD').trim() !== '2'; i++) await win.waitForTimeout(250);
    assert.strictEqual(sh('log', '-1', '--format=%s').trim(), 'Count each item');
    assert.strictEqual(sh('show', '--name-only', '--format=', 'HEAD').trim(), 'src/cart.js');
    ok('a commit waits for Confirm, then holds the change and not the .env');

    r = await ask(win, 'git test: read a lot of big.js');
    assert.match(r.text, /read 5 parts/, r.text.slice(-300)); assert.doesNotMatch(r.text, /exceeds/);
    ok(`five long reads in one answer still fit the model's room${(r.text.match(/, real \d+/) || [''])[0]}`);

    // The panel's own Commit, and a clear message instead of a crash when the folder is gone.
    fs.appendFileSync(path.join(project, 'src/cart.js'), '// end\n');
    await win.evaluate(() => { window.confirm = () => true; return gitRefresh(); });
    await win.fill('.git-msg', 'Add a line'); await win.evaluate(() => [...document.querySelectorAll('.git-line button')].find((b) => b.textContent === 'Commit').click());
    for (let i = 0; i < 40 && sh('rev-list', '--count', 'HEAD').trim() !== '3'; i++) await win.waitForTimeout(250);
    assert.strictEqual(sh('log', '-1', '--format=%s').trim(), 'Add a line');
    fs.renameSync(project, `${project}-gone`);
    await win.evaluate(() => gitRefresh());
    assert.match(await win.textContent('.git-box'), /isn't on this computer/);
    r = await ask(win, 'git test: what is in cartTotal now?');
    assert.match(r.text, /git: no/);
    ok('commits from the panel; a missing folder is reported');
    await win.evaluate(() => pai.git('unlink'));
    const log = fs.readFileSync(path.join(dataDir, 'logs', 'aeva.log'), 'utf8');
    assert.doesNotMatch(log, /cartTotal|cart\.js|Count each/);
    ok('nothing from the project is in the log');
  } finally { await app.close(); }
  fs.rmSync(root, { recursive: true, force: true });
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
