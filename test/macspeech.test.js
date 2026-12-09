'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MacSpeech, wav, APP_NAME } = require('../app/lib/macspeech');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-macspeech-'));

// A stand-in for the Mac's commands: xcrun/swiftc makes the binary, codesign and ditto copy it,
// and `open` "runs" the helper by writing what `answer(args)` returns into the out file.
function fakeMac({ tools = true, answer = () => ({ text: 'Hello Aeva' }), calls = [] } = {}) {
  return async (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    if (cmd === 'xcrun' && args[0] === '--find') return tools ? { code: 0, stdout: '/usr/bin/swiftc\n', stderr: '' } : { code: 1, stdout: '', stderr: 'no tools' };
    if (cmd === 'xcrun' && args[0] === 'swiftc') { fs.writeFileSync(args[args.indexOf('-o') + 1], 'binary'); return { code: 0, stdout: '', stderr: '' }; }
    if (cmd === 'codesign' || cmd === 'xcode-select') return { code: 0, stdout: '', stderr: '' };
    if (cmd === 'ditto') { fs.cpSync(args[args.length - 2], args[args.length - 1], { recursive: true }); return { code: 0, stdout: '', stderr: '' }; }
    if (cmd === 'open') {
      const a = args.slice(args.indexOf('--args') + 1);
      const out = answer(a);
      if (out) fs.writeFileSync(a[1], JSON.stringify(out));
      return { code: 0, stdout: '', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: `unknown ${cmd}` };
  };
}

test('mac speech: built with swiftc on the Mac, signed, and copied to the drive', async () => {
  const dir = tmp();
  const calls = [];
  const ms = new MacSpeech({ dir, platform: 'darwin', run: fakeMac({ calls }), tmpDir: tmp() });
  assert.strictEqual(ms.installed, false);
  const r = await ms.build();
  assert.strictEqual(r.ok, true, r.message);
  assert.ok(ms.installed);
  assert.ok(fs.existsSync(path.join(dir, APP_NAME, 'Contents', 'Info.plist')));
  assert.match(fs.readFileSync(path.join(dir, APP_NAME, 'Contents', 'Info.plist'), 'utf8'), /NSSpeechRecognitionUsageDescription/);
  assert.ok(calls.some((c) => /^xcrun swiftc -O -swift-version 5 -o .*AevaSpeech .*AevaSpeech\.swift -framework Speech/.test(c)), calls.join('\n'));
  assert.ok(calls.some((c) => /^codesign --force --sign -/.test(c)));
});

test('mac speech: without the Command Line Tools it asks macOS to install them, and says so', async () => {
  const calls = [];
  const ms = new MacSpeech({ dir: tmp(), platform: 'darwin', run: fakeMac({ tools: false, calls }), tmpDir: tmp() });
  const r = await ms.build();
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.needsTools, true);
  assert.match(r.message, /Command Line Tools/);
  assert.ok(calls.includes('xcode-select --install'));
  assert.strictEqual(new MacSpeech({ dir: tmp(), platform: 'win32' }).state().supported, false);
});

test('mac speech: a recording goes in as a 16 kHz WAV, and the words come back', async () => {
  let seen = null;
  const ms = new MacSpeech({ dir: tmp(), platform: 'darwin', tmpDir: tmp(), run: fakeMac({ answer: (a) => { seen = fs.readFileSync(a[0]); return { text: ' How can I improve the designs? ' }; } }) });
  await ms.build();
  const text = await ms.transcribe(new Float32Array(16000).fill(0.1), { locale: 'en-IN' });
  assert.strictEqual(text, 'How can I improve the designs?');
  assert.strictEqual(seen.toString('ascii', 0, 4), 'RIFF');
  assert.strictEqual(seen.readUInt32LE(24), 16000);
  assert.strictEqual(seen.length, 44 + 32000);
});

test('mac speech: its problems are passed on, and no answer at all says why it may be', async () => {
  const ms = new MacSpeech({ dir: tmp(), platform: 'darwin', tmpDir: tmp(), run: fakeMac({ answer: () => ({ error: "the Mac can't recognise en-IN on the device" }) }) });
  await ms.build();
  await assert.rejects(ms.transcribe(new Float32Array(1600)), /can't recognise en-IN on the device/);
  assert.match(ms.state().error, /on the device/);
  const silent = new MacSpeech({ dir: tmp(), platform: 'darwin', tmpDir: tmp(), run: fakeMac({ answer: () => null }) });
  await silent.build();
  await assert.rejects(silent.transcribe(new Float32Array(1600)), /gave no answer.*allow it/);
  await assert.rejects(new MacSpeech({ dir: tmp(), platform: 'darwin' }).transcribe(new Float32Array(10)), /isn't set up/);
});

test('mac speech: the WAV writer', () => {
  const b = wav(Float32Array.from([0, 1, -1, 2]));
  assert.deepStrictEqual([b.readInt16LE(44), b.readInt16LE(46), b.readInt16LE(48), b.readInt16LE(50)], [0, 32767, -32767, 32767]);
});
