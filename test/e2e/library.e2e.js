'use strict';
// End-to-end test of the knowledge library in the real app (not part of `npm test`). Run like
// test/e2e/browser.e2e.js. An offline encyclopedia (a small .zim made here) answers a fact
// question without any web search; documents in the vault's Files › Library folder (a PDF read by
// the window, and a Markdown file) are read, and the right passage goes with a question about them;
// Settings → Knowledge library shows both.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeZim } = require('../helpers/zimwriter');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-library-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
const dataDir = path.join(root, 'Aeva System', 'data');
fs.mkdirSync(path.join(dataDir, 'library'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });

writeZim(path.join(dataDir, 'library', 'wikipedia_en_test_2026-09.zim'), [
  { ns: 'C', path: 'Eiffel_Tower', title: 'Eiffel Tower', content: '<p>The <b>Eiffel Tower</b> is a wrought-iron lattice tower in Paris.<sup class="reference">[1]</sup> It is 330 metres tall.</p><p>It was built from 1887 to 1889.</p>' },
  { ns: 'M', path: 'Title', content: 'Wikipedia (English)', mime: 'text/plain' },
  { ns: 'M', path: 'Date', content: '2026-09-17', mime: 'text/plain' },
]);

// A one-page PDF with a text layer, and a Markdown note, to put in the Library.
function pdf(text) {
  const st = Buffer.from(`BT /F1 12 Tf 20 100 Td (${text}) Tj ET`);
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = Buffer.from('%PDF-1.4\n');
  const offs = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    const body = o == null ? Buffer.concat([Buffer.from(`<< /Length ${st.length} >>\nstream\n`), st, Buffer.from('\nendstream')]) : Buffer.from(o);
    out = Buffer.concat([out, Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
  });
  const x = out.length;
  return Buffer.concat([out, Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`)]);
}
const docs = path.join(root, 'docs');
fs.mkdirSync(docs);
fs.writeFileSync(path.join(docs, 'Boiler manual.pdf'), pdf('The boiler pressure should be between 1 and 1.5 bar when cold.'));
fs.writeFileSync(path.join(docs, 'Cake.md'), '# Cake\n\nMix the flour and sugar, then bake in the oven at 180 degrees for 30 minutes.');

const ok = (m) => console.log(`ok - ${m}`);

async function ask(win, text) {
  await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
  for (let i = 0; i < 120; i++) {
    if (await win.evaluate(() => !current)) break;
    await win.waitForTimeout(250);
  }
  return win.evaluate(() => {
    const last = history[history.length - 1];
    return { text: last.display ? last.display.text : '', sources: last.sources || (last.display && last.display.sources) || [] };
  });
}

(async () => {
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ memoryEnabled: true, saveChats: false, webSearch: true, factCheck: true }));
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  try {
    const win = await app.firstWindow();
    win.on('pageerror', (e) => console.log('pageerror:', e.message));
    for (let i = 0; i < 80; i++) {
      if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
      await win.waitForTimeout(500);
    }
    await win.waitForTimeout(1500);
    await win.evaluate(() => openPanelAndFocus());

    // The encyclopedia: opened at start, and the fact comes from it, not the web.
    const st = await win.evaluate(() => pai.library('status'));
    assert.strictEqual(st.encyclopedia.info.date, '2026-09-17', JSON.stringify(st.encyclopedia));
    const netLog = path.join(dataDir, 'logs', 'network.log');
    const before = fs.existsSync(netLog) ? fs.readFileSync(netLog, 'utf8') : '';
    const r = await ask(win, 'How tall is the Eiffel Tower?');
    assert.match(r.text, /From the encyclopedia: It is 330 metres tall\. \[1\]/, r.text);
    const after = fs.existsSync(netLog) ? fs.readFileSync(netLog, 'utf8') : '';
    assert.doesNotMatch(after.slice(before.length), /allowed search/, 'no web search was made');
    const log = fs.readFileSync(path.join(dataDir, 'logs', 'aeva.log'), 'utf8');
    assert.match(log, /\[decide\] search \(with an encyclopedia article\)/);
    assert.match(log, /\[search\] \d+ words: 1 results from the offline encyclopedia in 0\.\d{3} s/);
    ok('a fact that doesn\'t change was answered from the offline encyclopedia, with no web search');

    // Documents: added to the vault's Library folder, read (the PDF by the window), used in answers.
    assert.ok(!(await win.evaluate(() => pai.vault('create', 'correct horse battery'))).error);
    const added = await win.evaluate((files) => pai.vault('addPaths', 'Library', files), [path.join(docs, 'Boiler manual.pdf'), path.join(docs, 'Cake.md')]);
    assert.strictEqual(added.added.length, 2);
    let s = null;
    for (let i = 0; i < 60; i++) {
      s = await win.evaluate(() => pai.library('status'));
      if (s.docs.indexed === 2 && !s.docs.working) break;
      await win.waitForTimeout(250);
    }
    assert.deepStrictEqual([s.docs.files, s.docs.indexed, s.docs.skipped.length], [2, 2, 0], JSON.stringify(s.docs));
    ok('a PDF (read by the window) and a Markdown file in Files › Library were read');
    const b = await ask(win, 'What should my boiler pressure be?');
    assert.match(b.text, /\[\[library: ### Boiler manual\.pdf, page 1\]\]/, b.text);
    const c = await ask(win, 'Tell me a joke about penguins');
    assert.doesNotMatch(c.text, /\[\[library/);
    ok('a question about a document got its passage, with the file and page; an unrelated one got none');

    // Settings → Knowledge library shows both.
    await win.evaluate(() => { openSheet('#sheet-settings'); goTo('library'); });
    await win.waitForTimeout(800);
    const page = await win.evaluate(() => document.querySelector('#library-body').innerText);
    assert.match(page, /Wikipedia \(English\)[\s\S]*copy of 2026-09-17/);
    assert.match(page, /Documents[\s\S]*2 of 2 read/);
    assert.match(page, /Remove the encyclopedia/);
    ok('Settings → Knowledge library shows the encyclopedia and the documents');

    // Locked: the documents are not used.
    await win.evaluate(() => pai.vault('lock'));
    const l = await ask(win, 'What should my boiler pressure be?');
    assert.doesNotMatch(l.text, /\[\[library/);
    ok('with the vault locked, the documents are not used');
    console.log('all knowledge library checks passed');
  } finally {
    await app.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
