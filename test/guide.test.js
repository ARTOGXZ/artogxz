'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Guide, goalOf, prompt, parseStep, SCHEMA, NEXT, STOP } = require('../app/lib/guide');

test('guide: which messages start it, and the goal in them', () => {
  assert.strictEqual(goalOf('Guide me through exporting a PDF in Pages'), 'exporting a PDF in Pages');
  assert.strictEqual(goalOf('can you walk me through setting up a Focus mode?'), 'setting up a Focus mode');
  assert.strictEqual(goalOf('show me step by step how to add a printer'), 'add a printer');
  assert.strictEqual(goalOf('please guide me how to change my wallpaper'), 'change my wallpaper');
  assert.strictEqual(goalOf('teach me step-by-step to make a pivot table in Numbers.'), 'make a pivot table in Numbers');
  for (const no of ['how do I export a PDF?', 'guide me', 'show me the weather', 'what is a guide?', 'walk me']) assert.strictEqual(goalOf(no), '', no);
});

test('guide: "next" and "stop" while it runs', () => {
  for (const t of ['next', 'Next.', 'done', 'ok', 'I did it', 'got it', 'what now?', 'continue']) assert.match(t, NEXT);
  for (const t of ['stop', 'Stop the guide.', 'cancel', 'end guiding', 'never mind']) assert.match(t, STOP);
  for (const t of ['next week', 'stop the music', 'what is next to the file menu?']) { assert.doesNotMatch(t, NEXT, t); assert.doesNotMatch(t, STOP, t); }
});

test('guide: the prompt and the step the model gives', () => {
  const p = prompt({ goal: 'export a PDF', done: ['Click File.'], step: 2 });
  assert.match(p.system, /never do it yourself/);
  assert.match(p.system, /0 to 1000/);
  assert.match(p.text, /Goal: export a PDF\nSteps so far:\n1\. Click File\.\nThis is step 2/);
  assert.deepStrictEqual(SCHEMA.required, ['done', 'say']);
  assert.deepStrictEqual(parseStep('{"done":false,"say":"Click Export.","x":612,"y":88,"label":"Export"}'), { done: false, say: 'Click Export.', point: { x: 612, y: 88, label: 'Export' } });
  assert.deepStrictEqual(parseStep('{"done":false,"say":"Press Command-S."}'), { done: false, say: 'Press Command-S.', point: null });
  assert.strictEqual(parseStep('{"done":false,"say":"x","x":5000,"y":-3}').point.x, 1000);
  assert.strictEqual(parseStep('not json'), null);
  assert.strictEqual(parseStep('{"done":false,"say":""}'), null);
});

// A stand-in screen: three steps, the user "clicks" after each (idle time drops, then rises).
function fake({ steps, idle, stallMs = 400 }) {
  const shots = [];
  const seen = [];
  const shown = [];
  let hidden = 0;
  const g = new Guide({
    capture: async () => { const s = { url: `data:image/png;base64,SHOT${shots.length}`, display: { id: 1, bounds: { x: 0, y: 0, width: 100, height: 100 } } }; shots.push(s); return s; },
    ask: async ({ image, step, done }) => { seen.push({ image, step, done: [...done] }); return steps[step - 1] || { done: true, say: 'Finished.' }; },
    show: (x) => shown.push(x),
    hide: () => { hidden++; },
    idleSeconds: idle,
    quietMs: 200, pollMs: 20, settleMs: 10, stallMs,
  });
  return { g, shots, seen, shown, hidden: () => hidden };
}
const wait = (g, ev) => new Promise((r) => g.once(ev, r));

