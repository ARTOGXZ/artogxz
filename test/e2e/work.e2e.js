'use strict';
// End-to-end test of the Work tab (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/work.e2e.js
// Checks: the browser pane's Web | Work switch hides the page; notes and code documents; Aeva
// sees the open document with a question; she writes into it with a <work_doc> tag, which can be
// undone; "→ Work" on a code block; JavaScript runs sandboxed (output, errors, an endless loop
// stopped, no internet, no Node); the documents are saved and come back after a restart.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-work-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false }));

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

const W = (win) => win.evaluate(() => ({ mode: document.body.classList.contains('work-mode'), docs: ws.docs.map((d) => ({ name: d.name, lang: d.lang, text: d.text, prev: d.prev })), active: (activeDoc() || {}).name, editor: (document.querySelector('#work-body textarea') || {}).value }));

(async () => {
  // A local server, to check the sandbox can't reach the network.
  let hits = 0;
  const srv = http.createServer((q, r) => { hits++; r.end('reached'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;

  let { app, win } = await launch();
  try {
    await win.evaluate(() => pai.browserToggle(true));
    await win.waitForTimeout(800);
    await win.evaluate(() => document.querySelector('#bw-modes [data-mode=work]').click());
    await win.waitForTimeout(400);
    let s = await W(win);
    assert.ok(s.mode, 'Work mode on');
    const shown = await win.evaluate(() => ({ pane: !document.querySelector('#work-pane').hidden, view: document.querySelector('#browser-view').getBoundingClientRect().width, url: getComputedStyle(document.querySelector('#bw-form')).display }));
    assert.ok(shown.pane && shown.view === 0 && shown.url === 'none', JSON.stringify(shown));
    assert.match(await win.evaluate(() => document.querySelector('#work-body').textContent), /Notes and code for this session/);
    ok('Web | Work: the Work tab replaces the page, with a short explanation when empty');

    // A code file, typed in.
    await win.evaluate(() => [...document.querySelectorAll('.work-add')].find((b) => b.textContent === '+ Code').click());
    await win.waitForTimeout(200);
    await win.evaluate(() => { const ta = document.querySelector('#work-body textarea'); ta.value = 'function add(a, b) {\n  retrun a + b;\n}'; ta.dispatchEvent(new Event('input')); });
    s = await W(win);
    assert.deepStrictEqual([s.active, s.docs[0].lang], ['code.js', 'javascript']);
    ok('+ Code makes code.js (JavaScript) and keeps what is typed');

    // Aeva sees it with a question and fixes it in place.
    let r = await ask(win, 'fix my code');
    assert.match(r.text, /<work_doc name="code\.js"/);
    assert.match(r.html, /Wrote “code\.js” in the Work tab/);
    assert.ok(!/retrun/.test(r.html), 'the document is not shown in the chat');
    s = await W(win);
    assert.strictEqual(s.docs[0].text, '// fixed by Aeva\nfunction add(a, b) {\n  return a + b;\n}', 'code fence taken off, replaced');
    assert.match(s.editor, /return a \+ b/);
    assert.ok(s.docs[0].prev.includes('retrun'));
    ok('Aeva reads the open document and fixes it in place ("Wrote code.js in the Work tab")');

    // The next question carries a short line for her earlier document, not the whole of it again.
    r = await ask(win, 'what is open?');
    assert.match(r.text, /\[\[work: code\.js = \/\/ fixed by Aeva/);
    const sent = await win.evaluate(() => JSON.stringify(PaiWorkTags.forModel(history).map((m) => m.parts)));
    assert.ok(sent.includes('[Wrote \\"code.js\\" in the Work tab.]') && !sent.includes('<work_doc'), `earlier tags shortened: ${sent.slice(0, 600)}`);
    ok('later questions see the current text; earlier tags are shortened for the model');

    await win.evaluate(() => [...document.querySelectorAll('.work-actions button')].find((b) => b.textContent === 'Undo Aeva').click());
    s = await W(win);
    assert.match(s.docs[0].text, /retrun/);
    ok('Undo Aeva puts it back');

    // Run, sandboxed.
    const run = (code) => win.evaluate((c) => pai.work('run', c), code);
    let out = await run('console.log("hi", 1 + 1); return { a: [1, 2] };');
    assert.ok(out.ok && /^hi 2\n→ \{/.test(out.output), JSON.stringify(out));
    out = await run('const x = await new Promise((r) => setTimeout(() => r(5), 50)); console.log(x * 2)');
    assert.strictEqual(out.output, '10');
    out = await run('function (');
    assert.ok(!out.ok && /SyntaxError/.test(out.output), out.output);
    out = await run('throw new Error("boom")');
    assert.ok(!out.ok && /boom/.test(out.output));
    const t0 = Date.now();
    out = await run('while (true) {}');
    assert.ok(!out.ok && /Stopped after 5 seconds/.test(out.output) && Date.now() - t0 < 9000, out.output);
    out = await run(`try { await fetch("http://127.0.0.1:${port}/"); console.log("fetched"); } catch (e) { console.log("blocked"); }`);
    assert.strictEqual(out.output, 'blocked');
    assert.strictEqual(hits, 0, 'nothing reached the network');
    out = await run('return [typeof require, typeof process, typeof window.pai]');
    assert.match(out.output, /"undefined",\s*"undefined",\s*"undefined"/);
    ok('JavaScript runs sandboxed: output, await, syntax and thrown errors, an endless loop stopped, no network, no Node');

    // The Run button shows the output under the editor.
    await win.evaluate(() => { const ta = document.querySelector('#work-body textarea'); ta.value = 'console.log([1,2,3].map((n) => n * n).join(","))'; ta.dispatchEvent(new Event('input')); });
    await win.evaluate(() => document.querySelector('.work-run').click());
    for (let i = 0; i < 30 && !(await win.evaluate(() => document.querySelector('.work-output'))); i++) await win.waitForTimeout(200);
    assert.strictEqual(await win.evaluate(() => document.querySelector('.work-output').textContent), '1,4,9');
    ok('▶ Run shows the output under the code');

    // A note written by Aeva, Markdown preview.
    r = await ask(win, 'write a todo list');
    s = await W(win);
    assert.strictEqual(s.active, 'Todo.md');
    assert.strictEqual(s.docs.find((d) => d.name === 'Todo.md').lang, 'markdown');
    await win.evaluate(() => [...document.querySelectorAll('.work-actions button')].find((b) => b.textContent === 'Preview').click());
    assert.match(await win.evaluate(() => document.querySelector('.work-preview').textContent), /Buy milk/);
    ok('Aeva makes a new note (Todo.md); Markdown preview');

    // "→ Work" on a code block in an answer.
    await win.evaluate(() => { const b = [...document.querySelectorAll('.msg .bubble')].pop(); b.insertAdjacentHTML('beforeend', '<pre><code class="language-python">print("hello")\n</code></pre>'); workDecorate(b); b.querySelector('.work-send').click(); });
    await win.waitForTimeout(300);
    s = await W(win);
    assert.deepStrictEqual([s.active, s.docs.find((d) => d.name === s.active).lang, s.editor], ['snippet.py', 'python', 'print("hello")']);
    ok('"→ Work" on a code block makes a document of it');

    // Closed Work tab: questions don't carry it, unless they name it.
    await win.evaluate(() => document.querySelector('#bw-modes [data-mode=web]').click());
    r = await ask(win, 'hello there');
    assert.ok(!/\[\[work:/.test(r.text), 'not sent while hidden');
    r = await ask(win, 'what is in the work tab?');
    assert.match(r.text, /\[\[work: snippet\.py/);
    ok('while hidden, the document goes only with a question that names the Work tab');

    // A drawing left in the chat by the model goes to the Work tab anyway.
    r = await ask(win, 'Design a logo for a bakery called Test Bakery');
    await win.waitForTimeout(500);
    const adopted = await win.evaluate(() => ({ docs: ws.docs.map((d) => d.name), shown: workMode && document.body.classList.contains('browser-open') }));
    assert.ok(adopted.docs.includes('Test Bakery.svg'), adopted.docs.join(', '));
    assert.ok(adopted.shown, 'the Work tab opened');
    assert.ok(!/&lt;svg|<svg|<circle/.test(r.html), r.html);
    assert.match(r.html, /Test Bakery\.svg/);
    ok('a drawing left in the chat is moved into the Work tab');
    await win.waitForTimeout(1000); // saved
  } finally {
    await app.close();
  }

  ({ app, win } = await launch());
  try {
    await win.waitForTimeout(800);
    const s = await win.evaluate(() => ws.docs.map((d) => d.name));
    assert.deepStrictEqual(s, ['code.js', 'Todo.md', 'snippet.py', 'Test Bakery.svg']);
    ok('the documents are saved and come back after a restart');
  } finally {
    await app.close();
    srv.close();
  }
  console.log('all work checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
