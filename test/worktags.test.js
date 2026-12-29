'use strict';
const test = require('node:test');
const assert = require('node:assert');
const W = require('../app/renderer/worktags');

test('work tags: parsed with name, language and mode; a code fence around the body is taken off', () => {
  const t = 'Done. <work_doc name="app.py" lang="python">\n```python\nprint(1)\n```\n</work_doc> <work_doc name="Notes.md" mode="append">- more</work_doc>';
  assert.deepStrictEqual(W.parse(t), [
    { name: 'app.py', lang: 'python', mode: 'replace', text: 'print(1)' },
    { name: 'Notes.md', lang: '', mode: 'append', text: '- more' },
  ]);
  assert.deepStrictEqual(W.parse('<work_doc name="../../etc/passwd">x</work_doc>')[0].name, 'etc/passwd', 'no .. parts: a folder inside the Work tab, never a path on disk');
  assert.deepStrictEqual(W.parse('<work_doc name="Scenes\\Act 1/./Scene: 2.md" project="Rain/x">x</work_doc>')[0], { name: 'Scenes/Act 1/Scene 2.md', project: 'Rainx', lang: '', mode: 'replace', text: 'x' });
  assert.deepStrictEqual(W.parse('<work_doc>no name</work_doc>'), []);
});

test('work tags: shown as a line, hidden while written, short for speech and for the model', () => {
  const t = 'A <work_doc name="a.js">x</work_doc> B';
  assert.match(W.display(t), /✎ Wrote “a\.js” in the Work tab/);
  assert.match(W.display('A <work_doc name="a.js">par', { streaming: true }), /Writing in the Work tab…/);
  assert.ok(!/par/.test(W.display('A <work_doc name="a.js">par', { streaming: true })));
  assert.strictEqual(W.strip(t), 'A  (written in the Work tab: a.js)  B');
  const h = W.forModel([{ role: 'user', parts: [{ type: 'text', text: '<work_doc name="u">kept</work_doc>' }] }, { role: 'assistant', parts: [{ type: 'text', text: t }] }]);
  assert.strictEqual(h[1].parts[0].text, 'A [Wrote "a.js" in the Work tab.] B');
  assert.match(h[0].parts[0].text, /kept/, 'only Aeva\'s own answers are shortened');
});

test('worktags: a drawing left in the answer to a plain question is taken out, the words stay', () => {
  const svg = '<svg viewBox="0 0 9 9"><text>102</text></svg>';
  assert.strictEqual(W.withoutDrawing(`It is 102.\n\n\`\`\`svg\n${svg}\n\`\`\`\n\nDone.`), 'It is 102.\n\nDone.');
  assert.strictEqual(W.withoutDrawing(`It is 102. ${svg}`), 'It is 102.');
  assert.strictEqual(W.withoutDrawing('It is 102.\n```svg\n<svg viewBox="0 0 9 9"><rect'), 'It is 102.', 'cut off');
  assert.strictEqual(W.withoutDrawing(svg), svg, 'nothing else in the answer');
  assert.strictEqual(W.withoutDrawing('```js\nlet a = 1;\n```'), '```js\nlet a = 1;\n```');
});