test('guide: one step at a time, waits for the user, ends when done, and drops each screenshot', async () => {
  let t0 = Date.now();
  // The user acts 1.2 s after each step appears, then stops: idle time 0 then growing.
  const idle = () => { const s = (Date.now() - t0) / 1000; return s < 1.2 ? s : s - 1.2; };
  const steps = [{ done: false, say: 'Click File.', point: { x: 10, y: 5, label: 'File' } }, { done: false, say: 'Press Command-E.', point: null }, { done: true, say: 'The PDF is exported.' }];
  const f = fake({ steps, idle, stallMs: 10000 });
  const events = [];
  f.g.on('step', (s) => { events.push(s); t0 = Date.now(); });
  f.g.start('export a PDF');
  while (f.g.active) await new Promise((r) => setTimeout(r, 50));
  assert.deepStrictEqual(events.map((e) => [e.n, e.say, e.done]), [[1, 'Click File.', false], [2, 'Press Command-E.', false], [3, 'The PDF is exported.', true]]);
  assert.strictEqual(f.seen[0].image, 'data:image/png;base64,SHOT0');
  assert.deepStrictEqual(f.seen[2].done, ['Click File.', 'Press Command-E.']);
  // Pointed at the thing; without a point, the step is shown near the top.
  assert.deepStrictEqual(f.shown[0].point, { x: 10, y: 5, label: '1. Click File.' });
  assert.deepStrictEqual(f.shown[1].point, { x: 500, y: 60, label: '2. Press Command-E.' });
  // Every screenshot was let go after its look.
  assert.ok(f.shots.length === 3 && f.shots.every((s) => s.url === null), JSON.stringify(f.shots.map((s) => s.url)));
  assert.ok(f.hidden() >= 3, 'the pointer is hidden before each screenshot and at the end');
});

test('guide: "next" moves on at once; no input pauses it; stop ends it', async () => {
  const steps = [{ done: false, say: 'Click File.', point: null }, { done: false, say: 'Click Export.', point: null }, { done: false, say: 'Click Save.', point: null }];
  const f = fake({ steps, idle: () => 999 }); // the user doesn't touch anything
  const said = [];
  f.g.on('step', (s) => said.push(s.say));
  f.g.start('export');
  await wait(f.g, 'step');
  await wait(f.g, 'paused'); // no input for stallMs
  assert.strictEqual(f.g.state().paused, true);
  assert.ok(f.g.next());
  await wait(f.g, 'step');
  assert.deepStrictEqual(said, ['Click File.', 'Click Export.']);
  const ended = wait(f.g, 'ended');
  assert.ok(f.g.stop('stopped by the user'));
  assert.deepStrictEqual(await ended, { reason: 'stopped by the user', steps: 2 });
  assert.strictEqual(f.g.active, false);
  assert.strictEqual(f.g.next(), false);
});

test('guide: at most maxSteps steps; a model that gives nothing usable stops it with a reason', async () => {
  const loop = new Guide({ capture: async () => ({ url: 'x', display: {} }), ask: async () => ({ done: false, say: 'Again.', point: null }), show() {}, hide() {}, idleSeconds: () => 999, maxSteps: 2, quietMs: 10, pollMs: 5, settleMs: 1, stallMs: 50 });
  const last = [];
  loop.on('step', (s) => last.push(s));
  loop.on('paused', () => loop.next());
  loop.start('x');
  while (loop.active) await new Promise((r) => setTimeout(r, 20));
  assert.match(last[last.length - 1].say, /That's 2 steps; I've stopped the guide/);

  const bad = new Guide({ capture: async () => ({ url: 'x', display: {} }), ask: async () => null, show() {}, hide() {}, idleSeconds: () => 999, quietMs: 10, pollMs: 5, settleMs: 1 });
  const out = [];
  bad.on('step', (s) => out.push(s));
  bad.start('x');
  while (bad.active) await new Promise((r) => setTimeout(r, 20));
  assert.match(out[0].say, /I had to stop the guide: the model did not give a usable step/);
});

test('guide: the engine can erase its working memory (needs --slot-save-path), not for the note-search model', () => {
  const { serverArgs } = require('../app/lib/engine');
  const base = { modelPath: 'm.gguf', contextTokens: 8192, port: 1, slotDir: '/drive/runtime-slots' };
  const a = serverArgs(base);
  assert.strictEqual(a[a.indexOf('--slot-save-path') + 1], '/drive/runtime-slots');
  assert.ok(!serverArgs({ ...base, embedding: true }).includes('--slot-save-path'));
  assert.ok(!serverArgs({ ...base, slotDir: null }).includes('--slot-save-path'));
});
