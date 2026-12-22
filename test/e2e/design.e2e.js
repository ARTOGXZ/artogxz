'use strict';
// End-to-end test of SVG support and Work → Design (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/design.e2e.js
// Checks: an ```svg block in an answer is shown as the picture (an <img>, scripts can't run), with
// its code a click away and "Save to vault"; an attached SVG goes to the model as code and as a
// picture; Design shows a drawing Aeva writes, redrawn while she writes it; a change keeps the
// earlier version, which can be looked at and used again; the vault shows an SVG as a picture.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-design-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false }));
const svgFile = path.join(root, 'star.svg');
fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><polygon points="5,0 6,4 10,4 7,6 8,10 5,7 2,10 3,6 0,4 4,4" fill="gold"/><script>alert(1)</script></svg>');

const ok = (m) => console.log(`ok - ${m}`);

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '20' },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => { errors.push(e.message); console.log('pageerror:', e.message); });
  win.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
  // Sent again if it didn't go (on a busy computer the first question can come before the model
  // answers); then wait for the answer.
  const ask = async (text) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const n0 = await win.evaluate(() => history.filter((m) => m.role === 'assistant').length);
      await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
      for (let i = 0; i < 200; i++) { if (await win.evaluate(() => !current)) break; await win.waitForTimeout(100); }
      if (await win.evaluate((n) => history.filter((m) => m.role === 'assistant').length > n, n0)) return;
      await win.waitForTimeout(1000);
    }
    throw new Error(`no answer to "${text}"`);
  };
  try {
    for (let i = 0; i < 80; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(500); }
    await win.evaluate(() => openPanelAndFocus());
    assert.ok(!(await win.evaluate(() => pai.vault('create', 'correct horse battery'))).error);

    // An SVG in an answer goes to Work → Design (designs always happen there); the chat says so.
    await ask('draw a circle');
    await win.waitForTimeout(600);
    const fig = await win.evaluate(() => {
      const b = [...document.querySelectorAll('.msg .bubble')].pop();
      const d = activeDoc();
      return { note: /in the Work tab/.test(b.textContent), noCode: !/<svg/.test(b.textContent), doc: d && d.lang, circle: Boolean(d && /<circle/.test(d.text)), shown: workMode && workSub === 'design', img: Boolean(document.querySelector('#design-canvas img')) };
    });
    assert.deepStrictEqual(fig, { note: true, noCode: true, doc: 'svg', circle: true, shown: true, img: true }, JSON.stringify(fig));
    const name = await win.evaluate(() => activeDoc().name.replace(/\.svg$/i, ''));
    await win.click('#work-body .work-more-btn');
    await win.click('#work-body .work-actions button:has-text("Save to vault")');
    await win.waitForTimeout(800);
    const files = await win.evaluate(() => pai.vault('overview'));
    const saved = JSON.stringify(files).match(new RegExp(`[^"]*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"]*\\.svg`));
    assert.ok(saved, `saved in the vault: ${JSON.stringify(files).slice(0, 300)}`);
    const viewed = await win.evaluate((rel) => pai.vault('read', rel), saved[0].startsWith('Files/') ? saved[0] : `Files/${saved[0]}`);
    assert.strictEqual(viewed.kind, 'image', 'the vault shows it as a picture');
    ok('an SVG in an answer goes to Work → Design (the chat says where), "Save to vault" keeps it, the vault shows it as a picture');

    // An attached SVG: code and picture go to the model; its script never runs.
    await win.evaluate(async (p) => { const r = await fetch(`file://${p}`).catch(() => null); }, svgFile);
    const buf = fs.readFileSync(svgFile, 'utf8');
    await win.evaluate((t) => addFile(new File([t], 'star.svg', { type: 'image/svg+xml' })), buf);
    for (let i = 0; i < 20 && await win.evaluate(() => pending.some((p) => p.busy)); i++) await win.waitForTimeout(100);
    const parts = await win.evaluate(() => pending[0].parts.map((p) => p.type === 'image' ? `image:${p.url.slice(0, 22)}` : p.text.slice(0, 42)));
    assert.deepStrictEqual(parts, ['SVG drawing "star.svg", its code:\n```svg\n<', 'How it looks:', 'image:data:image/jpeg;base64']);
    await win.evaluate(() => { pending = []; renderPending(); });
    ok('an attached SVG goes to the model as its code and as a picture');

    // Design: Aeva draws, redrawn while she writes.
    await win.evaluate(() => pai.browserToggle(true));
    await win.waitForTimeout(600);
    await win.evaluate(() => { ws.docs = []; ws.active = null; saveWork(); });
    await win.evaluate(() => { document.querySelector('#bw-modes [data-mode=work]').click(); document.querySelector('#work-sub [data-sub=design]').click(); });
    assert.match(await win.evaluate(() => document.querySelector('#work-body').textContent), /Design here/);
    await win.evaluate(() => { document.querySelector('#input').value = 'design a logo for my bakery'; send(); });
    const frames = new Set();
    for (let i = 0; i < 300; i++) {
      const s = await win.evaluate(() => ({ busy: Boolean(current), src: (document.querySelector('#design-canvas img') || {}).src || '', foot: (document.querySelector('#design-foot') || {}).textContent || '' }));
      if (s.src) frames.add(s.src);
      if (!s.busy) break;
      await win.waitForTimeout(30);
    }
    assert.ok(frames.size >= 3, `the drawing was redrawn while written: ${frames.size} pictures`);
    let d = await win.evaluate(() => ({ name: activeDoc().name, lang: activeDoc().lang, versions: (activeDoc().versions || []).length, design: document.querySelector('#work-sub .on').dataset.sub }));
    assert.deepStrictEqual(d, { name: 'logo.svg', lang: 'svg', versions: 0, design: 'design' });
    ok(`Design: Aeva's drawing shows as she writes it (${frames.size} steps)`);

    // A change: the earlier version is kept, can be looked at and used again.
    await ask('make it blue');
    d = await win.evaluate(() => ({ blue: /blue/.test(activeDoc().text), versions: activeDoc().versions.length, strip: document.querySelectorAll('.design-version').length }));
    assert.deepStrictEqual(d, { blue: true, versions: 1, strip: 2 });
    await win.evaluate(() => document.querySelector('.design-version').click());
    assert.match(await win.evaluate(() => document.querySelector('#design-foot').textContent), /Version 1 of 2/);
    await win.evaluate(() => [...document.querySelectorAll('.work-actions button')].find((b) => b.textContent === 'Use this version').click());
    d = await win.evaluate(() => ({ green: /green/.test(activeDoc().text), versions: activeDoc().versions.length }));
    assert.deepStrictEqual(d, { green: true, versions: 2 });
    ok('a change keeps the earlier version; it can be looked at and used again (the newer one kept too)');

    // The model was told it is in Design.
    await ask('what is open?');
    assert.match(await win.evaluate(() => history[history.length - 1].display.text), /\[\[work: logo\.svg = ‹svg/);
    assert.deepStrictEqual(errors, [], 'no script ran, no errors');
    ok('Aeva sees the open design');
  } finally {
    await app.close();
  }
  console.log('all design checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
