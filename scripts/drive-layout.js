'use strict';
// How an Aeva drive is laid out, and moving older drives to that layout.
//
//   Aeva (Mac).app        Mac launcher (an app bundle with the Aeva icon)
//   Aeva (Windows).exe    Windows launcher (with the Aeva icon)
//   AI Vault/             the encrypted vault (unchanged)
//   READ ME.txt
//   Aeva System/          hidden: app/, models/, runtime/, data/, launchers/
//   .portable-ai          marker the app uses to find the drive

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SYSTEM = 'Aeva System';
const MAC_APP = 'Aeva (Mac).app';
const WIN_EXE = 'Aeva (Windows).exe';
const MOVED = ['app', 'models', 'runtime', 'data'];
// Files older versions put at the top of the drive, replaced by the launchers above.
const OLD_FILES = ['START-WINDOWS.bat', 'START-MAC.command', 'START-LINUX.sh', 'README.txt'];

// Moves src into dest. Where dest already has a file of the same name, the one
// in dest is kept (it is the newer layout's) and src's copy is left in place.
function mergeInto(src, dest) {
  if (!fs.existsSync(dest)) {
    fs.renameSync(src, dest); // same drive: instant, even for the large model files
    return;
  }
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dest, name);
    if (fs.statSync(s).isDirectory() && fs.existsSync(d) && fs.statSync(d).isDirectory()) mergeInto(s, d);
    else if (!fs.existsSync(d)) fs.renameSync(s, d);
  }
  try { fs.rmdirSync(src); } catch { /* not empty: something was kept */ }
}

// Moves app/, models/, runtime/ and data/ from the top of the drive into Aeva System/,
// and removes the old launchers. Returns what was moved.
function migrateLayout(root) {
  const sys = path.join(root, SYSTEM);
  const moved = [];
  for (const name of MOVED) {
    const old = path.join(root, name);
    if (fs.existsSync(old) && fs.statSync(old).isDirectory()) {
      fs.mkdirSync(sys, { recursive: true });
      mergeInto(old, path.join(sys, name));
      moved.push(name);
    }
  }
  const removed = OLD_FILES.filter((f) => {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) return false;
    fs.rmSync(p, { force: true });
    return true;
  });
  return { moved, removed };
}

function infoPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Aeva</string>
  <key>CFBundleDisplayName</key><string>Aeva</string>
  <key>CFBundleIdentifier</key><string>app.aeva.launcher</string>
  <key>CFBundleExecutable</key><string>Aeva</string>
  <key>CFBundleIconFile</key><string>Aeva</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
`;
}

// The two launchers at the top of the drive, and the spare launchers and README.
function writeLaunchers(root, repoRoot) {
  const launchers = path.join(repoRoot, 'launchers');
  const sys = path.join(root, SYSTEM);
  const dest = path.join(sys, 'launchers');
  fs.mkdirSync(dest, { recursive: true });
  const crlf = (t) => t.replace(/\r?\n/g, '\r\n');
  fs.writeFileSync(path.join(dest, 'start-windows.bat'), crlf(fs.readFileSync(path.join(launchers, 'start-windows.bat'), 'utf8')));
  for (const f of ['start-mac.sh', 'start-linux.sh']) {
    fs.copyFileSync(path.join(launchers, f), path.join(dest, f));
    try { fs.chmodSync(path.join(dest, f), 0o755); } catch { /* exFAT has no permissions */ }
  }

  const app = path.join(root, MAC_APP);
  fs.rmSync(app, { recursive: true, force: true });
  fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
  fs.mkdirSync(path.join(app, 'Contents', 'Resources'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), infoPlist());
  fs.writeFileSync(path.join(app, 'Contents', 'PkgInfo'), 'APPL????');
  const exe = path.join(app, 'Contents', 'MacOS', 'Aeva');
  fs.copyFileSync(path.join(launchers, 'mac-app.sh'), exe);
  try { fs.chmodSync(exe, 0o755); } catch { /* exFAT has no permissions */ }
  fs.copyFileSync(path.join(repoRoot, 'app', 'assets', 'icon.icns'), path.join(app, 'Contents', 'Resources', 'Aeva.icns'));

  fs.copyFileSync(path.join(launchers, 'Aeva.exe'), path.join(root, WIN_EXE));
  fs.copyFileSync(path.join(launchers, 'READ ME.txt'), path.join(root, 'READ ME.txt'));
  return { app, exe: path.join(root, WIN_EXE) };
}

const quiet = { stdio: 'ignore', timeout: 20000 };

// The AppleScript inside the Mac launcher. It finds the drive from where the app
// is, and runs the launcher script with /bin/bash, so it works even when the drive
// keeps no "executable" mark on files (exFAT may not).
function appletSource() {
  return `-- Aeva (Mac): starts Aeva from this drive.
