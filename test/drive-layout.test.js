'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const layout = require('../scripts/drive-layout');
const { buildPaths } = require('../app/lib/paths');
const { buildSyso, readIco } = require('../scripts/windows-icon-syso');

const REPO = path.join(__dirname, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-drive-'));
const put = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test('an old drive moves into "Aeva System"; the vault and its files are not touched', () => {
  const root = tmp();
  put(path.join(root, 'app', 'main.js'));
  put(path.join(root, 'models', 'gemma-4-12B-it-Q4_0.gguf'), 'model bytes');
  put(path.join(root, 'runtime', 'VERSION'), 'v1');
  put(path.join(root, 'data', 'settings.json'), '{"voiceName":"af_bella"}');
  put(path.join(root, 'AI Vault', 'vault.key'), 'secret');
  put(path.join(root, 'My own notes.txt'), 'mine');
  for (const f of layout.OLD_FILES) put(path.join(root, f));

  const r = layout.migrateLayout(root);
  assert.deepStrictEqual(r.moved, ['app', 'models', 'runtime', 'data']);
  assert.deepStrictEqual(r.removed.sort(), [...layout.OLD_FILES].sort());
  const sys = path.join(root, 'Aeva System');
  assert.strictEqual(fs.readFileSync(path.join(sys, 'models', 'gemma-4-12B-it-Q4_0.gguf'), 'utf8'), 'model bytes');
  assert.strictEqual(fs.readFileSync(path.join(sys, 'data', 'settings.json'), 'utf8'), '{"voiceName":"af_bella"}');
  assert.strictEqual(fs.readFileSync(path.join(root, 'AI Vault', 'vault.key'), 'utf8'), 'secret');
  assert.strictEqual(fs.readFileSync(path.join(root, 'My own notes.txt'), 'utf8'), 'mine');
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ['AI Vault', 'Aeva System', 'My own notes.txt']);
  // Running it again changes nothing.
  assert.deepStrictEqual(layout.migrateLayout(root), { moved: [], removed: [] });
});

test('a half-moved drive is merged, keeping the newer files', () => {
  const root = tmp();
  put(path.join(root, 'models', 'a.gguf'), 'old a');
  put(path.join(root, 'models', 'b.gguf'), 'b');
  put(path.join(root, 'Aeva System', 'models', 'a.gguf'), 'new a');
  layout.migrateLayout(root);
  const m = path.join(root, 'Aeva System', 'models');
  assert.strictEqual(fs.readFileSync(path.join(m, 'a.gguf'), 'utf8'), 'new a');
  assert.strictEqual(fs.readFileSync(path.join(m, 'b.gguf'), 'utf8'), 'b');
  assert.ok(fs.existsSync(path.join(root, 'models', 'a.gguf'))); // the duplicate is left, never deleted
});

test('launchers: a Mac app bundle with the icon, the Windows program, spares and READ ME', () => {
  const root = tmp();
  const { app } = layout.writeLaunchers(root, REPO);
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ['Aeva (Mac).app', 'Aeva (Windows).exe', 'Aeva System', 'READ ME.txt']);
  const plist = fs.readFileSync(path.join(app, 'Contents', 'Info.plist'), 'utf8');
  assert.match(plist, /<key>CFBundleExecutable<\/key><string>Aeva<\/string>/);
  assert.match(plist, /<key>CFBundleIconFile<\/key><string>Aeva<\/string>/);
  assert.strictEqual(fs.readFileSync(path.join(app, 'Contents', 'Resources', 'Aeva.icns')).subarray(0, 4).toString(), 'icns');
  const exe = fs.readFileSync(path.join(app, 'Contents', 'MacOS', 'Aeva'), 'utf8');
  assert.match(exe, /^#!\/bin\/bash/);
  assert.ok(fs.statSync(path.join(app, 'Contents', 'MacOS', 'Aeva')).mode & 0o100);
  const win = fs.readFileSync(path.join(root, 'Aeva (Windows).exe'));
  assert.strictEqual(win.subarray(0, 2).toString(), 'MZ');
  const bat = fs.readFileSync(path.join(root, 'Aeva System', 'launchers', 'start-windows.bat'), 'utf8');
  assert.match(bat, /\r\n/);
  assert.ok(!/(^|[^\r])\n/.test(bat), 'Windows batch files need CRLF line ends');
});

