'use strict';
const test = require('node:test');
const assert = require('node:assert');
const PaiSvg = require('../app/renderer/svg.js');
const W = require('../app/renderer/worktags.js');

test('svg repair: a drawing cut off at the answer limit is closed so what was drawn shows', () => {
  const cut = '```svg\n<svg viewBox="0 0 400 800" width="400" height="800">\n<g id="hero"><rect width="400" height="100" fill="#fff"/>\n<text x="20" y="55" font-family="system';
  const fixed = PaiSvg.repair(cut);
  assert.strictEqual(fixed, '<svg viewBox="0 0 400 800" width="400" height="800">\n<g id="hero"><rect width="400" height="100" fill="#fff"/></g>\n</svg>');
  assert.strictEqual(PaiSvg.repair('<svg viewBox="0 0 1 1"><rect/></svg>'), '<svg viewBox="0 0 1 1"><rect/></svg>');
  assert.strictEqual(PaiSvg.repair('no drawing'), '');
});

test('history: SVG code and cut-off work tags are short lines when the model reads the chat again', () => {
  const svg = `<svg viewBox="0 0 10 10">${'<rect width="1" height="1"/>\n'.repeat(40)}</svg>`;
  const h = [
    { role: 'user', parts: [{ type: 'text', text: `keep ${svg}` }] },
    { role: 'assistant', parts: [{ type: 'text', text: `Here it is:\n\`\`\`svg\n${svg}\n\`\`\`\nDone.` }] },
    { role: 'assistant', parts: [{ type: 'text', text: 'Updated.\n<work_doc name="Page.svg" lang="screen" mode="replace">\ndevice:' }] },
  ];
  const out = W.forModel(h).map((m) => m.parts[0].text);
  assert.ok(out[0].includes('<svg'), "the user's own words are not changed");
  assert.match(out[1], /^Here it is:\n\[An SVG drawing \(4\d lines\) was here; the current design is in the Work tab\.\]\nDone\.$/);
  assert.strictEqual(out[2], 'Updated.\n[Started "Page.svg" in the Work tab; the answer was cut off there.]');
});
