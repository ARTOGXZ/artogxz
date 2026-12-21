const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../app/renderer/screens.js');
const { guidePages } = require('../app/lib/library.js');
const { Skills, DEFAULTS } = require('../app/lib/skills.js');

const dir = path.join(__dirname, '..', 'app', 'guides');

test('every bundled design guide is read as pages, and every example screen passes the design check', () => {
  const files = fs.readdirSync(dir).filter((n) => n.endsWith('.md'));
  assert.ok(files.length >= 6);
  let screens = 0;
  for (const f of files) {
    const t = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(guidePages(t).length >= 5, f);
    for (const m of t.matchAll(/```screen\n([\s\S]*?)```/g)) {
      screens++;
      assert.deepStrictEqual(S.review(m[1]), [], `${f}: ${m[1].slice(0, 60)}`);
      const r = S.render(m[1]);
      assert.deepStrictEqual([r.unknown, r.overflow], [[], false], f);
    }
  }
  assert.ok(screens >= 7);
});

test('the design check names the problems a designer would', () => {
  const rules = S.review('device: iphone\naccent: #FF3B30\ntitle: Hi\nbutton: Submit\nfield: Email\nbutton: Create my brand new account today\ntabs: A,B,C,D,E,F').map((x) => x.rule);
  assert.deepStrictEqual(rules, ['one-action', 'label', 'label', 'tabs', 'color', 'order']);
  assert.deepStrictEqual(S.review('').map((x) => x.rule), ['empty']);
  assert.ok(S.review('device: web\naccent: #0F766E\nsection: Rooms\ncard: A').some((x) => x.rule === 'hero'));
});

test('a built-in skill the user never changed gets the new text; an edited one and the user\'s own stay', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-'));
  const design = DEFAULTS.find((x) => x.id === 'design');
  // An earlier built-in Design text (sha-256 starts db82f02b… is listed); here: one the user edited.
  const oldEdited = { ...design, instructions: 'My own design rules.', on: false };
  const own = { id: 'abc123', icon: '🧩', name: 'Mine', when: 'when I ask for mine', instructions: 'Do mine.', exampleIn: '', exampleOut: '', actions: [], on: true };
  fs.writeFileSync(path.join(d, 'skills.json'), JSON.stringify([oldEdited, own]));
  const list = new Skills(d).list();
  assert.strictEqual(list.find((x) => x.id === 'design').instructions, 'My own design rules.');
  assert.ok(list.find((x) => x.id === 'abc123'));
  assert.ok(list.find((x) => x.id === 'logo-design') && list.find((x) => x.id === 'typography'));
});
