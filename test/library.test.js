'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Encyclopedia, articleText, parseListing } = require('../app/lib/encyclopedia');
const { Library, passages, LIBRARY } = require('../app/lib/library');
const { writeZim } = require('./helpers/zimwriter');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-lib-'));

const EIFFEL = '<html><head><title>x</title></head><body><h1>Eiffel Tower</h1><p>The <b>Eiffel Tower</b> is a wrought-iron lattice tower in Paris, France.<sup class="reference">[1]</sup> It is 330 metres tall.</p>'
  + '<h2>History<span class="mw-editsection">edit</span></h2><p>It was built from 1887 to 1889 for the World\'s Fair.</p>'
  + '<div class="navbox">Paris landmarks: Louvre, Notre-Dame</div><ol class="references"><li>A source</li></ol></body></html>';

function makeZim(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return writeZim(path.join(dir, 'wikipedia_en_test_2026-09.zim'), [
    { ns: 'C', path: 'Eiffel_Tower', title: 'Eiffel Tower', content: EIFFEL },
    { ns: 'C', path: 'Tour_Eiffel', redirectTo: 'C/Eiffel_Tower' },
    { ns: 'C', path: 'Stub', content: '<p>Short.</p>' },
    { ns: 'M', path: 'Title', content: 'Wikipedia (English) test', mime: 'text/plain' },
    { ns: 'M', path: 'Date', content: '2026-09-17', mime: 'text/plain' },
  ]);
}

test('encyclopedia: article text leaves out reference marks, edit links, navigation boxes and the reference list', () => {
  const t = articleText(EIFFEL);
  assert.match(t, /Eiffel Tower is a wrought-iron lattice tower in Paris, France\. It is 330 metres tall\./);
  assert.match(t, /## History\n/);
  assert.doesNotMatch(t, /\[1\]|edit|Louvre|A source/);
});

test('encyclopedia: looks up the article the decision named, or the search words; nothing for what it lacks', async () => {
  const dir = path.join(tmp, 'enc');
  makeZim(dir);
  const e = new Encyclopedia({ dir });
  const info = await e.open();
  assert.strictEqual(info.title, 'Wikipedia (English) test');
  assert.strictEqual(info.date, '2026-09-17');
  const r = await e.lookup({ title: 'Tour Eiffel', query: 'Eiffel Tower height', first: 3 });
  assert.strictEqual(r.title, 'Eiffel Tower');
  assert.deepStrictEqual(r.sources, [{ n: 3, title: 'Eiffel Tower (Wikipedia, offline copy of 2026-09)', url: 'https://en.wikipedia.org/wiki/Eiffel_Tower' }]);
  assert.match(r.note, /offline encyclopedia \(Wikipedia, copy of 2026-09-17\)/);
  assert.match(r.note, /\[3\] Eiffel Tower\n[\s\S]*330 metres/);
  assert.ok(r.ms < 1000);
  assert.strictEqual((await e.lookup({ title: '', query: 'eiffel tower' })).title, 'Eiffel Tower');
  assert.strictEqual(await e.lookup({ title: 'Berlin', query: 'Berlin population' }), null);
  assert.strictEqual(await e.lookup({ title: 'Stub' }), null, 'too short to be worth it');
  await e.close();
  assert.strictEqual(await new Encyclopedia({ dir: path.join(tmp, 'none') }).lookup({ title: 'Paris' }), null);
});

test('encyclopedia: Kiwix\'s file list', () => {
  const html = '<a href="wikipedia_en_all_mini_2026-06.zim">x</a>             2026-06-18 13:38   12G  \n<a href="wikipedia_en_all_mini_2026-09.zim">x</a>             2026-09-17 04:44   13G  \n<a href="wikipedia_en_top_nopic_2026-12.zim">x</a>   2026-12-01 01:00   3.2G\n';
  assert.deepStrictEqual(parseListing(html).map((x) => `${x.edition} ${x.date} ${x.size}`), ['all_mini 2026-06 12G', 'all_mini 2026-09 13G', 'top_nopic 2026-12 3.2G']);
});

test('encyclopedia: download resumes, is checked against the checksum, and opens', async () => {
  const dir = path.join(tmp, 'dl');
  const src = makeZim(path.join(tmp, 'src'));
  const bytes = fs.readFileSync(src);
  const sum = require('crypto').createHash('sha256').update(bytes).digest('hex');
  const name = 'wikipedia_en_all_mini_2026-09.zim';
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `.${name}.part`), bytes.subarray(0, 100)); // an earlier, stopped download
  const asked = [];
  const fetchFn = async (url, opts = {}) => {
    asked.push(`${url.replace(/^https:\/\/[^/]+\/zim\/wikipedia\//, '')} ${(opts.headers && opts.headers.Range) || ''}`.trim());
    if (url.endsWith('.sha256')) return new Response(`${sum}  ${name}\n`);
    const from = Number(((opts.headers && opts.headers.Range) || 'bytes=0-').match(/\d+/)[0]);
    return new Response(bytes.subarray(from), { status: from ? 206 : 200, headers: { 'content-length': String(bytes.length - from) } });
  };
  const e = new Encyclopedia({ dir, fetchFn });
  const s = await e.fetchFile(name);
  assert.strictEqual(s.download.state, 'done', s.download.error);
  assert.deepStrictEqual(asked, [`${name}.sha256`, `${name} bytes=100-`]);
  assert.ok(fs.existsSync(path.join(dir, name)) && !fs.existsSync(path.join(dir, `.${name}.part`)));
  assert.strictEqual(e.info.file, name);
  // A file that doesn't match the checksum is deleted, not used.
  const bad = new Encyclopedia({ dir: path.join(tmp, 'bad'), fetchFn: async (url) => (url.endsWith('.sha256') ? new Response(`${'0'.repeat(64)}  x`) : new Response(bytes, { status: 200 })) });
  const b = await bad.fetchFile(name);
  assert.strictEqual(b.download.state, 'failed');
  assert.match(b.download.error, /did not match/);
  assert.deepStrictEqual(fs.readdirSync(path.join(tmp, 'bad')), []);
  await assert.rejects(e.fetchFile('../../etc/passwd'), /not a Wikipedia file/);
  await e.close();
});

