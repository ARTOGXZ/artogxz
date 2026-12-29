'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Skills, DEFAULTS, clean, noteFor, allows, ACTIONS } = require('../app/lib/skills');
const DraftTags = require('../app/renderer/drafttags');
const DoTags = require('../app/renderer/dotags');

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-skills-'));

test('skills: starters, saving, limits and cleaning', () => {
  const s = new Skills(dir());
  assert.deepStrictEqual(s.list().map((x) => x.id), DEFAULTS.map((x) => x.id));
  s.save({ name: 'Weekly plan', when: 'when I ask for my plan for the week', instructions: '1. List the events.\n2. Suggest a plan.', actions: 'calendar_list, rm_rf, Open_App' });
  const w = s.list().find((x) => x.name === 'Weekly plan');
  assert.deepStrictEqual(w.actions, ['calendar_list', 'open_app']); // unknown commands are dropped
  assert.strictEqual(w.icon, '🧩');
  assert.strictEqual(w.on, true);
  assert.throws(() => clean({ name: 'x', instructions: 'y' }), /when to use it/);
  assert.throws(() => clean({ when: 'x', instructions: 'y' }), /name/);
  s.remove(w.id);
  assert.strictEqual(s.list().length, DEFAULTS.length);
  // Every command a skill may have is one the app knows.
  for (const a of ACTIONS) assert.ok(DoTags.ACTIONS.includes(a), a);
});

test('skills: picked by name, by shared words, or by meaning; off skills are never picked', async () => {
  const s = new Skills(dir());
  s.save({ id: 'weekly', name: 'Weekly plan', when: 'when I ask for my plan for the week or what my week looks like', instructions: 'Steps', actions: ['calendar_list'] });
  s.save({ id: 'off', name: 'Recipe helper', when: 'when I ask for a recipe or what to cook', instructions: 'Steps', on: false });
  assert.strictEqual((await s.match('use the weekly plan please')).how, 'name');
  const byWords = await s.match('Can you find the budget document on this computer?');
  assert.strictEqual(byWords.skill.id, 'find-open-file');
  assert.strictEqual(byWords.how, 'words');
  assert.strictEqual(await s.match('What should I cook tonight? Any recipe?'), null); // that skill is off
  assert.strictEqual(await s.match('Hello there'), null);
  assert.strictEqual(await s.match('Open Safari on this computer'), null); // one shared word is not enough

  // By meaning: a stand-in embedding model where similar texts get similar vectors.
  const concept = (t) => [/week|plan|schedule|monday/i.test(t) ? 1 : 0, /file|document|folder/i.test(t) ? 1 : 0, /explain|mean/i.test(t) ? 1 : 0, /script|screenplay|scene/i.test(t) ? 1 : 0, /design|logo|icon|draw/i.test(t) ? 1 : 0, /font|typeface|type scale/i.test(t) ? 1 : 0, 0.1];
  const embedder = { model: 'stand-in', ready: () => true, embed: async (texts) => texts.map(concept), queryPrefix: 'q: ', documentPrefix: 'd: ' };
  const m = await s.match('How does my Monday schedule look?', { embedder });
  assert.strictEqual(m.skill.id, 'weekly');
  assert.strictEqual(m.how, 'meaning');
  assert.strictEqual(await s.match('Tell me a joke', { embedder }), null);
  // The full stop at the end is left out of the question (it changes the scores).
  const seen = [];
  await s.match('How does my Monday schedule look...', { embedder: { ...embedder, embed: async (texts) => { seen.push(...texts); return texts.map(concept); } } });
  assert.strictEqual(seen.pop(), 'q: How does my Monday schedule look');
  // The embedding model failing falls back to words.
  const broken = { ...embedder, embed: async () => { throw new Error('down'); } };
  assert.strictEqual((await s.match('find the budget document on this computer', { embedder: broken })).how, 'words');
});

test('skills: the note, and which commands a skill allows', () => {
  const [explain, files] = DEFAULTS.map(clean);
  assert.match(noteFor(files, { canAct: true, chosen: true }), /only these computer commands: find_file, open_file/);
  assert.match(noteFor(explain, { canAct: true, chosen: true }), /Do not use computer commands/);
  assert.match(noteFor(files, { canAct: true }), /This skill uses these computer commands: find_file, open_file/);
  assert.doesNotMatch(noteFor(explain, { canAct: true }), /command/);
  assert.doesNotMatch(noteFor(explain, { canAct: false }), /command/);
  assert.match(noteFor(files), /picked it because the question seems to match.*otherwise ignore it/);
  assert.match(noteFor(files, { chosen: true }), /chosen by the user/);
  assert.ok(allows(null, 'lock_screen')); // no skill: the settings decide
  assert.ok(allows(files, 'open_file'));
  assert.ok(!allows(files, 'lock_screen'));
  assert.ok(!allows(explain, 'open_app'));
  assert.ok(allows(files, 'lock_screen', { chosen: false })); // picked by the app: not a limit
});

test('draft tags: parsed, shown as a line, hidden while written, left out of speech', () => {
  const text = 'Here it is.\n<new_skill name="Weekly plan" icon="📅" when="when I ask for my week" commands="calendar_list">1. List events.\n2. Plan.</new_skill>\n'
    + '<new_template name="Meeting notes" length="short">Turn my notes into decisions and to-dos.</new_template> Done.';
  const d = DraftTags.parse(text);
  assert.deepStrictEqual(d.map((x) => x.kind), ['skill', 'template']);
  assert.strictEqual(d[0].item.when, 'when I ask for my week');
  assert.strictEqual(d[0].item.actions, 'calendar_list');
  assert.strictEqual(d[1].item.length, 'short');
  const shown = DraftTags.display(text);
  assert.match(shown, /Drafted a skill: “Weekly plan”/);
  assert.match(shown, /Drafted a template: “Meeting notes”/);
  assert.doesNotMatch(shown, /List events/);
  assert.strictEqual(DraftTags.display('Sure. <new_skill name="X" when="y">1. a', { streaming: true }).trim(), 'Sure.');
  assert.strictEqual(DraftTags.display('Sure. <new_sk', { streaming: true }).trim(), 'Sure.');
  assert.doesNotMatch(DraftTags.strip(text), /List events|Turn my notes/);
  // Empty or nameless drafts are ignored; at most two per answer.
  assert.deepStrictEqual(DraftTags.parse('<new_skill when="x">steps</new_skill><new_template name="A"></new_template>'), []);
  const many = '<new_template name="A">a</new_template>'.repeat(3);
  assert.strictEqual(DraftTags.parse(many).length, 2);
});

test('skills: a built-in skill added in an update reaches an existing list once', () => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const { Skills, DEFAULTS } = require('../app/lib/skills');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-skills-'));
  const mine = { id: 'mine01', name: 'Mine', when: 'when I say mine', instructions: 'Say mine.' };
  fs.writeFileSync(path.join(dir, 'skills.json'), JSON.stringify([DEFAULTS[0], mine])); // from before the update
  const s = new Skills(dir);
  const ids = s.list().map((x) => x.id);
  assert.ok(ids.includes('script-writing') && ids.includes('design') && ids.includes('mine01') && ids.includes('find-open-file'));
  s.remove('script-writing');
  assert.ok(!new Skills(dir).list().some((x) => x.id === 'script-writing'), 'removed stays removed');
});
