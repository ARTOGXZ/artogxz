'use strict';
// End-to-end test of the browser pane's and Work tab's layout; not part of `npm test`.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-layout-e2e-'));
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



(async () => {
  const { app, win } = await launch();
  // Every control in the pane that shows but can't be used: cut off at the side, or too small to hit.
  // Lists that scroll sideways are left out.
  const problems = () => win.evaluate(() => {
    const f = document.querySelector('#browser-frame').getBoundingClientRect();
    const bad = [];
    for (const e of document.querySelectorAll('#browser-frame button, #browser-frame select, #browser-frame input')) {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const id = e.id || e.getAttribute('aria-label') || e.textContent;
      if (!e.closest('.work-tabs, .work-folders, #bw-bookmarks') && (r.right > f.right + 1 || r.left < f.left - 1)) bad.push(`cut off: ${id}`);
      if (r.height < 24) bad.push(`${Math.round(r.height)} px high: ${id}`);
      if (e.tagName === 'INPUT' && r.width < 80) bad.push(`${Math.round(r.width)} px wide: ${id}`);
      if (!(e.getAttribute('aria-label') || e.textContent.trim())) bad.push(`no name: ${e.className}`);
    }
    return bad;
  });
  try {
    await win.evaluate(() => pai.browserToggle(true));
    await win.waitForSelector('#browser-frame:not([hidden])');
    await win.click('#bw-modes [data-mode=work]');
    await win.click('#work-sub [data-sub=design]'); // a real click: the switch is on the screen
    await win.waitForSelector('.work-start');
    assert.strictEqual(await win.getAttribute('#work-sub [data-sub=design]', 'aria-selected'), 'true');
    await win.press('#work-sub [data-sub=design]', 'ArrowLeft');
    assert.strictEqual(await win.evaluate(() => workSub), 'docs');
    ok('Documents | Design is on the screen, works with a click and with the arrow keys');

    await win.evaluate(() => {
      useProject('A project with quite a long name'); addFolder('Scenes');
      for (let i = 0; i < 12; i++) newDoc('note', `Idea number ${i}.md`, 'markdown', 'x', '');
      const d = newDoc('code', 'app.js', 'javascript', 'console.log(1)', '');
      keepVersion(d, d.text, d.spec, 'saved');
      newDoc('code', 'Logo.svg', 'svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><circle cx="4" cy="4" r="3"/></svg>', '');
    });
    await win.addStyleTag({ content: '#browser-frame { right: auto !important; width: var(--test-w) !important; }' });
    for (const w of [360, 420, 640, 1000]) {
      await win.evaluate((x) => document.body.style.setProperty('--test-w', `${x}px`), w);
      for (const [name, sub, git] of [['app.js', 'docs', true], ['app.js', 'docs', false], ['Logo.svg', 'design', false]]) {
        await win.evaluate(([n, s, g]) => { gitShown = g; setWorkSub(s, false); ws.active = findDoc(n).id; renderWork(); }, [name, sub, git]);
        assert.deepStrictEqual(await problems(), [], `${name} at ${w} px`);
      }
      await win.click('#bw-modes [data-mode=web]');
      assert.deepStrictEqual(await problems(), [], `the browser at ${w} px`);
      await win.click('#bw-modes [data-mode=work]');
    }
    ok('nothing is cut off or too small at 360, 420, 640 and 1000 px');

    await win.evaluate(() => { setWorkSub('docs', false); ws.active = findDoc('app.js').id; renderWork(); });
    await win.focus('#work-body .work-more-btn');
    await win.keyboard.press('Enter');
    assert.strictEqual(await win.evaluate(() => document.activeElement.textContent), 'Save version');
    await win.keyboard.press('ArrowDown');
    assert.strictEqual(await win.evaluate(() => document.activeElement.textContent), 'Copy');
    await win.keyboard.press('Escape');
    assert.ok(await win.evaluate(() => document.querySelector('#work-body .work-menu').hidden && document.activeElement.classList.contains('work-more-btn')));
    await win.click('#work-body .work-more-btn');
    await win.click('.work-foot');
    assert.ok(await win.evaluate(() => document.querySelector('#work-body .work-menu').hidden));
    ok('the … menu works with the keyboard, and closes with Escape or a click elsewhere');
  } finally { await app.close(); }
  fs.rmSync(root, { recursive: true, force: true });
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
