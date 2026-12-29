'use strict';
// Measures how well "by meaning" picks a skill, with the real note-search model:
//   node tools/measure-skills.js <engine folder> <nomic-embed-text-v1.5.Q8_0.gguf> [scores.json]
// The engine folder holds llama-server; both files are the ones pinned in app/catalog.json
// (the model's SHA-256 is checked). Questions: test/fixtures/skill-questions.json.
// With a chat model's file as well, it measures what the app does when a file or page goes with the
// question (lib/decide.js skillPrompt), on test/fixtures/skill-questions-held-out.json:
//   node tools/measure-skills.js <engine folder> <nomic file> --chat <chat model file>
// And for ordinary questions, on test/fixtures/skill-questions-ordinary.json: the decision before the
// answer (lib/decide.js), without and with the second look at the skill it picked:
//   node tools/measure-skills.js <engine folder> <nomic file> --ordinary <chat model file>
// It uses the app's own Engine and Skills.match, so the numbers are what the app sees.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Engine } = require('../app/lib/engine');
const { Skills, MIN_SIMILARITY } = require('../app/lib/skills');
const { embed: model } = require('../app/catalog.json');
const Decide = require('../app/lib/decide');
const ordinary = require('../test/fixtures/skill-questions-ordinary.json');
const heldOut = require('../test/fixtures/skill-questions-held-out.json');
const questions = require('../test/fixtures/skill-questions.json');

// Questions naming a skill are left out: those are picked by name, not by meaning.
function table(set, rows) {
  const fit = rows.filter((r) => r.want).length;
  console.log(`\n${set}: ${fit} should pick a skill, ${rows.length - fit} should pick none (value in use: ${MIN_SIMILARITY})\nvalue  right  wrong skill  picked for nothing  missed`);
  for (let c = 50; c <= 70; c++) {
    const on = rows.filter((r) => r.score >= c / 100);
    const right = on.filter((r) => r.got === r.want).length;
    const none = on.filter((r) => !r.want).length;
    console.log(`${(c / 100).toFixed(2)}   ${String(right).padStart(5)}  ${String(on.length - right - none).padStart(11)}  ${String(none).padStart(18)}  ${String(fit - on.filter((r) => r.want).length).padStart(6)}`);
  }
}

// The held-out questions that go with a file or page, by the chat model and, next to it, by meaning.
async function chatTable(engineDir, chatPath, embedder, tmp) {
  const chat = new Engine(tmp, 'chat.log');
  try {
    await chat.start({ engineDir, modelPath: chatPath, contextTokens: 8192, cacheMB: 1024, timeoutMs: 180000 });
    for (const withOwn of [false, true]) {
      const dir = fs.mkdtempSync(path.join(tmp, 'held-'));
      const skills = new Skills(dir);
      if (withOwn) for (const x of heldOut.ownSkills) skills.save({ ...x, instructions: 'Steps' });
      const offer = skills.list();
      const tally = { model: [0, 0, 0], meaning: [0, 0, 0] }; // right, wrong skill, picked for nothing
      const asked = [...heldOut.final, ...(withOwn ? heldOut.own : heldOut.backup)];
      const count = (t, got, want) => { if (got) t[got === want ? 0 : want ? 1 : 2]++; };
      for (const [q, want] of asked) {
        let text = '';
        for await (const x of chat.chat({ messages: Decide.skillPrompt(q, { today: '2026-12-29', time: '10:00', canAct: true, canSearch: true, linksInAeva: true, skills: offer }), maxTokens: 40, thinking: false, temperature: 0,
          responseFormat: { type: 'json_schema', json_schema: { name: 'skill', schema: Decide.skillSchema(offer) } } })) text += x.content || '';
        const got = Decide.parseSkill(text, offer);
        const m = await skills.match(q, { embedder });
        count(tally.model, got, want);
        count(tally.meaning, m && m.skill.id, want);
        if ((got || null) !== want) console.log(`${want || 'none'} -> ${got || 'none'}\t${q}`);
      }
      const fit = asked.filter(([, w]) => w).length;
      console.log(`\n${withOwn ? 'final + own, with the example user skills' : 'final + backup'}: ${fit} should pick a skill, ${asked.length - fit} none`);
      for (const [k, t] of Object.entries(tally)) console.log(`by ${k}: right ${t[0]}, wrong skill ${t[1]}, picked for nothing ${t[2]}`);
    }
  } finally { await chat.stop(); }
}

