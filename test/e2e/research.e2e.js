'use strict';
// End-to-end test of background research in the real app (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/research.e2e.js
// Checks: "look into X and let me know" answers at once and the work goes on in the background
// (searches reach the search service); a toast with Show appears when it's ready; "show me what
// you found" shows the report with its sources; the next answer knows about it; with web
// search off it says so.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-research-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
const dataDir = path.join(root, 'Aeva System', 'data');

const http = require('http');
const searched = [];
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/ddg')) {
    searched.push(new URL(req.url, 'http://x').searchParams.get('q'));
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<div class="result"><h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fprinters">Best printers 2026</a></h2><a class="result__snippet">The Bambu A1 is popular.</a></div>');
    return;
  }
  res.writeHead(404); res.end();
});
const ok = (m) => console.log(`ok - ${m}`);

async function launch() {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2', MOCK_SITUATION: '1', PORTABLE_AI_TEST_FRONT_APP: 'Figma', PORTABLE_AI_SEARCH_DDG: process.env.PORTABLE_AI_SEARCH_DDG },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  for (let i = 0; i < 80; i++) {
    if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break;
    await win.waitForTimeout(500);
  }
  await win.waitForTimeout(1500);
  await win.evaluate(() => openPanelAndFocus());
  await win.waitForTimeout(500);
  return { app, win };
}

async function ask(win, text) {
  await win.evaluate((t) => { document.querySelector('#input').value = t; send(); }, text);
  for (let i = 0; i < 120; i++) {
    if (await win.evaluate(() => !current)) break;
    await win.waitForTimeout(250);
  }
  return win.evaluate(() => {
    const last = history[history.length - 1];
    const user = history[history.length - 2];
    return { text: last.display ? last.display.text : '', actions: last.actions || [], userChips: [...document.querySelectorAll('.msg.user')].pop().textContent, screen: Boolean(user && user.screen) };
  });
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.PORTABLE_AI_SEARCH_DDG = `http://127.0.0.1:${server.address().port}/ddg`;
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: true }));
  const { app, win } = await launch();
  try {
    const t0 = Date.now();
    let r = await ask(win, 'Look into the best 3D printers under $500 and let me know');
    assert.strictEqual(r.text, "On it. I'll look into the best 3D printers under $500 in the background and tell you when it's ready. Carry on meanwhile.");
    assert.ok(Date.now() - t0 < 8000, 'answered at once');
    ok('"look into X and let me know" is answered at once');
    let shown = false;
    for (let i = 0; i < 120 && !shown; i++) {
      shown = await win.evaluate(() => [...document.querySelectorAll('.toast.offer')].some((t) => /finished looking into the best 3D printers/.test(t.textContent)));
      if (!shown) await win.waitForTimeout(500);
    }
    assert.ok(shown, 'a toast says it is ready');
    assert.ok(searched.length >= 1, 'the search service was asked');
    ok(`the research ran in the background (${searched.length} search${searched.length > 1 ? 'es' : ''}) and a toast with Show appeared`);
    r = await ask(win, 'hello');
    assert.match(r.text, /Research ready that the user hasn't seen yet: "the best 3D printers under \$500"/, r.text);
    ok('the next answer knows the research is ready');
    await win.evaluate(() => [...document.querySelectorAll('.toast.offer .btn')].find((b) => b.textContent === 'Show').click());
    for (let i = 0; i < 60; i++) { if (await win.evaluate(() => !current && history.length >= 6)) break; await win.waitForTimeout(250); }
    const last = await win.evaluate(() => { const m = history[history.length - 1]; return { text: m.display.text, sources: (m.sources || []).length }; });
    assert.match(last.text, /^\*\*the best 3D printers under \$500\*\*\n\n/, last.text);
    assert.ok(last.sources >= 1, 'with its sources');
    ok('Show puts the report in the chat, with its sources');
    r = await ask(win, 'hello again');
    assert.doesNotMatch(r.text, /hasn't seen yet/, 'seen now');
    await win.evaluate(() => saveSetting({ webSearch: false }));
    await win.waitForTimeout(300);
    r = await ask(win, 'research the Vision Pro in the background');
    assert.match(r.text, /I need web search for that, and it is off/);
    ok('with web search off, it says so');
  } finally {
    await app.close();
    server.close();
  }
  console.log('all research checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
