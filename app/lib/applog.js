'use strict';
// Copies the app's own messages (console.log, .warn, .error) into data/logs/aeva.log on
// the drive, with the time. On a Mac the launcher keeps only error output, so without this
// nothing showed what happened (for example whether the wake word heard "Aeva").
// The drive's log isn't encrypted, so it gets less than the console: lines about actions,
// documents and calendar dates are left out (they name files and places), and anything in
// quotes is replaced with "…" (search lines are kept that way: whether a search worked and
// why not, without its words). At 2 MB the log is renamed to
// aeva.old.log and a new one starts.

const fs = require('fs');
const path = require('path');
const util = require('util');

const MAX_BYTES = 2 * 1024 * 1024;
const LEFT_OUT = /^\[(actions|workflow|calendar)\]/;

// The text written to the file for a console line, or null to leave it out.
function forFile(text) {
  if (LEFT_OUT.test(text)) return null;
  return text.replace(/"[^"\n]*"/g, '"…"');
}

function attach(dir, { maxBytes = MAX_BYTES, target = console } = {}) {
  const file = path.join(dir, 'aeva.log');
  let size = 0;
  try {
    fs.mkdirSync(dir, { recursive: true });
    size = fs.existsSync(file) ? fs.statSync(file).size : 0;
  } catch { return null; }
  const write = (level, args) => {
    const text = forFile(util.format(...args));
    if (text == null) return;
    const line = `${new Date().toISOString()} ${level} ${text}\n`;
    try {
      if (size + line.length > maxBytes) {
        fs.renameSync(file, path.join(dir, 'aeva.old.log'));
        size = 0;
      }
      fs.appendFileSync(file, line);
      size += Buffer.byteLength(line);
    } catch { /* the drive was removed or is full: keep running */ }
  };
  for (const [method, level] of [['log', 'info'], ['warn', 'warn'], ['error', 'error']]) {
    const original = target[method].bind(target);
    target[method] = (...args) => { original(...args); write(level, args); };
  }
  return file;
}

module.exports = { attach, forFile, MAX_BYTES };
