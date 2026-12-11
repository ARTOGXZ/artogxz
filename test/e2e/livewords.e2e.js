'use strict';
// End-to-end test of the words shown as they are spoken (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/livewords.e2e.js
// Speech-to-text is a stand-in (PORTABLE_AI_TEST_STT; the live guess is the first words, more the
// longer the recording). Checks: while talking, the message box shows the words so far (greyed,
// read-only), growing; a phrase written down at a pause stays and the next one follows it; when
// the question ends it is sent with the proper words and what was in the box before comes back;
// cancelled listening also gives the box back.
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-live-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, speakAnswers: false, speechToText: true, conversation: false }));
const ok = (m) => console.log(`ok - ${m}`);

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '5', PORTABLE_AI_TEST_STT: 'How can I improve the designs on my website today?|You know.' },
  });
  const win = await app.firstWindow();
  win.on('pageerror', (e) => console.log('pageerror:', e.message));
  try {
    for (let i = 0; i < 80; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(500); }
    await win.waitForTimeout(800);
    await win.evaluate(() => { openPanelAndFocus(); window.sttOn = () => true; /* the stand-in speech-to-text counts as there */ window.tone = (secs) => Float32Array.from({ length: Math.round(secs * 16000) }, (_, i) => Math.sin(i / 8) * 0.3); });
    await win.evaluate(() => { document.querySelector('#input').value = 'my draft'; });
    const box = () => win.evaluate(() => ({ v: document.querySelector('#input').value, ro: document.querySelector('#input').readOnly, live: document.querySelector('#composer').classList.contains('live-dictation') }));

    await win.evaluate(() => { window.liveInfo1 = { source: 'button' }; listener.h.onProgress(tone(1), liveInfo1); });
    await win.waitForTimeout(300);
    let b = await box();
    assert.deepStrictEqual(b, { v: 'my draft How can', ro: true, live: true }, JSON.stringify(b));
    await win.evaluate(() => listener.h.onProgress(tone(2.5), liveInfo1));
    await win.waitForTimeout(300);
    assert.strictEqual((await box()).v, 'my draft How can I improve the');
    ok('while talking, the box shows the words so far, growing (greyed, read-only), after what was typed');

    // A pause: that phrase is written down properly; the next words follow it.
    await win.evaluate(() => listener.h.onSegment(tone(2.5), liveInfo1));
    await win.waitForTimeout(300);
    assert.strictEqual((await box()).v, 'my draft How can I improve the designs on my website today?');
    await win.evaluate(() => listener.h.onProgress(tone(1), liveInfo1));
    await win.waitForTimeout(300);
    assert.strictEqual((await box()).v, 'my draft How can I improve the designs on my website today? How can');
    ok('a phrase finished at a pause stays, and the next one follows it');

    // The question ends: sent with the proper words; the draft comes back.
    await win.evaluate(() => { const all = tone(4); listener.h.onQuestion(all, { ...liveInfo1, seconds: 4, tail: tone(1.5) }); });
    for (let i = 0; i < 60; i++) { if (await win.evaluate(() => history.some((m) => m.role === 'assistant') && !current)) break; await win.waitForTimeout(150); }
    await win.waitForTimeout(500);
    const sent = await win.evaluate(() => history.find((m) => m.role === 'user').display.text);
    assert.match(sent, /^How can I improve the designs on my website today\?/);
    b = await box();
    assert.deepStrictEqual(b, { v: 'my draft', ro: false, live: false }, JSON.stringify(b));
    ok('when the question ends it is sent, and what was in the box before comes back');

    // Cancelled: the box comes back too.
    await win.evaluate(() => { window.liveInfo2 = { source: 'button' }; listener.h.onProgress(tone(1), liveInfo2); });
    await win.waitForTimeout(300);
    assert.strictEqual((await box()).ro, true);
    await win.evaluate(() => { listener.h.onState('listening'); listener.h.onState('idle'); });
    await win.waitForTimeout(700);
    b = await box();
    assert.deepStrictEqual(b, { v: 'my draft', ro: false, live: false }, JSON.stringify(b));
    ok('cancelled listening gives the box back');

    // Text put in while the box is hidden (panel closed) isn't cut off once it shows.
    const fit = () => win.evaluate(() => { const i = document.querySelector('#input'); return { h: i.offsetHeight, sh: i.scrollHeight }; });
    await win.evaluate(() => { document.querySelector('#dock').style.display = 'none'; input.value = 'Good morning'; autoSize(); });
    await win.evaluate(() => { document.querySelector('#dock').style.display = ''; });
    await win.waitForTimeout(300);
    b = await fit();
    assert.ok(b.h >= 28 && b.h >= b.sh, `box ${b.h}px for ${b.sh}px of text`);
    // A narrower box: long text wraps, and the box grows with it.
    await win.evaluate(() => { input.value = 'word '.repeat(30); autoSize(); document.querySelector('.field-wrap').style.maxWidth = '160px'; });
    await win.waitForTimeout(300);
    b = await fit();
    assert.ok(b.h >= Math.min(140, b.sh), `narrow box ${b.h}px for ${b.sh}px of text`);
    await win.evaluate(() => { document.querySelector('.field-wrap').style.maxWidth = ''; input.value = 'my draft'; autoSize(); });
    ok('text put in while the box was hidden or at another width is not cut off');
  } finally {
    await app.close();
  }
  console.log('all live-words checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
