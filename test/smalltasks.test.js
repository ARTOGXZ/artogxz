'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runsWithoutConfirm: small } = require('../app/lib/smalltasks');

const ctx = (more = {}) => ({ question: 'open my Focus shortcut', outside: false, siteNamed: (u) => /youtube/.test(u), knownSite: (u) => /google\.com/.test(u), ...more });

test('small tasks the user asked for run without Confirm', () => {
  assert.ok(small({ action: 'open_app', name: 'Calculator' }, ctx()));
  assert.ok(small({ action: 'open_app', name: 'Spotify' }, ctx()));
  assert.ok(small({ action: 'open_file', path: '/Users/a/Documents/x.pdf' }, ctx()));
  assert.ok(small({ action: 'shortcut', name: 'Focus' }, ctx()));
  assert.ok(small({ action: 'open_url', url: 'https://www.youtube.com' }, ctx()));
  assert.ok(small({ action: 'open_url', url: 'https://www.google.com/search?q=x' }, ctx()));
  assert.ok(small({ action: 'automation', kind: 'digest' }, ctx()));
});

test('still asked: outside content in the answer, risky apps, unnamed Shortcuts and sites, mails', () => {
  for (const a of [{ action: 'open_app', name: 'Calculator' }, { action: 'open_file', path: '/x.pdf' }, { action: 'open_url', url: 'https://www.youtube.com' }, { action: 'automation', kind: 'digest' }])
    assert.ok(!small(a, ctx({ outside: true })), `outside: ${a.action}`);
  for (const n of ['Terminal', 'iTerm', 'Script Editor', 'Automator', 'Keychain Access', 'PowerShell', 'cmd.exe', 'Registry Editor'])
    assert.ok(!small({ action: 'open_app', name: n }, ctx()), n);
  assert.ok(!small({ action: 'shortcut', name: 'Delete All Photos' }, ctx()), 'a Shortcut the user did not name');
  assert.ok(!small({ action: 'open_url', url: 'https://evil.example/?data=secret' }, ctx()), 'a site the user did not name');
  assert.ok(!small({ action: 'automation', kind: 'mail' }, ctx()), 'a scheduled mail');
  assert.ok(!small({ action: 'calendar_add' }, ctx()), 'calendar changes');
});