// Ordinary questions and follow-ups: the skill of the decision, and what the second look leaves.
async function ordinaryTable(engineDir, chatPath, tmp) {
  const chat = new Engine(tmp, 'chat.log');
  const reply = async (messages, schema, maxTokens) => {
    let text = '';
    for await (const x of chat.chat({ messages, maxTokens, thinking: false, temperature: 0, responseFormat: { type: 'json_schema', json_schema: { name: 'reply', schema } } })) text += x.content || '';
    return text;
  };
  try {
    await chat.start({ engineDir, modelPath: chatPath, contextTokens: 8192, cacheMB: 1024, timeoutMs: 180000 });
    for (const withOwn of [false, true]) {
      const skills = new Skills(fs.mkdtempSync(path.join(tmp, 'ordinary-')));
      if (withOwn) for (const x of ordinary.ownSkills) skills.save({ ...x, instructions: 'Steps' });
      const offer = skills.list();
      const can = { canAct: true, canSearch: true, skills: offer };
      const own = new Map(withOwn ? ordinary.own : []);
      const asked = [...ordinary.final.filter(([q]) => !own.has(q)), ...own].map(([q, want]) => ({ q, want, recent: [] }));
      if (!withOwn) asked.push(...ordinary.followFinal.map((x) => ({ q: x.q, want: x.want, recent: [{ role: 'user', text: x.before[0] }, { role: 'assistant', text: x.before[1] }] })));
      const tally = { 'the decision alone': [0, 0, 0], 'with the second look': [0, 0, 0] }; // right, wrong skill, picked for nothing
      const count = (t, got, want) => { if (got) t[got === want ? 0 : want ? 1 : 2]++; };
      for (const { q, want, recent } of asked) {
        const d = Decide.parse(await reply(Decide.prompt(q, recent, { today: '2026-12-29', time: '10:00', linksInAeva: true, ...can }), Decide.schema(can), 180), { skills: offer.map((x) => x.id) });
        const fits = d.skill && Decide.parseCheck(await reply(Decide.checkPrompt(q, offer.find((x) => x.id === d.skill), recent), Decide.CHECK_SCHEMA, 20));
        const got = fits ? d.skill : '';
        count(tally['the decision alone'], d.skill, want);
        count(tally['with the second look'], got, want);
        if ((d.skill || null) !== want || (got || null) !== want) console.log(`want ${want || 'none'}: ${d.skill || 'none'} -> ${got || 'none'}\t${q}`);
      }
      const fit = asked.filter((x) => x.want).length;
      console.log(`\n${withOwn ? 'With the example user skills' : 'Built-in skills'}: ${fit} should pick a skill, ${asked.length - fit} none`);
      for (const [k, t] of Object.entries(tally)) console.log(`${k}: right ${t[0]}, wrong skill ${t[1]}, picked for nothing ${t[2]}`);
    }
  } finally { await chat.stop(); }
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--chat');
  const chatPath = at >= 0 ? args.splice(at, 2)[1] : null;
  const ord = args.indexOf('--ordinary');
  const ordinaryPath = ord >= 0 ? args.splice(ord, 2)[1] : null;
  const [engineDir, modelPath, out] = args;
  if (!engineDir || !modelPath) throw new Error('Usage: node tools/measure-skills.js <engine folder> <model file> [scores.json]');
  const sha = crypto.createHash('sha256').update(fs.readFileSync(modelPath)).digest('hex');
  if (sha !== model.sha256[model.file]) throw new Error(`This is not the app's model (SHA-256 ${sha}).`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-measure-'));
  const engine = new Engine(tmp, 'embed.log');
  try {
    if (ordinaryPath) { await ordinaryTable(engineDir, ordinaryPath, tmp); return; }
    await engine.start({ engineDir, modelPath, contextTokens: 2048, embedding: true, timeoutMs: 120000 });
    const embedder = { model: model.file, ready: () => true, embed: (t) => engine.embed(t), queryPrefix: model.queryPrefix, documentPrefix: model.documentPrefix };
    if (chatPath) { await chatTable(engineDir, chatPath, embedder, tmp); return; }
    const all = [];
    for (const withOwn of [false, true]) {
      const skills = new Skills(tmp);
      const want = new Map(withOwn ? questions.own : []);
      if (withOwn) for (const x of questions.ownSkills) skills.save({ ...x, instructions: 'Steps' });
      const asked = ['tune', 'check', 'fresh', ...(withOwn ? ['own'] : [])].flatMap((set) => questions[set].map(([q, w]) => ({ set, q, want: want.get(q) || w })));
      const rows = [];
      for (const r of asked) {
        if (rows.some((x) => x.q === r.q)) continue;
        const m = await skills.match(r.q, { embedder, minSimilarity: -1 }); // the best skill, whatever its score
        if (m.how === 'words') throw new Error('The embedding model failed.');
        rows.push({ withOwn, ...r, got: m.skill.id, how: m.how, score: m.score });
      }
      all.push(...rows);
      console.log(`\n== ${withOwn ? `Built-in skills and ${questions.ownSkills.length} of the user's own` : 'Built-in skills'}`);
      if (!withOwn) for (const r of rows) console.log(`${r.set}\t${r.how === 'name' ? 'name ' : r.score.toFixed(3)}\t${r.got}\t${r.want === r.got ? 'ok' : `want ${r.want || 'none'}`}\t${r.q}`);
      for (const set of withOwn ? ['all'] : ['tune', 'check', 'fresh', 'all']) table(set, rows.filter((r) => r.how === 'meaning' && (set === 'all' || r.set === set)));
    }
    if (out) fs.writeFileSync(out, JSON.stringify(all, null, 1));
  } finally {
    await engine.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
main().catch((err) => { console.error(err.message); process.exitCode = 1; });
