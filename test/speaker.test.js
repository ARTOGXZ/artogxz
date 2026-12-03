'use strict';
// The voice (app/renderer/voice.js) with stand-ins for the browser.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { attach, forFile } = require('../app/lib/applog');

const R = path.join(__dirname, '..', 'app', 'renderer');

// Speaks an answer that arrives in pieces; returns whether "speaking" is still on at the end.
async function speak(pieces) {
  const classes = new Set();
  const sandbox = {
    console, setTimeout, Promise, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} }, Blob: class {},
    Audio: class { play() { setTimeout(() => this.onended && this.onended(), 5); return Promise.resolve(); } pause() {} },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    window: { dispatchEvent() {} },
    document: { body: { classList: { contains: (c) => classes.has(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } }, querySelector: () => null },
    settings: { voiceName: 'af_heart' },
    pai: { speak: async () => ({ wav: new Uint8Array(4) }) },
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  for (const f of ['speech.js', 'memtags.js', 'points.js', 'searchtags.js', 'dotags.js', 'drafttags.js', 'voice.js']) vm.runInContext(fs.readFileSync(path.join(R, f), 'utf8'), sandbox, { filename: f });
  const sp = vm.runInContext('speaker', sandbox);
  sp.begin();
  let text = '';
  for (const p of pieces) { text += p; sp.feed(text); await new Promise((r) => setTimeout(r, 40)); }
  sp.feed(text, true);
  await new Promise((r) => setTimeout(r, 150));
  return classes.has('speaking');
}

test('voice: "speaking" ends after every answer, also one that ends with an action', async () => {
  assert.strictEqual(await speak(['It is 26 degrees ', 'and clear.']), false);
  // The sentence is spoken before the answer ends; nothing speakable comes after it.
  assert.strictEqual(await speak(['Opening Safari. ', '<do action="open_app" name="Safari"/>']), false);
  assert.strictEqual(await speak(['Done.\n']), false);
});

test('log file: private lines are left out, quotes blanked, and it rolls over', () => {
  assert.strictEqual(forFile('[search] "bus ticket": 0 results (DuckDuckGo: timed out)'), '[search] "…": 0 results (DuckDuckGo: timed out)');
  assert.strictEqual(forFile('[actions] Open Ticket.eml: failed'), null);
  assert.strictEqual(forFile('[stt] heard "hello there" in 300 ms'), '[stt] heard "…" in 300 ms');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-log-'));
  const lines = [];
  const target = { log: (...a) => lines.push(a.join(' ')), warn() {}, error() {} };
  const file = attach(dir, { maxBytes: 300, target });
  for (let i = 0; i < 10; i++) target.log(`[wake] listening ${i}`);
  target.log('[search] "secret words"');
  assert.strictEqual(lines.length, 11); // the console still gets everything
  const kept = fs.readFileSync(file, 'utf8') + fs.readFileSync(path.join(dir, 'aeva.old.log'), 'utf8');
  assert.match(kept, /info \[wake\] listening 9/);
  assert.doesNotMatch(kept, /secret/);
  assert.ok(fs.statSync(file).size <= 300);
});