set appPath to POSIX path of (path to me)
set driveRoot to do shell script "dirname " & quoted form of appPath
set launcher to driveRoot & "/${SYSTEM}/launchers/start-mac.sh"
try
	do shell script "test -f " & quoted form of launcher
on error
	display alert "Aeva" message "The ${SYSTEM} folder is missing from this drive. Run SETUP-DRIVE-MAC.command from the Aeva download again to repair it." as warning
	return
end try
try
	do shell script "/bin/bash " & quoted form of launcher & " </dev/null"
end try
`;
}

// On a Mac, rebuilds "Aeva (Mac).app" with macOS's own AppleScript app maker
// (osacompile): a normal app made and signed on this Mac, so macOS runs it from the
// drive. It is built on the Mac's own disk first (code signing fails on exFAT),
// then copied over. Returns false, keeping the script-based app, if anything fails.
function buildMacApplet(root, repoRoot, run = execFileSync, platform = process.platform) {
  if (platform !== 'darwin') return false;
  const os = require('os');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-app-'));
  try {
    const src = path.join(work, 'launcher.applescript');
    const app = path.join(work, MAC_APP);
    fs.writeFileSync(src, appletSource());
    run('osacompile', ['-o', app, src], quiet);
    const res = path.join(app, 'Contents', 'Resources');
    fs.copyFileSync(path.join(repoRoot, 'app', 'assets', 'icon.icns'), path.join(res, 'applet.icns'));
    const plist = path.join(app, 'Contents', 'Info.plist');
    for (const [key, value] of [['CFBundleName', 'Aeva'], ['CFBundleDisplayName', 'Aeva'], ['CFBundleIdentifier', 'app.aeva.launcher']]) {
      try { run('plutil', ['-replace', key, '-string', value, plist], quiet); } catch { /* cosmetic */ }
    }
    try { run('codesign', ['--force', '--deep', '--sign', '-', app], quiet); } catch { /* still runs: made on this Mac */ }
    const dest = path.join(root, MAC_APP);
    fs.rmSync(dest, { recursive: true, force: true });
    run('ditto', ['--norsrc', '--noextattr', app, dest], quiet);
    try { run('xattr', ['-cr', dest], quiet); } catch { /* nothing to clear */ }
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// Hides the Aeva System folder (and the marker) so it isn't deleted by accident.
// FAT and exFAT keep one "hidden" flag that both Mac and Windows respect.
function hideSystem(root, platform = process.platform) {
  const targets = [path.join(root, SYSTEM), path.join(root, '.portable-ai')].filter((p) => fs.existsSync(p));
  try {
    if (platform === 'darwin') execFileSync('chflags', ['hidden', ...targets], quiet);
    else if (platform === 'win32') for (const t of targets) execFileSync('attrib', ['+h', t], quiet);
    else return false;
    return true;
  } catch {
    return false;
  }
}

// Renames the drive (its volume label). Only for a whole drive, not a folder on one.
// Returns the drive's path afterwards (it changes on a Mac) or null if not renamed.
function renameVolume(root, label, platform = process.platform) {
  const clean = String(label || '').trim();
  if (!clean) return null;
  try {
    if (platform === 'darwin') {
      if (path.dirname(path.resolve(root)) !== '/Volumes') return null;
      if (path.basename(root) === clean) return root;
      execFileSync('diskutil', ['rename', root, clean], quiet);
      return path.join('/Volumes', clean);
    }
    if (platform === 'win32') {
      const letter = path.parse(path.resolve(root)).root;
      if (path.resolve(root) !== letter) return null;
      // Renaming through Explorer's shell works for USB drives without admin rights.
      const ps = `$d=(New-Object -ComObject Shell.Application).NameSpace('${letter}'); $d.Self.Name='${clean.replace(/'/g, "''")}'; (Get-Volume -DriveLetter '${letter[0]}').FileSystemLabel`;
      const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 20000 }).trim();
      return out === clean ? root : null;
    }
  } catch {
    return null;
  }
  return null;
}

module.exports = { SYSTEM, MAC_APP, WIN_EXE, OLD_FILES, migrateLayout, mergeInto, writeLaunchers, buildMacApplet, appletSource, hideSystem, renameVolume, infoPlist };
