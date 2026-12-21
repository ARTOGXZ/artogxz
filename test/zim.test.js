'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ZimFile, titlePaths } = require('../app/lib/zim');
const { writeZim } = require('./helpers/zimwriter');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-zim-'));
const sample = (compress) => writeZim(path.join(dir, `w-${compress}.zim`), [
  { ns: 'C', path: 'Eiffel_Tower', title: 'Eiffel Tower', content: '<html><body><p>The <b>Eiffel Tower</b> is a wrought-iron tower in Paris, 330 m tall.</p></body></html>' },
  { ns: 'C', path: 'Eiffel_tower', redirectTo: 'C/Eiffel_Tower' },
  { ns: 'C', path: 'Paris', content: '<p>Paris is the capital of France.</p>' },
  { ns: 'C', path: 'NASA', content: '<p>NASA is the US space agency.</p>' },
  { ns: 'C', path: 'Logo.png', mime: 'image/png', content: Buffer.from([1, 2, 3]) },
  { ns: 'M', path: 'Title', content: 'Wikipedia', mime: 'text/plain' },
  { ns: 'M', path: 'Date', content: '2026-09-01', mime: 'text/plain' },
  { ns: 'X', path: 'listing/titleOrdered/v1', content: Buffer.alloc(12), mime: 'application/octet-stream+zimlisting' },
], { compress });

for (const compress of ['zstd', 'none']) {
  test(`zim (${compress}): finds articles by title, follows redirects, reads metadata`, async () => {
    const z = await new ZimFile(sample(compress)).open();
    try {
      assert.strictEqual(z.articleNs, 'C');
      const a = await z.article('eiffel tower');
      assert.strictEqual(a.entry.path, 'Eiffel_Tower');
      assert.match(a.html, /330 m tall/);
      assert.strictEqual((await z.article('nasa')).entry.path, 'NASA');
      assert.strictEqual(await z.article('Berlin'), null);
      assert.strictEqual(await z.article('Logo.png'), null, 'a picture is not an article');
      assert.strictEqual(await z.metadata('Title'), 'Wikipedia');
      assert.strictEqual(await z.metadata('Date'), '2026-09-01');
      assert.strictEqual(await z.articleCount(), 3);
    } finally { await z.close(); }
  });
}

test('zim: a file that is not a .zim is refused', async () => {
  const f = path.join(dir, 'not.zim');
  fs.writeFileSync(f, Buffer.alloc(100));
  await assert.rejects(new ZimFile(f).open(), /not a \.zim file/);
});

test('zim: title spellings', () => {
  assert.deepStrictEqual(titlePaths('eiffel tower').slice(0, 2), ['Eiffel_tower', 'Eiffel_Tower']);
  assert.ok(titlePaths('battle of hastings').includes('Battle_of_Hastings'));
  assert.ok(titlePaths('NASA').includes('NASA'));
});
