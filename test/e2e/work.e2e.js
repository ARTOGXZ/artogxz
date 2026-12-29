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
    assert.match(await win.evaluate(() => document.querySelector('#work-body').textContent), /Write and code here/);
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
    assert.match(r.html, /code\.js[\s\S]*Made in the Work tab/);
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

    // Projects and folders.
    r = await ask(win, 'hello again');
    assert.match(r.text, /\[\[project: General\]\]/, 'Aeva is told the project even with the tab closed or open');
    await win.evaluate(() => document.querySelector('#bw-modes [data-mode=work]').click());
    await win.evaluate(() => setWorkSub('docs'));
    const sel = '#work-bar select';
    await win.selectOption(sel, '+');
    await win.fill('#work-bar input', 'Kitchen');
    await win.press('#work-bar input', 'Enter');
    let p = await win.evaluate(() => ({ name: (curProject() || {}).name, docs: projDocs().length, label: document.querySelector('#work-bar select').selectedOptions[0].textContent }));
    assert.deepStrictEqual(p, { name: 'Kitchen', docs: 0, label: 'Kitchen' });
    await win.click('#work-bar .work-more-btn');
    await win.click('#work-bar .work-menu button:has-text("New folder")');
    await win.fill('#work-projects .work-folders input', 'Recipes');
    await win.press('#work-projects .work-folders input', 'Enter');
    await win.click('#work-body .work-start .btn'); // New note, into Recipes
    p = await win.evaluate(() => ({ folder: workFolder, doc: docPath(activeDoc()), chips: [...document.querySelectorAll('#work-projects .work-folder')].map((b) => b.textContent) }));
    assert.deepStrictEqual(p, { folder: 'Recipes', doc: 'Recipes/Notes.md', chips: ['All', '📁 Recipes'] });
    ok('a new project and a folder, made in the project bar; new documents go into the folder shown');

    r = await ask(win, 'write scene one for my film project Rain');
    p = await win.evaluate(() => ({ project: (curProject() || {}).name, doc: docPath(activeDoc()), projects: ws.projects.map((x) => x.name), editor: (document.querySelector('#work-body textarea') || {}).value }));
    assert.deepStrictEqual([p.project, p.doc, p.projects], ['Rain', 'Scenes/Scene 1.md', ['Kitchen', 'Rain']]);
    assert.match(p.editor, /രംഗം 1/);
    assert.match(r.html, /Scenes\/Scene 1\.md/);
    ok('Aeva starts a project by name and writes into its folder (project="Rain", name="Scenes/Scene 1.md")');

    r = await ask(win, 'what is in the work tab?');
    assert.match(r.text, /\[\[project: Rain\]\]/);
    assert.match(r.text, /\[\[work: Scenes\/Scene 1\.md/);
    await win.selectOption(sel, '');
    p = await win.evaluate(() => projDocs().map(docPath));
    assert.deepStrictEqual(p, ['code.js', 'Todo.md', 'snippet.py', 'Test Bakery.svg']);
    await win.selectOption(sel, { label: 'Rain' });
    const hints = await win.evaluate(() => ['Start a short film project called Rain. Write scene 1 in a Scenes folder', 'Continue the Rain project: write scene 2', 'open my kitchen project', 'start a Garden project please', 'write a short film project outline', 'what does a project manager do?', 'project named "Big Day" and a poster'].map(workProjectHint));
    assert.deepStrictEqual(hints, ['Rain', 'Rain', 'Kitchen', 'Garden', '', '', 'Big Day']);
    ok('Aeva sees which project she is in; each project keeps its own documents');

    // App screens: a description drawn to Apple's sizes, then changed through the description.
    r = await ask(win, 'design the login screen for Test Bakery');
    p = await win.evaluate(() => { const d = findDoc('Test Bakery login.svg'); return d && { spec: d.spec, lang: d.lang, svg: d.text.slice(0, 400), sub: workSub, button: /<g id="primary-button">[^\n]*>Sign In</.test(d.text) }; });
    assert.ok(p, 'the screen is in the project');
    assert.deepStrictEqual([p.lang, p.sub, p.button], ['svg', 'design', true]);
    assert.match(p.spec, /^device: iphone/);
    assert.match(p.svg, /viewBox="0 0 393 852"/);
    assert.match(r.text, /\[\[screen format: yes\]\]/, 'the Design skill brought the screen format');
    assert.ok(!(await win.evaluate(() => $('#toasts').textContent)).includes('stopped before'), 'a finished screen named without .svg gets no "stopped" warning');
    r = await ask(win, 'make the sign in button say Log In');
    p = await win.evaluate(() => { const d = findDoc('Test Bakery login.svg'); return { spec: d.spec, button: /<g id="primary-button">[^\n]*>Log In</.test(d.text), versions: (d.versions || []).length, ctx: workContext('x').lang }; });
    assert.deepStrictEqual([p.button, p.versions, p.ctx], [true, 1, 'screen']);
    assert.match(p.spec, /button: Log In/);
    ok('an app screen is written as a description and drawn with Apple\'s sizes; changes go through the description');

    // An answer cut off inside the tag (the answer limit): the design stays as it was, never blank.
    const before = await win.evaluate(() => { const d = findDoc('Test Bakery login.svg'); return { text: d.text, spec: d.spec }; });
    r = await ask(win, 'redo the login screen but stop early');
    p = await win.evaluate(() => { const d = findDoc('Test Bakery login.svg'); return { text: d.text, spec: d.spec }; });
    assert.deepStrictEqual(p, before);
    ok('a screen cut off before anything was drawn leaves the design as it was');

    // Design open: a drawing in the chat, cut off, goes into the open design, closed.
    await win.evaluate(() => { ws.active = findDoc('Test Bakery login.svg').id; setWorkSub('design', false); renderWork(); });
    const n0 = await win.evaluate(() => projDocs().length);
    r = await ask(win, 'show me preview of the login');
    p = await win.evaluate(() => { const d = findDoc('Test Bakery login.svg'); return { n: projDocs().length, svg: d.text, spec: d.spec, versions: (d.versions || []).length }; });
    assert.strictEqual(p.n, n0, 'no new document');
    assert.match(p.svg, /<rect width="400" height="100" fill="#123456"\/><\/g>\n<\/svg>$/);
    assert.strictEqual(p.spec, undefined, 'now a drawing, not a description');
    assert.ok(!/&lt;svg|<svg|font-family/.test(r.html), r.html);
    await win.evaluate(() => { const d = findDoc('Test Bakery login.svg'); d.text = d.prev; d.spec = 'device: iphone\naccent: #B45309\ntitle: Test Bakery\nfield: Phone number\nbutton: Log In'; d.prev = null; saveWork(); });
    ok('with Design open, a drawing Aeva leaves in the chat (cut off at the limit) updates the open design, closed so it shows');

    r = await ask(win, 'continue the kitchen project with a shopping list');
    p = await win.evaluate(() => ({ project: (curProject() || {}).name, doc: docPath(activeDoc()) }));
    assert.deepStrictEqual(p, { project: 'Kitchen', doc: 'Shopping.md' });
    await win.selectOption('#work-bar select', { label: 'Rain' });
    r = await ask(win, 'continue the Rain project: scene 2');
    p = await win.evaluate(() => ({ project: (curProject() || {}).name, doc: docPath(activeDoc()) }));
    assert.deepStrictEqual(p, { project: 'Rain', doc: 'Scenes/Scene 2.md' });
    ok('a new document goes into the folder of its siblings ("Rain - Scene 2.md" -> Scenes/Scene 2.md)');
    r = await ask(win, 'put a cast list in a Notes folder');
    assert.strictEqual(await win.evaluate(() => docPath(activeDoc())), 'Notes/Cast.md');
    ok('a folder the user names ("in a Notes folder") is used when Aeva leaves it out');
    ok('a project named in the user\'s words is used even when Aeva leaves it out ("Kitchen/Shopping.md" -> Kitchen › Shopping.md)');

    // Everyday words don't make or open projects and folders.
    p = await win.evaluate(() => ({
      proj: ['clean up the kitchen code in this project', 'continue my project', 'make a logo for the coffee shop project', 'write the Rain project scene 5'].map(workProjectHint),
      fold: ['save it in the folder', 'put it in the same folder', 'put it in a folder called Drafts and a poster', 'keep it in the folder named Act 1 for now'].map(workFolderHint),
      canon: canonFolder('scenes'), found: docPath(findDoc('scenes/Scene 1.md') || {}),
    }));
    assert.deepStrictEqual(p, { proj: ['', '', 'coffee shop', 'Rain'], fold: ['', '', 'Drafts', 'Act 1'], canon: 'Scenes', found: 'Scenes/Scene 1.md' });
    ok('everyday words make no project or folder ("my project", "in the folder"); folder names match whatever their capitals');

    // Typing after Aeva's change: Undo Aeva would throw the typing away, so it goes.
    await win.evaluate(() => { setWorkSub('docs', false); ws.active = findDoc('Notes/Cast.md').id; renderWork(); });
    assert.ok(await win.evaluate(() => [...document.querySelectorAll('#work-body .work-actions button')].some((b) => b.textContent === 'Undo Aeva')));
    await win.click('#work-body textarea');
    await win.keyboard.press('End');
    await win.keyboard.type('\n- Ravi');
    await win.waitForTimeout(900);
    p = await win.evaluate(() => ({ text: findDoc('Notes/Cast.md').text, prev: findDoc('Notes/Cast.md').prev, undo: [...document.querySelectorAll('#work-body .work-actions button')].map((b) => b.textContent).filter((t) => /^(Undo|Redo) Aeva$/.test(t)), focused: document.activeElement && document.activeElement.tagName }));
    assert.deepStrictEqual(p, { text: '- Anu\n- Ravi', prev: null, undo: [], focused: 'TEXTAREA' });
    // Undo, then Redo, of Aeva's change.
    await win.evaluate(() => { const d = findDoc('Scenes/Scene 2.md'); ws.active = d.id; renderWork(); });
    const aevaText = await win.evaluate(() => findDoc('Scenes/Scene 2.md').text);
    await win.click('#work-body .work-actions button:has-text("Undo Aeva")');
    await win.click('#work-body .work-actions button:has-text("Redo Aeva")');
    assert.strictEqual(await win.evaluate(() => findDoc('Scenes/Scene 2.md').text), aevaText);
    ok('typing after Aeva\'s change removes "Undo Aeva" (it would erase the typing); Undo and Redo of her change work');

    // A screen's code view is its description; changing it redraws the screen.
    await win.evaluate(() => { ws.active = findDoc('Test Bakery login.svg').id; workView = 'edit'; renderWork(); });
    p = await win.evaluate(() => $('#work-body textarea').value);
    assert.match(p, /^device: iphone/);
    await win.evaluate(() => { const ta = $('#work-body textarea'); ta.value = ta.value.replace('button: Log In', 'button: Order now'); ta.dispatchEvent(new Event('input')); });
    p = await win.evaluate(() => { const d = findDoc('Test Bakery login.svg'); return { spec: /Order now/.test(d.spec), svg: /<g id="primary-button">[^\n]*>Order now</.test(d.text) }; });
    assert.deepStrictEqual(p, { spec: true, svg: true });
    ok('Code on a screen shows its description; editing it redraws the screen and keeps it a screen');

    // "Use this version" keeps the current description among the versions.
    await win.evaluate(() => { const d = findDoc('Test Bakery login.svg'); setWorkSub('design', false); ws.active = d.id; designShowVersion = 0; renderWork(); });
    await win.click('#work-body .work-actions button:has-text("Use this version")');
    p = await win.evaluate(() => { const d = findDoc('Test Bakery login.svg'); const last = d.versions[d.versions.length - 1]; return { kept: /Order now/.test(last.spec || ''), prevSpec: /Order now/.test(d.prevSpec || '') }; });
    assert.deepStrictEqual(p, { kept: true, prevSpec: true });
    await win.evaluate(() => { setWorkSub('docs', false); renderWork(); });
    ok('"Use this version" keeps the current screen description, so Undo matches the drawing again');

    // Work tab closed (Design was the last view): a drawing in the chat is a new design.
    p = await win.evaluate(() => { setWorkSub('design', false); ws.active = findDoc('Test Bakery login.svg').id; setWorkMode(false); const out = workAdopt('```svg\n<svg viewBox="0 0 1 1"><rect/></svg>\n```', 'draw a cat'); setWorkMode(true); setWorkSub('docs', false); return (out.match(/name="([^"]+)"/) || [])[1]; });
    assert.notStrictEqual(p, 'Test Bakery login.svg');
    ok('with the Work tab closed, a drawing in the chat never replaces the design last open');

    // An answer stopped in the middle of a document: a bar with Continue; the rest is joined on.
    await win.evaluate(() => { setWorkSub('docs', false); renderWork(); });
    r = await ask(win, 'write a short poem in Work but stop early');
    p = await win.evaluate(() => { const d = findDoc('Poem.md'); return { text: d.text, cut: Boolean(d.cutOff), bar: Boolean($('#work-body .work-cut')) }; });
    assert.deepStrictEqual(p, { text: 'Roses are red,\nviolets are', cut: true, bar: true });
    if (process.env.SHOTS) await win.screenshot({ path: `${process.env.SHOTS}/work-cut.png` });
    await win.click('#work-body .work-cut button:has-text("Continue")');
    await win.waitForFunction(() => !current && /blue/.test((findDoc('Poem.md') || {}).text || ''), null, { timeout: 30000 });
    p = await win.evaluate(() => { const d = findDoc('Poem.md'); return { text: d.text, cut: Boolean(d.cutOff), bar: Boolean($('#work-body .work-cut')) }; });
    assert.deepStrictEqual(p, { text: 'Roses are red,\nviolets are blue.', cut: false, bar: false });
    ok('a document cut off at the answer limit shows Continue; the rest is joined on where it stopped');

    // A drawing cut off in the chat: shown closed, then continued from its real end.
    r = await ask(win, 'draw a sun but stop early');
    p = await win.evaluate(() => { const d = activeDoc(); return { name: d.name, cut: Boolean(d.cutOff), shown: /<\/svg>$/.test(d.text), raw: /y1="5$/.test(d.cutRaw || '') }; });
    assert.deepStrictEqual([p.cut, p.shown, p.raw], [true, true, true]);
    const sunName = p.name;
    await win.evaluate(() => continueDoc(activeDoc()));
    await win.waitForFunction((n) => !current && !(findDoc(n) || {}).cutOff, sunName, { timeout: 30000 });
    p = await win.evaluate((n) => findDoc(n).text, sunName);
    assert.strictEqual(p, '<svg viewBox="0 0 100 100" width="100" height="100">\n<circle cx="50" cy="50" r="20" fill="orange"/>\n<line x1="50" y1="5" x2="50" y2="20" stroke="orange"/>\n</svg>');
    assert.match(await win.evaluate(() => history[history.length - 1].parts.map((x) => x.text || '').join('') || ''), /\[\[tail: yes\]\]|Done/);
    ok('a drawing cut off in the chat goes to the Work tab closed off, and Continue completes it from where it stopped');

    // Move to…: another folder, then another project.
    await win.evaluate(() => { setWorkSub('docs', false); ws.active = findDoc('Poem.md').id; renderWork(); });
    await win.click('#work-body .work-more-btn');
    await win.selectOption('#work-body .work-move', 'f:Scenes');
    assert.strictEqual(await win.evaluate(() => docPath(findDoc('Scenes/Poem.md') || {})), 'Scenes/Poem.md');
    const kitchen = await win.evaluate(() => ws.projects.find((x) => x.name === 'Kitchen').id);
    await win.evaluate(() => { ws.active = findDoc('Scenes/Poem.md').id; renderWork(); });
    await win.click('#work-body .work-more-btn');
    await win.selectOption('#work-body .work-move', `p:${kitchen}`);
    p = await win.evaluate(() => { const d = ws.docs.find((x) => x.name === 'Poem.md'); return { project: (ws.projects.find((x) => x.id === d.project) || {}).name, folder: d.folder || '' }; });
    assert.deepStrictEqual(p, { project: 'Kitchen', folder: '' });
    ok('Move to… puts a document in another folder or another project');

    // Versions of a text document: Aeva's changes and saved ones; going back.
    p = await win.evaluate(() => { const d = ws.docs.find((x) => x.name === 'Poem.md'); return (d.versions || []).map((v) => v.by); });
    assert.deepStrictEqual(p, ['before Aeva']);
    await win.evaluate(() => { const d = ws.docs.find((x) => x.name === 'Poem.md'); ws.project = d.project; ws.active = d.id; renderWork(); });
    await win.click('#work-body .work-more-btn');
    await win.click('#work-body .work-actions button:has-text("Save version")');
    await win.evaluate(() => { const ta = $('#work-body textarea'); ta.value = 'Changed by me'; ta.dispatchEvent(new Event('input')); });
    await win.selectOption('#work-body .work-versions', '1');
    p = await win.evaluate(() => ({ shown: $('#work-body textarea').value, ro: $('#work-body textarea').readOnly }));
    assert.deepStrictEqual(p, { shown: 'Roses are red,\nviolets are blue.', ro: true });
    await win.click('#work-body .work-actions button:has-text("Use this version")');
    p = await win.evaluate(() => { const d = ws.docs.find((x) => x.name === 'Poem.md'); return { text: d.text, last: d.versions[d.versions.length - 1].text }; });
    assert.deepStrictEqual(p, { text: 'Roses are red,\nviolets are blue.', last: 'Changed by me' });
    ok('text documents keep versions (before Aeva\'s changes, and saved ones); an earlier one can be read and used again');

    // Search every project; a result opens its document in its project.
    await win.fill('#work-bar .work-search', 'violets blue');
    await win.waitForSelector('#work-body .work-result');
    p = await win.evaluate(() => ({ n: document.querySelectorAll('#work-body .work-result').length, first: $('#work-body .work-result b').textContent, where: $('#work-body .work-result .where').textContent, mark: $('#work-body .work-result mark').textContent }));
    assert.deepStrictEqual(p, { n: 1, first: 'Poem.md', where: 'Kitchen', mark: 'violets' });
    if (process.env.SHOTS) await win.screenshot({ path: `${process.env.SHOTS}/work-search.png` });
    await win.click('#work-body .work-result');
    p = await win.evaluate(() => ({ project: curProject().name, doc: docPath(activeDoc()), search: workSearch, box: $('#work-bar .work-search').value }));
    assert.deepStrictEqual(p, { project: 'Kitchen', doc: 'Poem.md', search: '', box: '' });
    ok('search finds words in every project\'s documents; a result opens the document in its project');

    // PNG of a drawing; Design's background and size are remembered.
    p = await win.evaluate(async (n) => { const png = await svgToPng(findDoc(n) ? findDoc(n).text : ws.docs.find((x) => x.name === n).text, '#ffffff'); const im = new Image(); im.src = png; await im.decode(); return { type: png.slice(0, 22), w: im.naturalWidth, h: im.naturalHeight }; }, sunName);
    assert.deepStrictEqual(p, { type: 'data:image/png;base64,', w: 200, h: 200 });
    await win.evaluate((n) => { const d = ws.docs.find((x) => x.name === n); ws.project = d.project || null; ws.active = d.id; setWorkSub('design', false); renderWork(); }, sunName);
    await win.selectOption('#work-body select[aria-label="Background"]', 'dark');
    assert.strictEqual(await win.evaluate(() => localStorage.getItem('aeva.designBg')), 'dark');
    assert.ok(await win.evaluate(() => [...document.querySelectorAll('#work-body .work-actions button')].some((b) => b.textContent === 'PNG…')));
    await win.selectOption('#work-body select[aria-label="Background"]', 'white');
    ok('a drawing becomes a PNG at twice its size; Design\'s background choice is remembered');

    // A screen shows the design check under it; its button asks Aeva to fix what it found.
    p = await win.evaluate(() => {
      ws.docs.push({ id: 'checktest', name: 'Check test.svg', lang: 'svg', spec: 'device: iphone\naccent: #B45309\ntitle: Hi\nbutton: Submit\nbutton: Go', text: '', project: ws.project || null, folder: '', updated: Date.now() });
      const d = ws.docs[ws.docs.length - 1]; d.text = PaiScreens.render(d.spec).svg;
      ws.active = 'checktest'; setWorkSub('design', false); renderWork();
      const box = $('#design-check');
      return { items: box ? box.querySelectorAll('li').length : -1, btn: Boolean(box && [...box.querySelectorAll('button')].some((x) => x.textContent === 'Ask Aeva to fix these')), ctx: (workContext('make it look better').check || []).length };
    });
    assert.deepStrictEqual(p, { items: 3, btn: true, ctx: 3 });
    await win.evaluate(() => { ws.docs = ws.docs.filter((x) => x.id !== 'checktest'); });
    ok('a screen shows the design check (Apple\'s rules) with "Ask Aeva to fix these", and Aeva is told what it found');

    // Rulers and guides over a drawing; a drawing's own design check; Aeva is told the guides.
    p = await win.evaluate(() => {
      ws.docs.push({ id: 'guidetest', name: 'Guide test.svg', lang: 'svg', text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect x="33.5" y="37" width="447" height="441" rx="111" fill="#0F766E"/><circle cx="257" cy="249" r="61" fill="#fff"/><rect x="490" y="10" width="70" height="30" fill="#f00"/><text x="256" y="420" font-family="Papyrus" fill="#fff">K</text></svg>', project: ws.project || null, folder: '', updated: Date.now() });
      ws.active = 'guidetest'; setWorkSub('design', false); renderWork();
      const c = workContext('make it better');
      return { sel: Boolean($('#work-body select[aria-label="Rulers and guides"]')), rules: svgReview(findDoc('Guide test.svg').text).map((x) => x.rule), canvas: c.canvas && c.canvas.w, guides: (c.canvas && c.canvas.guides || []).join('; '), check: (c.check || []).length };
    });
    assert.deepStrictEqual([p.sel, p.rules, p.canvas, p.check], [true, ['grid', 'canvas', 'font'], 512, 3]);
    assert.match(p.guides, /center at x = 256; .*optical center at y = 240.6/);
    for (const mode of ['rulers', 'grid', 'layout']) {
      await win.selectOption('#work-body select[aria-label="Rulers and guides"]', mode);
      const shown = await win.evaluate(() => (() => { const u = $('#design-canvas img').src; const b = u.split(',')[1] || ''; return /;base64,/.test(u) ? decodeURIComponent(escape(atob(b))) : decodeURIComponent(b); })());
      assert.match(shown, /id="rulers"/);
      if (mode === 'grid') assert.match(shown, />grid 8</);
      if (mode === 'layout') assert.match(shown, />optical center</);
      if (process.env.SHOTS) await win.screenshot({ path: `${process.env.SHOTS}/guides-${mode}.png` });
    }
    assert.strictEqual(await win.evaluate(() => localStorage.getItem('aeva.designGuides')), 'layout');
    await win.evaluate(() => { ws.docs = ws.docs.filter((x) => x.id !== 'guidetest'); ws.docs.push({ id: 'webguide', name: 'Web guide.svg', lang: 'svg', spec: 'device: web\naccent: #0F766E\nnav: Kayal | Rooms, Contact | Book\nhero: Wake up | A homestay | Book a Stay\nsection: Rooms\ncard: A | b | c\ncard: D | e | f\ncard: G | h | i', text: '', project: ws.project || null, folder: '', updated: Date.now() }); const d = findDoc('Web guide.svg'); d.text = PaiScreens.render(d.spec).svg; ws.active = 'webguide'; renderWork(); });
    assert.match(await win.evaluate(() => (() => { const u = $('#design-canvas img').src; const b = u.split(',')[1] || ''; return /;base64,/.test(u) ? decodeURIComponent(escape(atob(b))) : decodeURIComponent(b); })()), />content 1120</);
    if (process.env.SHOTS) await win.screenshot({ path: `${process.env.SHOTS}/guides-web.png` });
    await win.selectOption('#work-body select[aria-label="Rulers and guides"]', 'off');
    await win.evaluate(() => { ws.docs = ws.docs.filter((x) => x.id !== 'webguide'); });
    ok('rulers, the 8-point grid and layout guides show over a design and are remembered; drawings get their own design check; Aeva is told the canvas guides');

    // A big drawing open: a request over the model's room is sent again, shorter, instead of failing.
    await win.evaluate(() => {
      const big = `<svg viewBox="0 0 1440 3000" width="1440" height="3000">\n${Array.from({ length: 700 }, (_, i) => `<rect x="${i % 40}" y="${i * 4}" width="120" height="40" rx="8" fill="#f2f2f7"/>`).join('\n')}\n</svg>`;
      ws.docs.push({ id: 'roomtest', name: 'Big page.svg', lang: 'svg', text: big, project: ws.project || null, folder: '', updated: Date.now() });
      ws.active = 'roomtest'; setWorkSub('design', false); renderWork();
    });
    r = await ask(win, 'room test: make it look better');
    const sizes = (t) => ((t.match(/\[\[room: ([\d, ]+)/) || [])[1] || '').split(',').map((x) => Number(x.trim())).filter(Boolean);
    let room = sizes(r.text);
    assert.strictEqual(room.length, 2, r.text.slice(0, 300));
    // (already cut down to fit before it was sent: the drawing is cut further each time)
    assert.ok(room[1] < room[0] - 300, `sent again at ${room[1]} of ${room[0]} characters`);
    ok('a request bigger than the model\'s room is sent again shorter, and answered');
    // Refused twice: sent a third time, smaller again (the notes and the open drawing cut further).
    r = await ask(win, 'room test twice: make it look better');
    room = sizes(r.text);
    assert.strictEqual(room.length, 3, r.text.slice(0, 300));
    assert.ok(room[1] < room[0] - 300 && room[2] < room[1] - 100, `sizes ${room.join(', ')}`);
    assert.doesNotMatch(r.text, /exceeds the available context/);
    if (/real (\d+)/.test(r.text)) console.log(`  (last request: ${r.text.match(/real (\d+)/)[1]} real tokens)`);
    await win.evaluate(() => { ws.docs = ws.docs.filter((x) => x.id !== 'roomtest'); });
    ok('refused twice as too big: sent a third time, smaller, and answered');

    // Back as before for the restart check.
    await win.evaluate((n) => { ws.docs = ws.docs.filter((x) => x.name !== 'Poem.md' && x.name !== n); ws.project = ws.projects.find((x) => x.name === 'Rain').id; ws.active = findDoc('Notes/Cast.md').id; setWorkSub('docs', false); saveWork(); renderWork(); }, sunName);
    if (process.env.SHOT) await win.screenshot({ path: process.env.SHOT });
    await win.waitForTimeout(1000); // saved
  } finally {
    await app.close();
  }

  ({ app, win } = await launch());
  try {
    await win.waitForTimeout(800);
    const s = await win.evaluate(() => ({ all: ws.docs.map(docPath), project: (curProject() || {}).name, shown: projDocs().map(docPath) }));
    assert.deepStrictEqual(s, { all: ['code.js', 'Todo.md', 'snippet.py', 'Test Bakery.svg', 'Recipes/Notes.md', 'Scenes/Scene 1.md', 'Test Bakery login.svg', 'Shopping.md', 'Scenes/Scene 2.md', 'Notes/Cast.md'], project: 'Rain', shown: ['Scenes/Scene 1.md', 'Test Bakery login.svg', 'Scenes/Scene 2.md', 'Notes/Cast.md'] });
    ok('the documents, projects and folders are saved and come back after a restart, in the same project');

    // After a plain question, with the tab closed: nobody asked for a drawing, so one is left out.
    await win.evaluate(() => { if (workMode) setWorkMode(false); history = []; });
    const docsBefore = s.all.length;
    const r = await ask(win, 'What is 17 times 6?');
    assert.strictEqual(r.text, '17 times 6 is 102. Told not to draw.');
    assert.strictEqual(await win.evaluate(() => ws.docs.length), docsBefore);
    ok('a drawing nobody asked for, after a plain question, does not become a document');
  } finally {
    await app.close();
    srv.close();
  }
  console.log('all work checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