test('the app finds its files in the new layout and in the old one', () => {
  const root = tmp();
  put(path.join(root, '.portable-ai'), '{}');
  put(path.join(root, 'Aeva System', 'app', 'main.js'));
  put(path.join(root, 'Aeva System', 'models', 'm.gguf'));
  const p = buildPaths(path.join(root, 'Aeva System', 'app'), [], {});
  assert.strictEqual(p.root, root);
  assert.strictEqual(p.models, path.join(root, 'Aeva System', 'models'));
  assert.strictEqual(p.data, path.join(root, 'Aeva System', 'data'));
  assert.strictEqual(p.vault, path.join(root, 'AI Vault'));

  const old = tmp();
  put(path.join(old, '.portable-ai'), '{}');
  put(path.join(old, 'app', 'main.js'));
  const q = buildPaths(path.join(old, 'app'), [], {});
  assert.strictEqual(q.models, path.join(old, 'models'));
  assert.strictEqual(q.vault, path.join(old, 'AI Vault'));

  // Without the marker file, the drive is still found from the folder name.
  const bare = tmp();
  put(path.join(bare, 'Aeva System', 'app', 'main.js'));
  assert.strictEqual(buildPaths(path.join(bare, 'Aeva System', 'app'), [], {}).root, bare);
});

test('the Windows icon resource holds every icon size and a group pointing at them', () => {
  const ico = fs.readFileSync(path.join(REPO, 'app', 'assets', 'icon.ico'));
  const images = readIco(ico);
  assert.ok(images.length >= 5);
  const obj = buildSyso(ico);
  assert.strictEqual(obj.readUInt16LE(0), 0x8664);
  assert.strictEqual(obj.toString('latin1', 20, 25), '.rsrc');
  assert.strictEqual(obj.readUInt16LE(20 + 32), images.length + 1); // one relocation per resource
});

test('renaming the drive only touches whole drives', () => {
  assert.strictEqual(layout.renameVolume('/home/user/some-folder', 'Aeva AI', 'darwin'), null);
  assert.strictEqual(layout.renameVolume('/Volumes/Aeva AI', 'Aeva AI', 'darwin'), '/Volumes/Aeva AI');
  assert.strictEqual(layout.renameVolume('/media/usb', 'Aeva AI', 'linux'), null);
  assert.strictEqual(layout.renameVolume('/Volumes/X', '', 'darwin'), null);
});

test('on a Mac the launcher is rebuilt with osacompile, signed on the Mac, then copied to the drive', () => {
  const root = tmp();
  layout.writeLaunchers(root, REPO);
  const calls = [];
  const run = (cmd, args) => {
    calls.push(cmd);
    if (cmd === 'osacompile') {
      const app = args[1];
      put(path.join(app, 'Contents', 'MacOS', 'applet'), 'stub');
      put(path.join(app, 'Contents', 'Resources', 'applet.icns'), 'old icon');
      put(path.join(app, 'Contents', 'Info.plist'), '<plist/>');
      assert.match(fs.readFileSync(args[2], 'utf8'), /quoted form of launcher/);
    }
    if (cmd === 'ditto') fs.cpSync(args[2], args[3], { recursive: true });
  };
  assert.strictEqual(layout.buildMacApplet(root, REPO, run, 'darwin'), true);
  assert.deepStrictEqual(calls.filter((c) => c !== 'plutil'), ['osacompile', 'codesign', 'ditto', 'xattr']);
  const app = path.join(root, 'Aeva (Mac).app');
  assert.strictEqual(fs.readFileSync(path.join(app, 'Contents', 'MacOS', 'applet'), 'utf8'), 'stub');
  assert.strictEqual(fs.readFileSync(path.join(app, 'Contents', 'Resources', 'applet.icns')).subarray(0, 4).toString(), 'icns');
  // Not on a Mac, or if osacompile fails: the script version stays.
  assert.strictEqual(layout.buildMacApplet(root, REPO, run, 'linux'), false);
  const root2 = tmp();
  layout.writeLaunchers(root2, REPO);
  assert.strictEqual(layout.buildMacApplet(root2, REPO, () => { throw new Error('no osacompile'); }, 'darwin'), false);
  assert.ok(fs.existsSync(path.join(root2, 'Aeva (Mac).app', 'Contents', 'MacOS', 'Aeva')));
});

test('the AppleScript finds the drive from the app and runs the launcher with bash', () => {
  const src = layout.appletSource();
  assert.match(src, /set appPath to POSIX path of \(path to me\)/);
  assert.match(src, /"dirname " & quoted form of appPath/);
  assert.match(src, /set launcher to driveRoot & "\/Aeva System\/launchers\/start-mac.sh"/);
  assert.match(src, /do shell script "\/bin\/bash " & quoted form of launcher/);
});
