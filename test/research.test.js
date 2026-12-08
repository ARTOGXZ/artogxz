'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { Research, researchRequest, showRequest, parsePlan } = require('../app/lib/research');

test('research: what the user hands over to be looked into', () => {
  assert.strictEqual(researchRequest('Look into the best 3D printers under $500 and let me know'), 'the best 3D printers under $500');
  assert.strictEqual(researchRequest('Aeva, can you research Vision Pro sales in the background?'), 'Vision Pro sales');
  assert.strictEqual(researchRequest('find out whether the M5 Mac mini supports three displays and tell me later'), 'the M5 Mac mini supports three displays');
  assert.strictEqual(researchRequest('do some research on Gaussian splatting tools'), 'Gaussian splatting tools');
  assert.strictEqual(researchRequest('please dig into Blender 5 features while I work'), 'Blender 5 features');
  assert.strictEqual(researchRequest('when you have time, look into USB-C hubs for the Mac mini'), 'USB-C hubs for the Mac mini');
  for (const q of ['look into this', 'what are the best 3D printers', 'research', 'tell me a joke', 'let me know when the timer ends'])
    assert.strictEqual(researchRequest(q), '', q);
});

test('research: asking for the results', () => {
  for (const q of ['show me what you found', 'what did you find', 'show me the research on printers', 'is the research done yet?', "how's the research going", 'Aeva, read me the report'])
    assert.ok(showRequest(q), q);
  for (const q of ['show me the weather', 'what did you find funny', 'find my files']) assert.ok(!showRequest(q), q);
});

test('research: the plan falls back to the request itself', () => {
  assert.deepStrictEqual(parsePlan('{"queries":["a","A","b","c","d"]}', 'x'), ['a', 'b', 'c']);
  assert.deepStrictEqual(parsePlan('not json', 'the topic'), ['the topic']);
  assert.deepStrictEqual(parsePlan('{"queries":[]}', 'the topic'), ['the topic']);
});

function memStore() { let l = []; return { read: () => l, write: (x) => { l = x; } }; }

test('research: searches, writes a report with sources, one job at a time, and says when done', async () => {
  const looked = [];
  const told = [];
  let writes = 0;
  const r = new Research({
    lookup: async (q, first) => { looked.push(q); return { sources: [{ n: first, title: `About ${q}`, url: `https://example.org/${first}` }], note: `[results for ${q}]` }; },
    write: async (messages, max, opts) => { writes++; if (opts && opts.json) return '{"queries":["printers under 500","printer reviews 2026"]}'; return `Report from: ${messages[1].content.split('\n\n').length - 1} notes [1][2]`; },
    store: memStore(),
    notify: (x) => told.push(x),
  });
  const a = r.start('the best 3D printers under $500');
  const b = r.start('USB-C hubs');
  assert.strictEqual(a.position, 0);
  assert.strictEqual(b.position, 1);
  assert.match(r.note(), /Waiting to be looked into: "the best 3D printers under \$500", "USB-C hubs"|looking into/);
  const done = await a.done;
  assert.strictEqual(done.ok, true);
  assert.deepStrictEqual(done.queries, ['printers under 500', 'printer reviews 2026']);
  assert.deepStrictEqual(done.sources.map((s) => s.n), [1, 2]);
  assert.strictEqual(done.markdown, 'Report from: 2 notes [1][2]');
  await b.done;
  assert.deepStrictEqual(told.map((x) => x.topic), ['the best 3D printers under $500', 'USB-C hubs'], 'in order');
  assert.strictEqual(writes, 4);
  assert.match(r.note(), /Research ready that the user hasn't seen yet: "the best 3D printers under \$500", "USB-C hubs"/);
  assert.strictEqual(r.find('printers').topic, 'the best 3D printers under $500');
  assert.strictEqual(r.find('').topic, 'USB-C hubs');
  r.markSeen(done.id);
  assert.doesNotMatch(r.note(), /printers/);
});

test('research: a failed search is reported, not made up', async () => {
  const told = [];
  const r = new Research({
    lookup: async () => ({ sources: [], error: 'offline', note: '' }),
    write: async () => { throw new Error('should not write a report'); },
    store: memStore(),
    notify: (x) => told.push(x),
  });
  const out = await r.start('anything').done;
  assert.strictEqual(out.ok, false);
  assert.match(out.message, /the web search didn't work \(anything: offline\)/);
  assert.strictEqual(told[0].ok, false);
});
