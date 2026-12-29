// The panel's layout on screen: the tour, the … and + menus, the start screen, readable text, notes
// and search in Settings, cards for what Aeva made, the Work tab's rows, and explained errors.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-panel-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, speakAnswers: false, conversation: false, motion: 'full' }));
const ok = (m) => console.log(`ok - ${m}`);

(async () => {
  const app = await _electron.launch({ executablePath: path.join(REPO, 'node_modules/electron/dist/electron'), args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, PORTABLE_AI_TEST_NO_LAUNCH: '1', MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' } });
  try {
    const win = await app.firstWindow();
    win.setDefaultTimeout(8000);
    const errors = [];
    win.on('pageerror', (e) => errors.push(e.message));
    for (let i = 0; i < 120; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(250); }
    await win.evaluate(() => openPanelAndFocus());
    const shown = (sel) => win.evaluate((s) => { const e = document.querySelector(s); return Boolean(e && e.getClientRects().length); }, sel);

    // The tour: once, on the start screen, and it covers nothing.
    await win.waitForSelector('#aeva-says.tour:not([hidden])');
    const overlap = await win.evaluate(() => document.querySelector('#aeva-says').getBoundingClientRect().bottom > document.querySelector('#messages').getBoundingClientRect().top + 1);
    assert.strictEqual(overlap, false, 'the bubble has its own room');
    for (const at of [null, '#btn-plus', '#browser-tab', '#btn-more', '#btn-back', '#btn-settings']) {
      assert.strictEqual(await win.evaluate(() => { const s = document.querySelector('.spotlight'); return s ? `#${s.id}` : null; }), at);
      if (at) assert.ok(await shown(at), `${at} is on the screen when the tour points at it`);
      await win.click('#aeva-says .btn:not(.ghost)');
    }
    assert.strictEqual(await shown('#aeva-says'), false);
    await win.evaluate(() => renderWelcome());
    await win.waitForTimeout(100);
    assert.strictEqual(await shown('#aeva-says'), false, 'it does not come back');
    ok('the tour points at real buttons, covers nothing, and shows once');

    // Menus
    for (const [btn, menu, item] of [['#btn-more', '#more-menu', '#btn-vault'], ['#btn-plus', '#plus-menu', '#btn-template']]) {
      await win.click(btn);
      assert.ok(await shown(item));
      await win.keyboard.press('Escape');
      assert.strictEqual(await shown(menu), false);
      assert.strictEqual(await win.evaluate(() => document.body.classList.contains('mode-panel')), true, 'Escape closes the menu, not the panel');
      await win.focus(btn);
      await win.keyboard.press('Enter');
      await win.keyboard.press('ArrowDown');
      assert.strictEqual(await win.evaluate((m) => document.querySelector(m).contains(document.activeElement), menu), true, 'arrow keys move in the menu');
      await win.keyboard.press('Escape');
    }
    await win.click('#btn-plus');
    await win.click('#btn-template');
    assert.ok(await shown('#tpl-menu'), 'Template opens the templates');
    assert.strictEqual(await shown('#plus-menu'), false);
    await win.keyboard.press('Escape');
    assert.ok(!(await shown('#tpl-menu')) && await shown('#panel'), 'Escape closes the templates only');
    assert.ok(await shown('#btn-back'), 'Send to back stays in the title bar');
    assert.ok(await win.evaluate(() => { const m = document.querySelector('#mode-line'); return m.scrollWidth <= m.clientWidth + 1; }), 'the model name fits');
    ok('… and + menus work with the mouse and the keyboard; the model name fits');

    // Start screen
    const home = await win.evaluate(() => ({ cards: document.querySelectorAll('.setup-card').length, rows: [...document.querySelectorAll('.setup-row b')].map((b) => b.textContent), cal: document.querySelectorAll('.w-cal').length, brief: document.querySelectorAll('.brief-card').length }));
    assert.deepStrictEqual(home, { cards: 1, rows: ['Mail & Calendar', 'Private vault'], cal: 0, brief: 0 });
    const next = await win.evaluate(() => { app.timers = [{ id: 'x', kind: 'reminder', text: 'Call Sam', due: Date.now() + 60000 }]; return nextUp(); });
    if (new Date(Date.now() + 60000).getDate() === new Date().getDate()) assert.match(next, /^Next: Call Sam, /);
    await win.evaluate(() => { app.timers = []; refreshWidgets(); });
    await win.click('.setup-head .linkish');
    await win.evaluate(() => renderWelcome());
    assert.strictEqual(await win.evaluate(() => document.querySelectorAll('.setup-card').length), 0, 'Not now is remembered');
    ok('start screen: one setup card, what is next today, no repeated date');

    // Readable text: 4.5:1 or better, light and dark
    for (const colorScheme of ['light', 'dark']) {
      await win.emulateMedia({ colorScheme });
      await win.evaluate(() => openSettings('answers'));
      await win.waitForTimeout(500);
      const low = await win.evaluate(() => {
        const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const px = (...layers) => { cv.clearRect(0, 0, 1, 1); for (const l of layers) { cv.fillStyle = l; cv.fillRect(0, 0, 1, 1); } return [...cv.getImageData(0, 0, 1, 1).data]; };
        const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const v = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
        const out = [];
        for (const bg of [[v('--grouped')], [v('--cell')], [v('--grouped'), v('--fill-2')], [v('--elevated')]]) for (const t of ['--text-2', '--text-3']) {
          const a = lum(px(...bg)) + 0.05; const b = lum(px(...bg, v(t))) + 0.05;
          const k = Math.max(a, b) / Math.min(a, b);
          if (k < 4.5) out.push(`${t} on ${bg.join(' + ')}: ${k.toFixed(2)}`);
        }
        return out;
      });
      assert.deepStrictEqual(low, [], `${colorScheme}: readable`);
    }
    await win.emulateMedia({ colorScheme: 'light' });
    ok('small text and placeholders have at least 4.5:1 contrast, light and dark');

    // Notes under the switches they explain, with nothing lost behind Learn more
    const notes = await win.evaluate(() => {
      const page = document.querySelector('[data-page="answers"]');
      const kids = [...page.children];
      const groupOf = (id) => kids.indexOf(document.querySelector(id).closest('.group'));
      const at = kids.indexOf(document.querySelector('#tor-note').closest('details'));
      return { tor: at > groupOf('#set-hideip') && at < groupOf('#set-compact-chats'), folded: document.querySelector('#tor-note').closest('details').open, all: page.textContent };
    });
    assert.ok(notes.tor, 'the Tor note is under Hide my IP address');
    assert.strictEqual(notes.folded, false);
    for (const t of ['some sites refuse Tor', 'Nothing of this is saved', 'an instruction hidden in it', 'DuckDuckGo', 'delete or change files']) assert.ok(notes.all.includes(t), t);
    await win.click('details:has(#tor-note) summary');
    assert.ok(await win.evaluate(() => document.querySelector('#tor-note').closest('details').open && document.querySelector('#tor-note').checkVisibility({ contentVisibilityAuto: true })), 'Learn more opens it');
    for (const [page, text] of [['cloud', 'What is sent: your question'], ['automations', 'run without asking']]) {
      await win.evaluate((p) => openSettings(p), page);
      await win.waitForFunction(([p, t]) => [...document.querySelectorAll(`[data-page="${p}"] .footnote`)].some((n) => n.textContent.includes(t)), [page, text]);
      assert.strictEqual(await win.evaluate(([p, t]) => [...document.querySelectorAll(`[data-page="${p}"] details`)].some((d) => d.textContent.includes(t)), [page, text]), false, `“${text}” is never folded away`);
    }
    ok('notes sit under their own switches; Learn more opens the rest; what is sent, and what runs without asking, always shows');

    // Search settings
    await win.evaluate(() => openSettings());
    await win.fill('#set-search', 'background noise');
    await win.click('#set-results button');
    assert.strictEqual(await win.evaluate(() => navStack[navStack.length - 1]), 'voice');
    assert.ok(await win.evaluate(() => document.querySelector('#set-denoise').closest('.cell').classList.contains('found')), 'the switch is pointed out');
    await win.evaluate(() => openSettings());
    assert.ok(await shown('#set-list') && !(await shown('#set-results')), 'the search starts empty again');
    for (const [q, want] of [['gmail', 'Mail & Calendar'], ['password', 'Private vault'], ['voice', 'Voice']]) {
      await win.fill('#set-search', q);
      assert.strictEqual(await win.evaluate(() => document.querySelector('#set-results .label').firstChild.textContent), want, q);
    }
    await win.fill('#set-search', 'zzzz');
    assert.match(await win.textContent('#set-results'), /Nothing in Settings matches/);
    await win.press('#set-search', 'Escape');
    assert.ok(await shown('#set-list'), 'Escape clears the search and stays in Settings');
    await win.evaluate(() => closeSheets());
    await win.waitForTimeout(300);
    ok('Search settings finds pages and single switches, and goes to them');

    // What she made: a card that opens it
    await win.fill('#input', 'draw a circle');
    await win.keyboard.press('Enter');
    await win.waitForSelector('.work-card img', { timeout: 15000 });
    await win.evaluate(() => pai.browserToggle(false));
    await win.waitForTimeout(400);
    await win.click('.work-card');
    await win.waitForSelector('#design-canvas img');
    assert.match(await win.textContent('#design-foot'), /nothing to fix/);
    assert.strictEqual(await win.evaluate(() => document.querySelectorAll('#design-check').length), 0, 'no bar when there is nothing to fix');
    await win.evaluate(() => { ws.docs = []; saveWork(); document.querySelector('.work-card').click(); });
    assert.match(await win.textContent('#toasts'), /no longer in the Work tab/);
    ok('a drawing shows as a card with a thumbnail; it opens the Work tab, and says so when it is gone');

    // Work tab: one row of controls when there is room, its own row when there isn't
    await win.addStyleTag({ content: '#browser-frame { right: auto !important; width: var(--test-w) !important; }' });
    await win.evaluate(() => { newDoc('note', 'Plan.md', 'markdown', 'x', ''); setWorkSub('docs'); });
    for (const [w, one] of [[1000, true], [640, false], [1000, true]]) {
      await win.evaluate((x) => document.body.style.setProperty('--test-w', `${x}px`), w);
      await win.waitForTimeout(150);
      const r = await win.evaluate(() => { const y = (s) => Math.round(document.querySelector(s).getBoundingClientRect().top); return { one: Math.abs(y('.work-tab') - y('#work-body .work-name')) < 12, docs: document.querySelectorAll('#work-docs').length }; });
      assert.deepStrictEqual(r, { one, docs: 1 }, `${w} px`);
      await win.evaluate(() => renderWork());
    }
    // Drawn while out of sight, then back at the same width before the next frame.
    for (let i = 0; i < 5; i++) {
      await win.evaluate(async () => { const f = document.querySelector('#browser-frame'); f.style.display = 'none'; renderWork(); await null; await null; f.style.display = ''; });
      await win.waitForTimeout(100);
      assert.ok(await win.evaluate(() => document.querySelector('#work-docs').parentElement.classList.contains('work-head')), 'one row after being drawn out of sight');
    }
    assert.ok(await win.evaluate(() => !/ 60px/.test(getComputedStyle(document.querySelector('#panel')).boxShadow)), 'no large shadow over the canvas');
    ok('Work tab: one row of controls when wide, two when narrow; no shadow over the canvas');

    // What to do when something goes wrong
    await win.evaluate(() => toast('macOS needs permission: System Settings → Privacy & Security → Screen Recording → allow Electron, then try again.', 'error'));
    assert.match(await win.textContent('#aeva-says'), /can’t see your screen yet/);
    await win.click('#aeva-says .btn');
    await win.evaluate(() => toast('Something nobody has a line for', 'error'));
    assert.match(await win.textContent('#toasts'), /nobody has a line for/, 'other errors stay as they were');
    ok('Aeva explains the problems she knows; other errors show as before');
    assert.deepStrictEqual(errors, []);
  } finally { await app.close(); }
  fs.rmSync(root, { recursive: true, force: true });
  console.log('all passed');
})().catch((e) => { console.error(e); process.exit(1); });
