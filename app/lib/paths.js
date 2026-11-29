'use strict';
// Works out where everything lives. On the drive:
//   Aeva (Mac).app, Aeva (Windows).exe   the launchers
//   AI Vault/                             the encrypted vault
//   Aeva System/                          app/, models/, runtime/, data/ (hidden)
// Drives set up before the Aeva System folder existed keep app/, models/,
// runtime/ and data/ at the top; both layouts work. The launchers pass
// --engine-dir for macOS and Linux, where the engine is unpacked into a local cache first.

const fs = require('fs');
const path = require('path');

const MARKER = '.portable-ai';
const SYSTEM = 'Aeva System';

function platformKey(platform = process.platform, arch = process.arch) {
  const os = { win32: 'win', darwin: 'mac', linux: 'linux' }[platform] || platform;
  return `${os}-${arch === 'arm64' ? 'arm64' : 'x64'}`;
}

function findRoot(appDir, env = process.env) {
  if (env.PORTABLE_AI_ROOT) return path.resolve(env.PORTABLE_AI_ROOT);
  let dir = path.dirname(appDir);
  for (let i = 0; i < 3; i++) {
    if (fs.existsSync(path.join(dir, MARKER))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const parent = path.dirname(appDir);
  return path.basename(parent) === SYSTEM ? path.dirname(parent) : parent;
}

// The folder with app/, models/, runtime/ and data/.
function systemDir(root) {
  const sys = path.join(root, SYSTEM);
  return fs.existsSync(path.join(sys, 'app')) || fs.existsSync(path.join(sys, 'models')) ? sys : root;
}

function argValues(argv, name) {
  const prefix = `--${name}=`;
  return argv.filter((a) => a.startsWith(prefix)).map((a) => a.slice(prefix.length)).filter(Boolean);
}

function buildPaths(appDir, argv = process.argv, env = process.env) {
  const root = findRoot(appDir, env);
  const sys = systemDir(root);
  const key = platformKey();
  let engineDirs = argValues(argv, 'engine-dir');
  if (engineDirs.length === 0) {
    // Windows (and development) run the engine straight from the drive.
    const base = path.join(sys, 'runtime', key);
    engineDirs = ['engine', 'engine-vulkan', 'engine-cpu']
      .map((d) => path.join(base, d))
      .filter((d) => fs.existsSync(d));
  }
  return {
    root,
    system: sys,
    app: appDir,
    platformKey: key,
    models: path.join(sys, 'models'),
    data: path.join(sys, 'data'),
    chats: path.join(sys, 'data', 'chats'),
    logs: path.join(sys, 'data', 'logs'),
    vault: path.join(root, 'AI Vault'), // encrypted: memories, notes, chats and the user's private files
    electronData: path.join(sys, 'data', 'electron', key),
    engineDirs,
  };
}

function engineBinary(dir) {
  return path.join(dir, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
}

module.exports = { MARKER, SYSTEM, systemDir, platformKey, findRoot, argValues, buildPaths, engineBinary };
