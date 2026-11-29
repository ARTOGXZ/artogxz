'use strict';
// Every script the app loads must at least parse: main.js and the window scripts aren't
// loaded by the other tests, and a syntax error there stops the app before any window opens.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const APP = path.join(__dirname, '..', 'app');
const files = [path.join(APP, 'main.js'), path.join(APP, 'preload.js'),
  ...['lib', 'renderer'].flatMap((d) => fs.readdirSync(path.join(APP, d)).filter((f) => f.endsWith('.js')).map((f) => path.join(APP, d, f)))];

test('every app script parses', () => {
  for (const f of files) {
    try {
      execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
    } catch (err) {
      assert.fail(`${path.relative(APP, f)}: ${String(err.stderr).split('\n').slice(0, 5).join('\n')}`);
    }
  }
});