// ---------- the user's documents ----------

function memVault() {
  const items = new Map();
  let t = 1;
  return {
    unlocked: true,
    list: (prefix) => [...items].filter(([rel]) => rel.startsWith(prefix)).map(([rel, v]) => ({ rel, size: v.buf.length, mtime: v.mtime, type: v.type })),
    readText: async (rel) => (items.has(rel) ? items.get(rel).buf.toString('utf8') : null),
    readBuffer: async (rel) => (items.has(rel) ? items.get(rel).buf : null),
    writeText: async (rel, text, type) => { items.set(rel, { buf: Buffer.from(text), mtime: t++, type }); },
    put: (rel, text, type = 'text/plain') => items.set(rel, { buf: Buffer.isBuffer(text) ? text : Buffer.from(text), mtime: t++, type }),
    del: (rel) => items.delete(rel),
    items,
  };
}
// A stand-in embedder: a vector of word counts over a small vocabulary, so meaning ~ shared topic words.
const VOCAB = ['boiler', 'pressure', 'bar', 'heating', 'radiator', 'water', 'warranty', 'years', 'guarantee', 'cake', 'flour', 'oven', 'sugar'];
const SYN = { guarantee: 'warranty', covered: 'warranty', bake: 'oven' };
const fakeEmbedder = { ready: () => true, queryPrefix: 'q: ', documentPrefix: 'd: ', minSimilarity: 0.5, calls: 0,
  embed: async (texts) => { fakeEmbedder.calls++; return texts.map((t) => { const w = (t.toLowerCase().match(/[a-z]+/g) || []).map((x) => SYN[x] || x); return VOCAB.map((v) => w.filter((x) => x === v).length); }); } };

test('library: passages keep PDF page numbers and split long text', () => {
  const p = passages(`[Page 1]\nIntro line one about things.\n\n[Page 2]\n${'Long sentence about the boiler. '.repeat(60)}`, 500);
  assert.strictEqual(p[0].page, 1);
  assert.ok(p.slice(1).every((x) => x.page === 2 && x.text.length <= 520));
  assert.ok(p.length >= 4);
});

