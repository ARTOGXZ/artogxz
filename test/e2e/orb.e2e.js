'use strict';
// The orb: a 44 px orb in a 70 px window, with Aeva herself (a little dumpling) at home in it. Her
// face follows what she is doing, with some attitude; her eyes follow the pointer, and a click opens the panel.
//   NODE_PATH=/opt/node-tools/node_modules node test/e2e/orb.e2e.js
// Screenshots of each face go to $TMPDIR/aeva-orb-<state>.png (taken with the window enlarged).
const { _electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-orb-e2e-'));
fs.mkdirSync(path.join(root, 'Aeva System', 'models'), { recursive: true });
fs.mkdirSync(path.join(root, 'Aeva System', 'data'), { recursive: true });
for (const f of ['gemma-4-E4B-it-Q4_0.gguf', 'mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root, 'Aeva System', 'models', f), 'x');
const engine = path.join(root, 'engine');
fs.mkdirSync(engine);
fs.writeFileSync(path.join(engine, 'llama-server'), `#!/bin/sh\nexec node "${path.join(REPO, 'test/fixtures/mock-llama-server.js')}" "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(root, 'Aeva System', 'data', 'settings.json'), JSON.stringify({ hideIp: false, factCheck: false, webSearch: false, speakAnswers: false, conversation: false, motion: 'full' }));
const ok = (m) => console.log(`ok - ${m}`);

(async () => {
  const app = await _electron.launch({
    executablePath: path.join(REPO, 'node_modules/electron/dist/electron'),
    args: [path.join(REPO, 'app'), `--engine-dir=${engine}`, '--no-sandbox'],
    env: { ...process.env, PORTABLE_AI_ROOT: root, MOCK_DEVICES: 'Metal: Apple M4 (16384 MiB, 12000 MiB free)', PORTABLE_AI_TEST_KEYSTORE: 'e2e-key', MOCK_WORD_MS: '2' },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  const bounds = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  try {
    for (let i = 0; i < 120; i++) { if (await win.evaluate(() => typeof app !== 'undefined' && app.phase).catch(() => '') === 'ready') break; await win.waitForTimeout(250); }
    await win.waitForTimeout(400);
    assert.ok(await win.evaluate(() => document.body.classList.contains('mode-orb')), 'starts minimised');
    const b = await bounds();
    assert.deepStrictEqual([b.width, b.height], [70, 70], 'the orb window is 70 px');
    const size = await win.evaluate(() => { const r = document.querySelector('#orb').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
    assert.deepStrictEqual(size, [44, 44], 'the orb itself is 44 px');
    ok('the orb is smaller: 44 px in a 70 px window (was 48 in 76)');

    const aeva = await win.evaluate(() => { const s = document.querySelector('#orb .mascot'); const r = s && s.getBoundingClientRect(); return s && { w: r.width, skin: getComputedStyle(s.querySelector('.d-skin')).fill }; });
    assert.ok(aeva && aeva.w > 30 && /207, 230, 250/.test(aeva.skin), JSON.stringify(aeva));
    ok('Aeva (the dumpling) is drawn in the orb');
    const behind = await win.evaluate(() => ['#orb .orb-core', '#title-aeva .orb-core'].map((q) => { const c = getComputedStyle(document.querySelector(q)); return [c.backgroundColor, c.backgroundImage]; }));
    assert.deepStrictEqual(behind, [['rgb(0, 0, 0)', 'none'], ['rgb(0, 0, 0)', 'none']]);
    assert.strictEqual(await win.evaluate(() => document.querySelectorAll('.orb-glow').length), 0, 'no glow around her');
    ok('plain black and no glow behind her, in the orb and in the title bar');

    // Its eyes follow the pointer (main.js win:pointer), only while minimised.
    const p = await win.evaluate(() => pai.pointer());
    assert.ok(p && Number.isFinite(p.dx) && Number.isFinite(p.dy), JSON.stringify(p));
    await win.waitForTimeout(500);
    const look = await win.evaluate(() => [document.querySelector('#orb').style.getPropertyValue('--lx'), document.querySelector('#orb').style.getPropertyValue('--ly')]);
    assert.ok(look.every((v) => /^-?\d+(\.\d+)?px$/.test(v) && Math.abs(parseFloat(v)) <= 1.81), JSON.stringify(look));
    ok(`her eyes follow the pointer (${look.join(', ')}), staying on her face`);

    // Faces: what shows for each state. (Transitions off and no random quirks, so each face is read as it settles.)
    await win.addStyleTag({ content: '#orb *, #orb { transition: none !important; }' });
    await win.evaluate(() => { document.body.dataset.quirks = 'off'; });
    const face = () => win.evaluate(() => {
      const o = (sel) => Number(getComputedStyle(document.querySelector(`#orb ${sel}`)).opacity);
      const peek = new DOMMatrix(getComputedStyle(document.querySelector('#orb .d-peek')).transform).f;
      return { eyes: o('.d-eyes'), shut: o('.d-shut'), smile: o('.d-smile'), open: o('.d-open'), frown: o('.d-frown'), sweat: o('.d-sweat'), steam: o('.d-steam path'), z: o('.d-z'), peek };
    });
    const shot = async (name) => {
      // Three times bigger with the same margins as at 70 px, so it looks as it does, only bigger.
      await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; const r = w.getBounds(); w.setBounds({ x: r.x, y: r.y, width: 210, height: 210 }); });
      await win.evaluate(() => { document.querySelector('#orb').style.inset = '39px'; });
      await win.waitForTimeout(700);
      await win.screenshot({ path: path.join(os.tmpdir(), `aeva-orb-${name}.png`) });
      await win.evaluate(() => { document.querySelector('#orb').style.inset = ''; });
      await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; const r = w.getBounds(); w.setBounds({ x: r.x, y: r.y, width: 70, height: 70 }); });
    };
    const setState = (cls) => win.evaluate((c) => {
      document.body.classList.remove('busy', 'listening', 'speaking', 'phase-error', 'phase-starting', 'phase-detecting', 'phase-loading', 'thermal-hot');
      for (const k of ['doing', 'idle', 'waking']) delete document.body.dataset[k];
      const phase = c.find((k) => k.startsWith('phase-'));
      if (phase) document.body.classList.remove('phase-ready');
      else document.body.classList.add('phase-ready');
      const waking = phase && PaiMood.waking(phase.slice(6));
      if (waking) document.body.dataset.waking = waking;
      for (const k of c) document.body.classList.add(k);
    }, cls);
    const settle = () => win.waitForTimeout(700);
    // The app's own status updates (every few seconds) put the real phase and heat back; a check
    // that fakes them tries again if one came in between.
    const faceFor = async (cls, good) => {
      let got;
      for (let i = 0; i < 5; i++) { await setState(cls); await win.waitForTimeout(350); got = await face(); if (good(got)) return got; }
      return got;
    };

    await setState([]); await settle();
    let f = await face();
    assert.ok(f.eyes === 1 && f.smile === 1 && f.shut === 0 && f.open === 0 && f.steam === 0, `idle: ${JSON.stringify(f)}`);
    await shot('idle');
    f = await faceFor(['phase-starting'], (x) => x.shut === 1 && x.z === 1);
    assert.ok(f.eyes === 0 && f.shut === 1 && f.z === 1 && f.peek > 8, `starting: ${JSON.stringify(f)}`);
    await shot('sleeping');
    await setState(['busy']); await settle();
    f = await face();
    assert.ok(f.eyes === 1 && f.steam > 0, `thinking: ${JSON.stringify(f)}`);
    await shot('thinking');
    await setState(['listening']); await settle();
    f = await face();
    assert.ok(f.open === 1 && f.smile === 0 && f.peek < 3, `listening: ${JSON.stringify(f)}`);
    await shot('listening');
    await setState(['speaking']); await settle();
    f = await face();
    assert.ok(f.open === 1 && f.smile === 0, `speaking: ${JSON.stringify(f)}`);
    f = await faceFor(['phase-error'], (x) => x.frown === 1);
    assert.ok(f.frown === 1 && f.smile === 0, `error: ${JSON.stringify(f)}`);
    await shot('worried');
    f = await faceFor(['thermal-hot'], (x) => x.sweat === 1);
    assert.ok(f.sweat === 1, `hot: ${JSON.stringify(f)}`);
    await shot('hot');
    await setState([]);
    ok('faces: asleep while starting, steam while thinking, popped up while listening, talking, worried on an error, sweating when hot');

    // It blinks now and then.
    let blinked = false;
    for (let i = 0; i < 70 && !blinked; i++) { blinked = await win.evaluate(() => document.body.classList.contains('blink')); if (!blinked) await win.waitForTimeout(100); }
    assert.ok(blinked, 'she blinks within 7 seconds');
    ok('she blinks');

    // Attitude: a smirk by default, quirks that show lids and a raised brow, a wink, a huff.
    const op = (sel) => win.evaluate((x) => Number(getComputedStyle(document.querySelector(`#orb ${x}`)).opacity), sel);
    const mark = (k, on) => win.evaluate(([x, y]) => { const [kind, v] = x.split(':'); if (kind === 'class') document.body.classList.toggle(v, y); else if (y) document.body.dataset[kind] = v; else delete document.body.dataset[kind]; }, [k, on]);
    const quirkFace = async (cls) => { await mark(cls, true); await win.waitForTimeout(400);
      const r = await win.evaluate(() => ({ eyeR: getComputedStyle(document.querySelector('#orb .d-eye-r')).transform }));
      const f2 = { lids: await op('.d-lids'), brow: await op('.d-brow-up'), cross: await op('.d-brow-cross'), flat: await op('.d-flat'), smile: await op('.d-smile'), ...r };
      await mark(cls, false); await win.waitForTimeout(300); return f2; };
    assert.strictEqual(await win.evaluate(() => document.querySelector('#orb .d-smile').getAttribute('d')), 'M-3 12.8 q3 2.3 6.4 -0.9', 'a lopsided smirk');
    let q = await quirkFace('idle:side');
    assert.ok(q.lids === 1 && q.brow === 1, `side-eye: ${JSON.stringify(q)}`);
    await mark('idle:side', true); await shot('side-eye'); await mark('idle:side', false);
    q = await quirkFace('idle:wink');
    assert.ok(/matrix\(1, 0, 0, 0\.12/.test(q.eyeR) && q.brow === 1, `wink: ${JSON.stringify(q)}`);
    q = await quirkFace('class:q-hmph');
    assert.ok(q.cross === 1 && q.flat === 1 && q.smile === 0, `hmph: ${JSON.stringify(q)}`);
    await win.evaluate(() => document.body.classList.add('q-hmph')); await shot('hmph'); await win.evaluate(() => document.body.classList.remove('q-hmph'));
    await mark('idle:wink', true); await shot('wink'); await mark('idle:wink', false);
    // Answer done: a smug wink.
    await win.evaluate(() => document.body.classList.add('busy')); await win.waitForTimeout(100);
    await win.evaluate(() => document.body.classList.remove('busy')); await win.waitForTimeout(450);
    assert.strictEqual(await win.evaluate(() => document.body.dataset.idle), 'wink', 'she winks when an answer is done');
    // Hover: a sassy line in the tooltip; the screen-reader label stays plain.
    await win.dispatchEvent('#orb', 'pointerenter');
    const tip = await win.evaluate(() => ({ title: document.querySelector('#orb').title, label: document.querySelector('#orb').getAttribute('aria-label') }));
    assert.ok(tip.title.length > tip.label.length && tip.title.endsWith(tip.label) && /^Aeva/.test(tip.label), JSON.stringify(tip));
    ok(`attitude: smirk, side-eye, wink (and after an answer), huff when dragged; hover says "${tip.title.split('\n')[0]}"`);

    // What she does is decided by mood.js: one prop for each task while she answers.
    const PROPS = { search: '.p-search', read: '.p-read', write: '.p-write', code: '.p-code', draw: '.p-draw', mail: '.p-mail', remind: '.p-remind',
      act: '.p-act', files: '.p-files', memory: '.p-memory', look: '.p-glasses', cool: '.p-fan', wake: '.p-coffee' };
    assert.deepStrictEqual(Object.keys(PROPS).sort(), (await win.evaluate(() => PaiMood.ACTIVITIES)).slice().sort(), 'every task has a look');
    const shown = () => win.evaluate(() => [...document.querySelectorAll('#orb .p')].filter((x) => Number(getComputedStyle(x).opacity) > 0.5).map((x) => [...x.classList].find((c) => c.startsWith('p-'))));
    for (const [doing, sel] of Object.entries(PROPS)) {
      await setState(['busy']); await mark(`doing:${doing}`, true); await win.waitForTimeout(250);
      const on = await shown();
      assert.ok(on.includes(sel.slice(1)), `${doing}: ${on}`);
      assert.ok(on.filter((x) => x !== 'p-glasses' && x !== 'p-loading').length <= 1, `${doing}: one prop at a time (${on})`);
      assert.strictEqual(await op('.d-steam path'), 0, `${doing}: no steam over the prop`);
      if (['search', 'write', 'draw', 'mail', 'remind', 'read'].includes(doing)) await shot(`doing-${doing}`);
    }
    await setState([]);
    // While waiting: coffee, humming, fanning, a nap (and she wakes with a stretch when you come by).
    for (const [idle, sel] of [['coffee', 'p-coffee'], ['hum', 'p-hum'], ['fan', 'p-fan']]) {
      await mark(`idle:${idle}`, true); await win.waitForTimeout(250);
      assert.ok((await shown()).includes(sel), idle);
      await shot(`idle-${idle}`);
      await mark(`idle:${idle}`, false);
    }
    await mark('idle:nap', true); await win.waitForTimeout(250);
    f = await face();
    assert.ok(f.shut === 1 && f.z === 1 && f.eyes === 0, `nap: ${JSON.stringify(f)}`);
    await win.dispatchEvent('#orb', 'pointerenter');
    assert.strictEqual(await win.evaluate(() => document.body.dataset.idle), 'stretch', 'she wakes up with a stretch when you come by');
    await mark('idle:stretch', false);
    // While the model loads: looking around, then coffee with a loading ring.
    const retry = async (cls, good) => { let got; for (let i = 0; i < 5; i++) { await setState(cls); await win.waitForTimeout(300); got = await good(); if (got === true) return true; } return got; };
    assert.strictEqual(await retry(['phase-detecting'], async () => (await win.evaluate(() => document.body.dataset.waking)) === 'scan' || 'no scan'), true);
    assert.strictEqual(await retry(['phase-loading'], async () => { const on = await shown(); return (on.includes('p-coffee') && on.includes('p-loading')) || `loading: ${on}`; }), true);
    await shot('loading');
    await setState([]);
    // A reminder is due: she hops with a ringing clock.
    await win.evaluate(() => { needed(); doIdle('alarm'); }); await win.waitForTimeout(250);
    assert.ok((await shown()).includes('p-remind'), 'alarm');
    await mark('idle:alarm', false);
    ok('she shows what she is doing: a prop for each task, coffee, humming, fanning, naps, a loading ring, an alarm');

    // With Animations off it stops looking around and blinking.
    await win.evaluate(() => saveSetting({ motion: 'off' }));
    await win.waitForTimeout(800);
    const still = await win.evaluate(() => [document.querySelector('#orb').style.getPropertyValue('--lx'), getComputedStyle(document.querySelector('#orb .d-body')).animationName]);
    assert.deepStrictEqual(still, ['', 'none'], 'no eye movement or breathing with Animations off');
    ok('Animations off: she keeps still');

    // A click still opens Aeva.
    await win.evaluate(() => saveSetting({ motion: 'full' }));
    await win.click('#orb');
    for (let i = 0; i < 20 && !(await win.evaluate(() => document.body.classList.contains('mode-panel'))); i++) await win.waitForTimeout(150);
    assert.ok(await win.evaluate(() => document.body.classList.contains('mode-panel')), 'a click opens the panel');
    assert.strictEqual(await win.evaluate(() => pai.pointer()), null, 'no pointer reading while the panel is open');
    ok('a click on her opens the panel');

    // In the panel she sits in the title bar: the same drawing, the same faces, eyes on the pointer.
    const t = await win.evaluate(() => { const a = document.querySelector('#title-aeva'); const r = a.getBoundingClientRect(); return { svg: Boolean(a.querySelector('svg.mascot')), w: Math.round(r.width), clip: a.querySelector('[clip-path]').getAttribute('clip-path'), dot: getComputedStyle(document.querySelector('#status-dot')).display }; });
    assert.deepStrictEqual(t, { svg: true, w: 30, clip: 'url(#d-home-title)', dot: 'none' });
    await win.evaluate(() => { document.body.dataset.quirks = 'off'; document.body.classList.add('busy'); document.body.dataset.doing = 'search'; });
    await win.waitForTimeout(300);
    assert.strictEqual(await win.evaluate(() => Number(getComputedStyle(document.querySelector('#title-aeva .p-search')).opacity)), 1, 'her props show in the title bar too');
    await win.mouse.move(380, 400);
    await win.waitForTimeout(200);
    const tl = await win.evaluate(() => [document.querySelector('#title-aeva').style.getPropertyValue('--lx'), document.querySelector('#title-aeva').style.getPropertyValue('--ly')]);
    assert.ok(parseFloat(tl[0]) > 0 && parseFloat(tl[1]) > 0, `she looks down-right toward the pointer: ${tl}`);
    await win.screenshot({ path: path.join(os.tmpdir(), 'aeva-orb-titlebar.png'), clip: { x: 0, y: 0, width: 300, height: 60 } });
    await win.evaluate(() => { document.body.classList.remove('busy'); delete document.body.dataset.doing; });
    ok('in the panel she sits in the title bar, with her props, and her eyes follow the pointer');
    assert.deepStrictEqual(errors, []);
  } finally {
    await app.close();
  }
  console.log('all orb checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