test('library: documents are read once, found by meaning and words, and cited by name and page', async () => {
  const v = memVault();
  v.put(`${LIBRARY}/Boiler manual.pdf`, Buffer.from('%PDF'), 'application/pdf');
  v.put(`${LIBRARY}/Recipes/Cake.md`, '# Cake\n\nMix flour and sugar, bake in the oven at 180 degrees for 30 minutes.');
  v.put(`${LIBRARY}/photo.jpg`, Buffer.from([1, 2]), 'image/jpeg');
  v.put('Files/Other/elsewhere.txt', 'boiler pressure is not here');
  let extracted = 0;
  const lib = new Library({ vault: v, embedder: fakeEmbedder, pauseMs: 0,
    extract: async () => { extracted++; return '[Page 1]\nSafety first.\n\n[Page 7]\nThe boiler pressure should be between 1 and 1.5 bar when the heating is cold.\n\n[Page 9]\nThe warranty lasts 5 years.'; } });
  const s = await lib.update();
  assert.deepStrictEqual([s.files, s.indexed, s.skipped.length], [2, 2, 0]);
  const block = await lib.relevantBlock('What should my boiler pressure be?', 'standard');
  assert.match(block, /### Boiler manual\.pdf, page 7\nThe boiler pressure should be between 1 and 1\.5 bar/);
  assert.doesNotMatch(block, /Cake/);
  assert.match(await lib.relevantBlock('how long is it guaranteed? guarantee', 'standard'), /page 9\nThe warranty lasts 5 years/);
  assert.strictEqual(await lib.relevantBlock('Who won the football match?', 'standard'), '');
  // Nothing changed: not read again. A changed file is; a removed one is dropped.
  await lib.update();
  assert.strictEqual(extracted, 1);
  v.put(`${LIBRARY}/Recipes/Cake.md`, '# Cake\n\nNow with less sugar and more flour, same oven.');
  v.del(`${LIBRARY}/Boiler manual.pdf`);
  const s2 = await lib.update();
  assert.deepStrictEqual([s2.files, s2.indexed], [1, 1]);
  assert.strictEqual(await lib.relevantBlock('boiler pressure bar', 'standard'), '');
  // Kept encrypted in the vault: a new Library object (after a restart) needs no reading.
  const again = new Library({ vault: v, embedder: fakeEmbedder, pauseMs: 0, extract: async () => { throw new Error('should not read'); } });
  assert.match(await again.relevantBlock('cake flour sugar oven', 'standard'), /Recipes\/Cake\.md/);
});

test('library: a file without text is listed with the reason and not read again until it changes', async () => {
  const v = memVault();
  v.put(`${LIBRARY}/scan.pdf`, Buffer.from('%PDF'), 'application/pdf');
  let n = 0;
  const lib = new Library({ vault: v, embedder: fakeEmbedder, pauseMs: 0, extract: async () => { n++; return '[Page 1]\n\n[Page 2]\n'; } });
  const s = await lib.update();
  assert.deepStrictEqual(s.skipped, [{ name: 'scan.pdf', why: 'no text in it (a scanned PDF needs text recognition, which Aeva does not have)' }]);
  await lib.update();
  assert.strictEqual(n, 1);
  v.unlocked = false;
  assert.strictEqual(await lib.relevantBlock('anything at all', 'standard'), '');
  assert.strictEqual(lib.status().locked, true);
});

test('decision: names the Wikipedia article only when there is an offline encyclopedia', () => {
  const Decide = require('../app/lib/decide');
  assert.strictEqual(Decide.schema({ canSearch: true }).properties.wiki, undefined);
  assert.ok(Decide.schema({ canSearch: true, encyclopedia: true }).properties.wiki);
  const p = (enc) => Decide.prompt('How tall is it?', [], { canSearch: true, encyclopedia: enc })[0].content;
  assert.doesNotMatch(p(false), /wiki/);
  assert.match(p(true), /wiki: with next="search"/);
  assert.deepStrictEqual(Decide.parse('{"next":"search","query":"Eiffel Tower height","wiki":"Eiffel Tower"}'), { next: 'search', query: 'Eiffel Tower height', action: null, skill: '', wiki: 'Eiffel Tower' });
  assert.deepStrictEqual(Decide.parse('{"next":"search","query":"","wiki":"Mughal Empire"}'), { next: 'search', query: 'Mughal Empire', action: null, skill: '', wiki: 'Mughal Empire' });
  assert.strictEqual(Decide.parse('{"next":"search","query":"x y","wiki":"A <b>[[x]]</b>"}').wiki, 'A b x /b');
});

test('encyclopedia: the subject of the search words, only when they ask nothing about the present', () => {
  const { titleFromQuery } = require('../app/lib/encyclopedia');
  const cases = {
    'Mount Everest height': 'Mount Everest', 'Taj Mahal construction dates': 'Taj Mahal', 'Albert Einstein biography': 'Albert Einstein',
    'Mughal Empire founded': 'Mughal Empire', 'K2 height': 'K2', 'photosynthesis how it works': 'photosynthesis',
    'Nvidia CEO': '', 'Nvidia CEO December 2026': '', 'cricket World Cup winner 2023': '', 'gold price today': '', 'latest iPhone': '',
    'India population': '', 'height': '',
  };
  for (const [q, want] of Object.entries(cases)) assert.strictEqual(titleFromQuery(q), want, q);
  assert.strictEqual(titleFromQuery('Eiffel Tower height', 'how tall is it now?'), '', 'the question says now');
});

test('guides: Markdown pages are read once, found by meaning, and cited with their page', async () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { GuideLibrary, guidePages } = require('../app/lib/library');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-guides-'));
  fs.writeFileSync(path.join(dir, 'Blender - Modeling.md'), '# Blender - Modeling\n\n## Bevel Modifier\n\n_Source: https://docs.blender.org/manual/en/latest/modeling/modifiers/generate/bevel.html_\n\nThe Bevel modifier bevels the edges of the mesh it is applied to, with some control of how and where the bevel is applied to the mesh.\n\n## Array Modifier\n\n_Source: https://docs.blender.org/manual/en/latest/modeling/modifiers/generate/array.html_\n\nThe Array modifier creates an array of copies of the base object, with each copy being offset from the previous one.\n');
  assert.strictEqual(guidePages(fs.readFileSync(path.join(dir, 'Blender - Modeling.md'), 'utf8')).length, 2);
  const V = ['bevel', 'edges', 'mesh', 'array', 'copies', 'offset', 'penguin', 'breakfast'];
  const embedder = { ready: () => true, queryPrefix: 'q: ', documentPrefix: 'd: ', minSimilarity: 0.5,
    embed: async (texts) => texts.map((t) => { const w = t.toLowerCase().match(/[a-z]+/g) || []; return V.map((v) => w.filter((x) => x === v).length); }) };
  let calls = 0;
  const g = new GuideLibrary({ dir, embedder: { ...embedder, embed: (xs) => { calls += xs.length; return embedder.embed(xs); } }, pauseMs: () => 0 });
  await g.update();
  assert.deepStrictEqual({ files: g.status().files, indexed: g.status().indexed }, { files: 1, indexed: 1 });
  const before = calls;
  await new GuideLibrary({ dir, embedder, pauseMs: () => 0 }).update(); // a fresh start reads the saved index
  assert.strictEqual(calls, before, 'nothing is read again');
  const block = await new GuideLibrary({ dir, embedder, pauseMs: () => 0 }).relevantBlock('how does the bevel modifier bevel edges of the mesh', 'standard');
  assert.match(block, /public guides/);
  assert.match(block, /### Blender - Modeling › Bevel Modifier \(https:\/\/docs\.blender\.org\/manual\/en\/latest\/modeling\/modifiers\/generate\/bevel\.html\)/);
  assert.strictEqual(await g.relevantBlock('penguin jokes about breakfast', 'standard'), '');
  fs.rmSync(path.join(dir, 'Blender - Modeling.md'));
  await g.update();
  assert.strictEqual(g.status().passages, 0, 'a removed guide is forgotten');
});

test('decision: matching guide pages are named with the message, not in the cached instructions', () => {
  const Decide = require('../app/lib/decide');
  const a = Decide.prompt('How do I bevel?', [], { canSearch: true });
  const b = Decide.prompt('How do I bevel?', [], { canSearch: true, guides: ['Blender 5.3 Manual - Modeling › Bevel Modifier'] });
  assert.strictEqual(a[0].content, b[0].content);
  assert.match(b[1].content, /Official guides saved on this computer.*"Blender 5\.3 Manual - Modeling › Bevel Modifier"/);
  assert.doesNotMatch(a[1].content, /Official guides/);
});
