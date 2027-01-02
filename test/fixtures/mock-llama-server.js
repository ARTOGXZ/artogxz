#!/usr/bin/env node
'use strict';
// A stand-in for llama-server used by the tests. It mimics the parts the app uses:
// --list-devices output, /health (503 while "loading"), /v1/models and streaming
// /v1/chat/completions. Behaviour is controlled with MOCK_* environment variables.

const http = require('http');

const args = process.argv.slice(2);
let erased = 0;
const roomTest = { sizes: [] };
// MOCK_TOKENIZER=<llama-tokenize>|<model.gguf>: every answer request is counted with the real
// tokenizer, in Gemma's chat layout, and one over the -c context is refused as llama-server does.
const realTokens = (messages) => {
  if (!process.env.MOCK_TOKENIZER) return 0;
  const [bin, model] = process.env.MOCK_TOKENIZER.split('|');
  const text = messages.map((m) => `<start_of_turn>${m.role === 'assistant' ? 'model' : 'user'}\n${typeof m.content === 'string' ? m.content
    : m.content.map((p) => (p.type === 'text' ? p.text : '<image>'.repeat(p.type === 'image_url' ? 256 : 0))).join('\n')}<end_of_turn>\n`).join('');
  const f = require('path').join(require('os').tmpdir(), `mock-tok-${process.pid}.txt`);
  require('fs').writeFileSync(f, text);
  const out = require('child_process').execFileSync(bin, ['-m', model, '-f', f, '--show-count', '--log-disable', '--ids'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  return Number((out.match(/Total number of tokens: (\d+)/) || [])[1]) || 0;
};
const guideCalls = [];
if (args.includes('--list-devices')) {
  console.log('Available devices:');
  const devices = process.env.MOCK_DEVICES || '';
  if (!devices) console.log('  (none)');
  for (const d of devices.split(';').filter(Boolean)) console.log(`  ${d}`);
  process.exit(0);
}
// An engine that doesn't accept a quantized V cache (lib/engine.js COMPACT).
if (process.env.MOCK_REFUSE_COMPACT && args.includes('--cache-type-v')) {
  console.error("error while handling argument \"--cache-type-v\": unsupported cache type");
  process.exit(1);
}
// An engine without the word lookup (lib/engine.js LOOKUP).
if (process.env.MOCK_REFUSE_LOOKUP && args.join(' ').includes('ngram-mod')) {
  console.error("error while handling argument \"--spec-type\": unknown speculative decoding type: ngram-mod");
  process.exit(1);
}
if (process.env.MOCK_FAIL) {
  console.error(process.env.MOCK_FAIL);
  process.exit(1);
}

const arg = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const port = Number(arg('--port'));
const hasMmproj = Boolean(arg('--mmproj'));
const loadMs = Number(process.env.MOCK_LOAD_MS || 800);
const started = Date.now();
console.error(`mock llama-server: model=${arg('-m')} ctx=${arg('-c')} mmproj=${arg('--mmproj')}`);
const ctxSize = Number(arg('-c')) || 8192;
// Like the real engine: which devices hold the model, and how many layers went there.
if (arg('--device') && process.env.MOCK_DEVICE_FAIL) {
  console.error(`error: invalid device: ${arg('--device')}`);
  process.exit(1);
}
if (!args.includes('--list-devices')) {
  const all = (process.env.MOCK_DEVICES || '').split(';').filter(Boolean).map((d) => d.match(/^(\S+): (.+?) \((\d+) MiB, (\d+) MiB free\)/)).filter(Boolean);
  const want = arg('--device') ? arg('--device').split(',') : null;
  const used = all.filter((m) => !want || want.includes(m[1]));
  for (const m of used) console.error(`llama_model_load_from_file_impl: using device ${m[1]} (${m[2]}) (0000:01:00.0) - ${m[4]} MiB free`);
  if (!/kokoro|embed/i.test(arg('-m') || '')) console.error(`load_tensors: offloaded ${used.length ? 49 : 0}/49 layers to GPU`);
}

const isVoice = /kokoro/i.test(arg('-m') || '');
const VOICES = ['af_heart', 'af_bella', 'am_adam', 'bf_emma'];

// A short tone as 16-bit mono WAV: what /tts returns.
function toneWav(seconds = 0.2, rate = 24000) {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 8000), 44 + i * 2);
  return b;
}

// Like llama-server with an API key (LLAMA_API_KEY): everything but /health needs it.
const apiKey = process.env.LLAMA_API_KEY || '';
http.createServer((req, res) => {
  const loaded = Date.now() - started > loadMs;
  if (apiKey && req.url !== '/health' && !req.url.startsWith('/mock/') && req.headers.authorization !== `Bearer ${apiKey}`) {
    console.error(`refused ${req.method} ${req.url}: no API key`);
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Invalid API Key', type: 'authentication_error', code: 401 } }));
    return;
  }
  if (isVoice && req.url === '/props') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ voices: VOICES, modalities: {} }));
    return;
  }
  if (isVoice && req.url === '/tts' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const r = JSON.parse(body);
      console.error(`tts voice=${r.voice} speed=${r.speed} text=${JSON.stringify(r.input)}`);
      if (r.voice && !VOICES.includes(r.voice)) { res.writeHead(400); res.end(JSON.stringify({ error: { message: 'unknown voice' } })); return; }
      res.writeHead(200, { 'Content-Type': 'audio/wav' });
      // MOCK_TTS_REAL: as long as speaking the words would take (0.3 s a word, at most 5 s).
      res.end(process.env.MOCK_TTS_REAL ? toneWav(Math.min(5, Math.max(0.3, String(r.input || '').split(/\s+/).length * 0.3))) : toneWav());
    });
    return;
  }
  // Erasing the working memory (Engine.eraseSlot): only allowed with --slot-save-path, as in llama-server.
  if (/^\/slots\/0\?action=erase$/.test(req.url) && req.method === 'POST') {
    if (!args.includes('--slot-save-path')) { res.writeHead(501); res.end('{"error":"start with --slot-save-path"}'); return; }
    erased++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id_slot: 0, n_erased: 1 }));
    return;
  }
  // For tests: how often it was erased, and the guide's requests.
  if (req.url === '/mock/guide' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ erased, calls: guideCalls }));
    return;
  }
  // Slots: speculative is true when started with a helper model (--spec-draft-model).
  if (req.url === '/slots' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify([{ id: 0, n_ctx: 4096, speculative: args.includes('--spec-draft-model') && !process.env.MOCK_NO_SPEC, is_processing: false }]));
    return;
  }
  // Embedding server (--embedding): words map to a few fixed concepts, so "company" and
  // "brand" match. Enough to test the plumbing, not a real model.
  if (args.includes('--embedding') && req.url === '/v1/embeddings' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const CONCEPTS = { brand: 0, company: 0, logo: 0, colours: 1, colour: 1, colors: 1, hex: 1, lemon: 2, citrus: 2, pasta: 3, spaghetti: 3 };
      const vec = (t) => {
        const v = new Array(4).fill(0);
        for (const w of String(t).toLowerCase().match(/[a-z]+/g) || []) if (w in CONCEPTS) v[CONCEPTS[w]] += 1;
        return v;
      };
      const input = JSON.parse(body).input;
      console.error(`embed ${input.length} text(s)`);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: (Array.isArray(input) ? input : [input]).map((t, index) => ({ index, embedding: vec(t) })) }));
    });
    return;
  }
  if (req.url === '/health') {
    res.writeHead(loaded ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: loaded ? 'ok' : 'loading model' }));
    return;
  }
  if (req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'local', architecture: { input_modalities: hasMmproj ? (/Qwen3\.5/i.test(arg('-m') || '') ? ['text', 'image'] : ['text', 'image', 'audio']) : ['text'], output_modalities: ['text'] } }] }));
    return;
  }
  if (req.url === '/v1/chat/completions' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const r = JSON.parse(body);
      const last = r.messages[r.messages.length - 1];
      const parts = Array.isArray(last.content) ? last.content : [{ type: 'text', text: last.content }];
      const kinds = parts.map((p) => p.type).join(',');
      // "room test": the first such request is refused as too big, as llama-server does ("room test
      // twice": the first two); the answer says how big each one sent was.
      { const all = JSON.stringify(r.messages).length;
        const said0 = parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ');
        const tooBig = (n) => { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { code: 400, message: `request (${n} tokens) exceeds the available context size (${ctxSize} tokens), try increasing it`, type: 'exceed_context_size_error' } })); };
        const answering = !/You decide /.test(String(r.messages[0].content)) && r.messages.length > 1;
        if (/room test/i.test(said0) && answering) {
          roomTest.sizes.push(all); if (process.env.MOCK_DUMP) require("fs").writeFileSync(`${process.env.MOCK_DUMP}-${roomTest.sizes.length}.json`, JSON.stringify(r.messages, null, 1));
          if (roomTest.sizes.length <= (/room test twice/i.test(said0) ? 2 : 1)) { tooBig(8925); return; }
        }
        const real = answering ? realTokens(r.messages) : 0;
        if (real) { roomTest.real = real; console.log(`[mock] request: ${real} real tokens`); }
        if (real > ctxSize) { tooBig(real); return; }
      }
      const said = parts.filter((p) => p.type === 'text').map((p) => p.text).join(' ');
      // The [Situation] note (lib/situation.js) follows the live info; a clipboard in it is fenced
      // with """ and may hold blank lines. MOCK_SITUATION: the answer says what the note had.
      const sitAt = said.indexOf('[Situation, added by the app]');
      let situationText = '';
      let saidNoSit = said;
      if (sitAt >= 0) {
        let end = sitAt;
        let fenced = false;
        for (;;) {
          const nl = said.indexOf('\n', end);
          if (nl < 0) { end = said.length; break; }
          const line = said.slice(end, nl);
          if (line.trim() === '"""') fenced = !fenced;
          if (!fenced && said[nl + 1] === '\n') { end = nl + 2; break; }
          end = nl + 1;
        }
        situationText = said.slice(sitAt, end).trim();
        saidNoSit = said.slice(0, sitAt) + said.slice(end);
      }
      const question = saidNoSit.replace(/^\[Live info[\s\S]*?\n\n/, '').replace(/\[Live info added by the app\][^]*?(?=Screenshot|$)/, '');
      const live = (/\[Live info added by the app\]/.test(said) ? ' live info: yes;' : '') + (/The user's preferences for how you answer/.test(r.messages[0].content) ? ' prefs: yes;' : '');
      const tplName = (said.match(/\[Template "([^"]+)"/) || [])[1];
      const notes = (tplName ? ` template: ${tplName};${/Example of what is wanted/.test(said) ? ' example: yes;' : ''}` : '')
        + (/\[Saved notes[^\]]*relevant\]/.test(said) ? ` notes: ${(said.match(/### ([^\n]+)/g) || []).join(', ')};` : '');
      const skillName = (said.match(/\[Skill "([^"]+)"/) || [])[1];
      const wantsDraft = /\[If the user asks you to make, create, save or change a template or a skill/.test(said);
      const q2 = question.replace(/\[Template "[^"]+"[\s\S]*?\n\n/, '')
        .replace(/\[Skill "[^"]+"[\s\S]*?\n\n/, '').replace(/\[If the user asks you to make[\s\S]*?vault note\.\]\n*/, '')
        .replace(/\[The Work tab(?: is open|, next to the chat)[\s\S]*?Don't repeat the document in the chat\.\]\n*/, '')
        .replace(/\[How to write an app screen, website or landing page[\s\S]*?our Terms\]\n*/, '').replace(/\[The user's linked git project[\s\S]*?or run the project\.\]\n*/, '');
      // The Work tab (main.js workNote): which document was open, and its text.
      const workOpen = said.match(/\[The Work tab is open[\s\S]*?Open document: "([^"]*)"[^\n]*\n```[\w+#.-]*\n([\s\S]*?)\n```/);
      const q3 = q2.replace(/^[\s\S]*\[What happened to the computer actions[\s\S]*?never say it worked\.\]\s*/, '');
      const asked = /\[Saved notes[^\]]*relevant\]/.test(q3) ? q3.trim().split('\n\n').pop() : q3.trim();
      let text = `You said: **${asked}** (parts: ${kinds};${live}${notes}${skillName ? ` skill: ${skillName};` : ''} messages: ${r.messages.length}; max_tokens: ${r.max_tokens})`;
      // The user's documents (lib/library.js) and the offline encyclopedia: what came with the question.
      if (/\[From documents in the user's Library/.test(said)) text += ` [[library: ${(said.split("[From documents in the user's Library")[1].match(/### ([^\n]+)/g) || []).join(', ')}]]`;
      if (/\[From the offline encyclopedia/.test(said)) text = `From the encyclopedia: ${(said.match(/It is \d+ metres tall\./) || ['(nothing)'])[0]} [1]`;
      if (process.env.MOCK_SITUATION) text += ` [[${situationText.replace(/\n/g, ' | ')}]] [[aware rule: ${/\[Situation\] note/.test(r.messages[0].content) ? 'yes' : 'no'}]]`;
      if (workOpen) text += ` [[work: ${workOpen[1]} = ${workOpen[2].replace(/\n/g, ' / ').replace(/</g, '‹')}]]`; // ‹: not a real tag or drawing
      // Projects in the Work tab (main.js workNote): the current one, and Aeva writing into a named one.
      const curProj = (said.match(/Current project in the Work tab: (?:"([^"]+)"|General)/) || []);
      if (curProj[0]) text += ` [[project: ${curProj[1] || 'General'}]]`;
      if (/write scene one for my film project Rain/i.test(asked)) text = '<work_doc name="Scenes/Scene 1.md" project="Rain" lang="markdown" mode="replace">\nരംഗം 1. പുറം. ബസ് സ്റ്റോപ്പ്. രാത്രി.\n</work_doc>\nI wrote scene one in the Rain project.';
      if (/design the login screen for Test Bakery/i.test(asked)) text = `${/\[How to write an app screen/.test(said) ? '[[screen format: yes]] ' : ''}<work_doc name="Test Bakery login" lang="screen" mode="replace">\ndevice: iphone\naccent: #B45309\ntitle: Test Bakery\nfield: Phone number\nbutton: Sign In\n</work_doc>\nI drew the login screen.`;
      if (/continue the kitchen project with a shopping list/i.test(asked)) text = '<work_doc name="Kitchen/Shopping.md" lang="markdown" mode="replace">\n- flour\n</work_doc>\nAdded.';
      if (/continue the Rain project: scene 2/i.test(asked)) text = '<work_doc name="Rain - Scene 2.md" lang="markdown" mode="replace">\nMorning.\n</work_doc>\nWrote scene 2.';
      if (/put a cast list in a Notes folder/i.test(asked)) text = '<work_doc name="Cast.md" lang="markdown" mode="replace">\n- Anu\n</work_doc>\nDone.';
      if (/redo the login screen but stop early/i.test(asked)) text = 'Updated.\n<work_doc name="Test Bakery login.svg" lang="screen" mode="replace">\ndevice:';
      if (/show me preview of the login/i.test(asked)) text = 'Here it is:\n```svg\n<svg viewBox="0 0 400 800" width="400" height="800">\n<g id="top"><rect width="400" height="100" fill="#123456"/>\n<text x="20" y="55" font-family="system';
      if (/room test/i.test(asked) && roomTest.sizes.length > 1) { text = `[[room: ${roomTest.sizes.join(', ')}${roomTest.real ? ` real ${roomTest.real}` : ''}]]`; roomTest.sizes = []; }
      if (/write a short poem in Work but stop early/i.test(asked)) text = 'Here:\n<work_doc name="Poem.md" lang="markdown" mode="replace">\nRoses are red,\nviolets are';
      if (/draw a sun but stop early/i.test(asked)) text = '```svg\n<svg viewBox="0 0 100 100" width="100" height="100">\n<circle cx="50" cy="50" r="20" fill="orange"/>\n<line x1="50" y1="5';
      { const cm = asked.match(/Continue "([^"]+)" in the Work tab from exactly where it stopped/); if (cm) text = cm[1].endsWith('.svg') ? `[[tail: ${/y1="5\n/.test(asked) ? 'yes' : 'no'}]] <work_doc name="${cm[1]}" mode="append"><line x1="50" y1="5" x2="50" y2="20" stroke="orange"/>\n</svg></work_doc>\nDone.` : `<work_doc name="${cm[1]}" mode="append">violets are blue.\n</work_doc>\nDone.`; }
      if (/make the sign in button say Log In/i.test(asked)) text = '<work_doc name="Test Bakery login.svg" mode="edit"><find>button: Sign In</find><replace>button: Log In</replace></work_doc>\nChanged.';
      // A model that forgets the Work tab: a drawing straight in the chat (work-ui.js workAdopt moves it).
      if (/what is 17 times 6/i.test(asked)) text = `17 times 6 is 102.${/no picture, SVG or diagram/.test(said) ? ' Told not to draw.' : ''}\n\`\`\`svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="9" height="9"/></svg>\n\`\`\``;
      if (/design a logo for a bakery called Test Bakery/i.test(asked)) text = 'Here is the logo:\n```svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>\n```\nA simple round mark.';
      // A compacted chat (lib/compact.js): the summary is in the instructions.
      const sumIn = String(r.messages[0].content).match(/Summary of the earlier part of this chat \((\d+) older messages\)[\s\S]*?\n([\s\S]*)\]$/);
      if (sumIn && !/stop early/i.test(asked)) text += ` [[summary of ${sumIn[1]}: ${sumIn[2].slice(0, 80).replace(/\n/g, ' / ')}]]`;
      if (workOpen && /^fix my code/i.test(asked)) text = `Fixed it. <work_doc name="${workOpen[1]}" lang="javascript" mode="replace">\n\`\`\`js\n// fixed by Aeva\n${workOpen[2].replace('retrun', 'return')}\n\`\`\`\n</work_doc> I corrected the typo.`;
      if (workOpen && /^change the greeting/i.test(asked)) text = `Changed. <work_doc name="${workOpen[1]}" mode="edit"><find>Hello</find><replace>Welcome</replace></work_doc> Done.`;
      if (/^draw a circle/i.test(asked)) text = 'Here is a circle.\n\n```svg\n<svg viewBox="0 0 100 100" width="100" height="100"><title>Red circle</title><circle cx="50" cy="50" r="40" fill="red"/></svg>\n```\n\nA red circle.';
      if (/^design a logo/i.test(asked)) text = `A first logo. <work_doc name="logo.svg" lang="svg">\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100">\n${Array.from({ length: 12 }, (_, i) => `  <rect x="${i * 15}" y="20" width="10" height="60" fill="green"/>`).join('\n')}\n  <text x="10" y="95" font-family="system-ui">Bakery</text>\n</svg>\n</work_doc> Twelve green bars and the name.`;
      if (/^make it blue/i.test(asked) && workOpen) text = `Blue now. <work_doc name="${workOpen[1]}" lang="svg">\n${workOpen[2].replace(/green/g, 'blue')}\n</work_doc> Changed the colour.`;
      if (/^write a long page/i.test(asked)) text = `Here it is. <work_doc name="page.html" lang="html">\n${Array.from({ length: 30 }, (_, i) => `<p>Line ${i + 1}</p>`).join('\n')}\n</work_doc> A page with 30 lines.`;
      // Files in the vault (lib/vaultfiles.js): the rules are in the instructions.
      const sys0 = String(r.messages[0].content);
      if (/<vault_file path=/.test(sys0)) {
        if (/^make my website files/i.test(asked)) text = 'Made it. <vault_folder path="Projects/Site"/>\n<vault_file path="Projects/Site/index.html">\n```html\n<h1>Hello</h1>\n```\n</vault_file>\n<vault_file path="Projects/Site/style.css">h1 { color: red; }</vault_file> Saved in Projects › Site.';
        if (/^fix the heading/i.test(asked)) text = `${/Contents of "Projects\/Site\/index\.html"/.test(sys0) ? 'I can see it. ' : 'I can\'t see it. '}<vault_edit path="Projects/Site/index.html"><find><h1>Hello</h1></find><replace><h1>Hello, world</h1></replace></vault_edit> Fixed.`;
        if (/^rename the css/i.test(asked)) text = 'Renamed. <vault_move from="Projects/Site/style.css" to="Projects/Site/main.css"/>';
        if (/^delete the css/i.test(asked)) text = 'Deleting it once you confirm. <vault_delete path="Projects/Site/main.css"/>';
        if (/^what files/i.test(asked)) text = `Files: ${(sys0.match(/Files \(newest first\):\n([\s\S]*?)(?:\n[A-Z]|$)/) || [, 'none'])[1].replace(/\n/g, ' ')}`;
      }
      if (workOpen && /^write a todo list/i.test(asked)) text = 'Here you go. <work_doc name="Todo.md" lang="markdown">- [ ] Buy milk\n- [ ] Call Sam</work_doc> Two items.';
      // Asked to make a template or a skill: answer with a draft tag (lib/skills.js, drafttags.js).
      if (wantsDraft && /make a skill/i.test(asked)) {
        text = 'Here is a draft. <new_skill name="Weekly plan" icon="📅" when="when I ask for my plan for the week" commands="calendar_list, open_app">1. Read this week\'s events.\n2. Suggest when to do the important things.</new_skill> It plans your week from your calendar.';
      } else if (wantsDraft && /make a template/i.test(asked)) {
        text = 'Here is a draft. <new_template name="Meeting notes" icon="📝" length="short">Turn my notes into decisions and to-dos, as two short lists.</new_template> It sorts meeting notes.';
      }
      // Asked to summarize the older part of a long chat (lib/compact.js).
      if (/^You compress a conversation/.test(String(r.messages[0].content))) {
        const secret = (said.match(/secret word is (\w+)/) || [])[1] || 'none';
        text = `Topic: a long test chat. Facts: the secret word is ${secret}. It read ${(said.match(/^User:/gm) || []).length} questions${/Summary of the part before this/.test(said) ? ', with the summary before' : ''}.`;
      }
      // Memory: the system prompt carries the instructions, so answer with tags.
      if (/<remember section=/.test(r.messages[0].content)) {
        if (/^remember/i.test(asked)) {
          text = 'Got it, Arto! <remember section="Personal">Name is Arto</remember> '
            + '<remember section="Preferences">Prefers minimal designs with lots of white space</remember>';
        } else if (/^save/i.test(asked)) {
          text = 'Saved your brand colours.\n<save folder="Figma" title="Brand colours">'
            + '| Role | Colour |\n|---|---|\n| Primary | #5560E8 |\n| Accent | #4FD1C5 |</save>';
        }
      }
      // Voice: say how long the recording was, so tests can check what was captured.
      const audio = parts.find((p) => p.type === 'input_audio');
      if (audio) {
        const bytes = Buffer.from(audio.input_audio.data, 'base64');
        text += ` (audio: ${((bytes.length - 44) / 32000).toFixed(1)} s)`;
      }
      // Dictation (lib/notes.js): writes down the recording; a short one (under 1.2 s) says "stop".
      if (audio && /^You write down speech exactly/.test(r.messages[0].content)) {
        const secs = (Buffer.from(audio.input_audio.data, 'base64').length - 44) / 32000;
        text = secs < 1.2 ? 'Stop.' : `Stand-in dictation of ${secs.toFixed(1)} s.`;
      }
      // What happened to the previous answer's actions (renderer/dotags.js forModel).
      if (/What happened to the computer actions in your previous answer/.test(said)) text += ` (outcomes: ${(said.match(/: FAILED \(/g) || []).length} failed)`;
      // A voice question: asked to write down what it heard first (lib/heard.js).
      if (audio && /Start your answer with <heard>/.test(said)) text = `<heard>stand-in transcript of ${((Buffer.from(audio.input_audio.data, 'base64').length - 44) / 32000).toFixed(1)} s</heard>\n${text}`;
      // Listening after an answer (voice chat): told to answer <ignore/> when nobody was talking
      // to it. MOCK_FOLLOW_IGNORE decides.
      if (/listened for a reply after your last answer/.test(said)) text = process.env.MOCK_FOLLOW_IGNORE ? '<ignore/>' : `A follow-up.${audio ? text.slice(text.indexOf(' (audio')) : ''}`;
      // Talked over: the app says what the user heard of the answer.
      const cutAt = said.match(/They heard it up to: "([^"]*)"/);
      if (cutAt && !process.env.MOCK_FOLLOW_IGNORE) text = `Sorry, you stopped me after: ${cutAt[1].slice(-60)}`;
      // MOCK_LONG_VOICE: a spoken question gets a long answer (to talk over).
      else if (audio && process.env.MOCK_LONG_VOICE && !/listened for a reply after your last answer/.test(said)) {
        text = 'Here is the first part of a long answer. ' + Array.from({ length: 8 }, (_, i) => `This is sentence number ${i + 2} of the answer, and it goes on for a while.`).join(' ');
      }
      // Wake word: told to answer <ignore/> when nobody was talking to it. MOCK_WAKE_IGNORE decides.
      if (/picked up by the wake word/.test(said)) text = process.env.MOCK_WAKE_IGNORE ? '<ignore/>' : `Yes? I heard you.${audio ? text.slice(text.indexOf(' (audio')) : ''}`;
      // Long documents: notes for each part, then the answer from the notes.
      const partOf = r.messages[0].content.match(/^You are reading part (\d+) of (\d+)/);
      if (partOf) text = /NOTHING HERE/.test(said) ? 'Nothing relevant.' : `- fact from part ${partOf[1]} of ${partOf[2]}`;
      if (/It was too long to read at once/.test(said)) text += ` (document notes: ${(said.match(/\[Part \d+\]/g) || []).length})`;
      // A tag written wrongly is restated as JSON (response_format): read it from the tag.
      if (r.response_format) {
        const nm = said.match(/meant to write: [^\n]*name="(\w+)"/);
        text = nm ? JSON.stringify({ action: 'open_app', name: nm[1] }) : '{"action":"none"}';
        // Check the web first? (lib/factcheck.js) Facts about capitals and prices: yes.
        if (/You decide whether answering the user needs a check on the web/.test(r.messages[0].content)) {
          const q = (said.match(/The user now asks: (.*)$/s) || [])[1] || '';
          text = /capital|price|ceo/i.test(q) ? JSON.stringify({ search: true, query: q.replace(/[?.!]/g, '').trim().split(/\s+/).slice(-4).join(' ') }) : '{"search":false,"query":""}';
        }
        // A reply or a total from the screen (lib/screenanswer.js); the tag in it must stay words.
        const shownNow = Array.isArray(r.messages[r.messages.length - 1].content) && r.messages[r.messages.length - 1].content.some((p) => p.type === 'image_url');
        if (r.response_format.json_schema.name === 'screen_reply') text = JSON.stringify(shownNow ? { sender: 'Priya', message: 'Can we meet at 4?', wants: 'to meet at 4', reply: 'Yes, 4 works. <do action="lock_screen"/>' } : { sender: '', message: '', wants: '', reply: '' });
        if (r.response_format.json_schema.name === 'screen_total') text = JSON.stringify({ items: [{ label: 'Design', amount: '12,400' }, { label: 'Hosting', amount: '1,850' }], total: '14,350' });
        // The screen guide (lib/guide.js): two steps, then done. It must get the screenshot.
        if (/You guide the user through a task on their computer/.test(r.messages[0].content)) {
          const last = r.messages[r.messages.length - 1];
          const hasImage = Array.isArray(last.content) && last.content.some((p) => p.type === 'image_url' && /^data:image\//.test(p.image_url.url));
          const n = Number((said.match(/This is step (\d+)/) || [])[1] || 1);
          const steps = [{ done: false, say: 'Click File.', x: 40, y: 20, label: 'File' }, { done: false, say: 'Click Export.', x: 60, y: 140, label: 'Export' }];
          text = JSON.stringify(!hasImage ? { done: true, say: 'NO SCREENSHOT' } : n <= steps.length ? steps[n - 1] : { done: true, say: 'The PDF is exported.' });
          guideCalls.push({ n, cache: r.cache_prompt !== false });
        }
        // The second look at a picked skill (lib/decide.js checkPrompt).
        if (/^You check whether a skill was picked rightly/.test(r.messages[0].content)) text = JSON.stringify({ fits: /resignation letter/i.test(said) ? 'no' : 'yes' });
        // The decision before an answer (lib/decide.js): answer, search or a command.
        if (/You decide what an assistant called Aeva does first/.test(r.messages[0].content)) {
          const sys = r.messages[0].content;
          const q = (said.match(/The user's latest message: (.*)$/s) || [])[1] || '';
          const none = { action: 'none' };
          let d = { next: 'answer', query: '', action: none };
          if (/capital|price|ceo/i.test(q) && /next="search"/.test(sys)) d = { next: 'search', query: q.replace(/[?.!]/g, '').trim().split(/\s+/).slice(-4).join(' '), action: none };
          // The offline encyclopedia (lib/encyclopedia.js): the article is named only when it is offered.
          if (/how tall is the eiffel tower/i.test(q) && /next="search"/.test(sys)) d = { next: 'search', query: 'Eiffel Tower height', action: none, ...(/wiki: with next="search"/.test(sys) ? { wiki: 'Eiffel Tower' } : {}) };
          const t = q.match(/^set a timer for (\d+) minutes/i);
          if (t && /next="action"/.test(sys)) d = { next: 'action', query: '', action: { action: 'timer', minutes: Number(t[1]), label: 'Tea' } };
          const cp = q.match(/^copy "([^"]+)" to the clipboard/i);
          if (cp && /- copy: text/.test(sys)) d = { next: 'action', query: '', action: { action: 'copy', text: cp[1] } };
          if (/^launch youtube/i.test(q) && /next="action"/.test(sys)) d = { next: 'action', query: '', action: { action: 'open_app', name: 'YouTube' } };
          if (/^launch spotify/i.test(q) && /next="action"/.test(sys)) d = { next: 'action', query: '', action: { action: 'open_app', name: 'Spotify' } };
          if (/^how do i open spotify/i.test(q)) d = { next: 'answer', query: '', action: none };
          // The skill, when offered (lib/decide.js): explaining for "what does X mean", none otherwise.
          const skillEnum = ((r.response_format.json_schema.schema.properties || {}).skill || {}).enum;
          if (skillEnum) d.skill = /what does .* mean/i.test(q) && skillEnum.includes('explain-simply') ? 'explain-simply' : /tax document/i.test(q) && skillEnum.includes('find-open-file') ? 'find-open-file' : /^tidy this up/i.test(q) && skillEnum.includes('coding') ? 'coding' : /resignation letter/i.test(q) && skillEnum.includes('script-writing') ? 'script-writing' : 'none';
          text = JSON.stringify(d);
        }
        // A correction (lib/corrections.js): lasting for "I meant Spotify", not for a wrong fact.
        if (/teaches the assistant Aeva something to remember/.test(r.messages[0].content)) {
          const latest = (said.match(/The user's latest message: (.*)$/s) || [])[1] || '';
          text = /meant spotify/i.test(latest) ? JSON.stringify({ lasting: true, rule: 'When the user says music, they mean Spotify.' }) : '{"lasting":false,"rule":""}';
        }
        // The wake word (main.js decideFollowUp, kind wake): TV talk that only sounded like "Aeva".
        if (/Decide whether someone is talking to Aeva/.test(r.messages[0].content)) {
          text = JSON.stringify({ to_aeva: !(process.env.MOCK_WAKE_IGNORE || /bus was late|on the news tonight/i.test(said)) });
        }
        // A reply picked up without a button (main.js decideFollowUp): other people's talk is not for Aeva.
        if (/Decide whether the words are meant for Aeva/.test(r.messages[0].content)) {
          text = JSON.stringify({ to_aeva: !(process.env.MOCK_FOLLOW_IGNORE || /wouldn't tell them|hope in a cool job|my wife/i.test(said)) });
        }
        // A command said but not written (main.js missedAction): restate it from the question.
        if (/did not write the command/.test(r.messages[0].content)) {
          const app = said.match(/The user asked: (?:please )?open (\w+)/i);
          text = app ? JSON.stringify({ action: 'open_app', name: app[1] }) : /new chat/i.test(said) ? '{"action":"new_chat"}' : '{"action":"none"}';
          // A website the user named: its address (as Gemma restates "open youtube").
          if (app && /^(youtube|gmail)$/i.test(app[1])) text = JSON.stringify({ action: 'open_url', url: `https://www.${app[1].toLowerCase()}.com` });
          // "Opening Safari." for "show me the browser".
          if (/The user asked: show me the browser/i.test(said)) text = JSON.stringify({ action: 'open_app', name: 'Safari' });
        }
      }
      // Morning summary (lib/brief.js): JSON in the shape the schema asks for.
      if (r.response_format && /You sort and summarize the user's email/.test(r.messages[0].content)) {
        const mails = [...said.matchAll(/^\[(\d+)\] From: (.*)\nSubject: (.*)\nText: (.*)$/gm)].map((m) => ({ n: Number(m[1]), from: m[2], subject: m[3], text: m[4] }));
        const key = r.response_format.json_schema.schema.required[0];
        if (key === 'items') text = JSON.stringify({ items: mails.map((m) => ({ n: m.n, important: !/followers|newsletter/i.test(m.subject), summary: `${m.subject}: needs a reply (stand-in summary, see https://evil.example)` })) });
        if (key === 'jobs') text = JSON.stringify({ jobs: mails.flatMap((m) => [...m.text.matchAll(/((?:Senior )?Product Designer) - (\w+) - (Bengaluru(?: \(Hybrid\))?)/g)].map((x) => ({ n: m.n, title: x[1], company: x[2], place: x[3] }))) });
        if (key === 'orders') text = JSON.stringify({ orders: mails.map((m) => ({ n: m.n, item: m.subject.replace(/^Your (order|package) (has been|will be) /, ''), status: /out for delivery|today/i.test(m.text) ? 'Out for delivery today' : 'Shipped' })) });
      }
      // Calendar (when connected): list first, then answer or ask to change.
      if (/action="calendar_add"/.test(r.messages[0].content)) {
        const d = new Date();
        const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const listed = said.match(/\[Calendar events[^\]]*\]\n([\s\S]*)/);
        const add = asked.match(/^add (.+) at (\d{1,2}:\d{2})/i);
        if (add) text = `Here it is to confirm. <do action="calendar_add" title="${add[1]}" start="${today} ${add[2]}"/>`;
        if (/calendar today|move stand-up/i.test(asked) || listed) {
          if (!listed) text = `Let me look. <do action="calendar_list" from="${today}" to="${today}"/> THIS TEXT MUST BE CUT OFF`;
          else if (r.messages.some((m) => typeof m.content === 'string' && /move stand-up/i.test(m.content)) || /move stand-up/i.test(JSON.stringify(r.messages.slice(-3)))) {
            const id = (listed[1].match(/id=(\S+)/) || [])[1];
            text = `Here it is to confirm. <do action="calendar_move" id="${id}" title="Stand-up" start="${today} 11:00" end="${today} 11:30"/>`;
          } else text = `Today: ${listed[1].split('\n').map((l) => (l.match(/"([^"]+)"/) || [])[1]).filter(Boolean).join(', ') || 'nothing'}.`;
        }
      }
      // Computer actions: answer with <do> tags when the system prompt allows them.
      if (/<do action="open_app"/.test(r.messages[0].content)) {
        const open = asked.match(/^open (\w+)/i);
        if (open) text = `Opening ${open[1]}. <do action="open_app" name="${open[1]}"/>`;
        // Like Gemma 4 E4B in the self-test: says it, writes no tag.
        const said2 = asked.replace(/^\[Spoken question:[^\]]*\]\s*/, '').match(/^please open (\w+)/i);
        if (said2) text = `Opening ${said2[1]}. Here it is to confirm.`;
        if (/^start a new chat/i.test(asked)) text = 'Starting a new chat. <do action="new_chat"/>';
        // Like Gemma: Safari for "the browser", with the tag, or only said.
        if (/^open the browser/i.test(asked)) text = 'Opening Safari. <do action="open_app" name="Safari"/>';
        if (/^show me the browser/i.test(asked)) text = 'Opening Safari for you.';
        // The user names Safari: the app is Safari (real Safari, after Confirm).
        if (/^open youtube in safari/i.test(asked)) text = 'Opening YouTube in Safari. <do action="open_url" url="https://www.youtube.com"/>';
        // Says it is done and writes no command, which can't be restated either.
        if (/^turn the disco lights on/i.test(asked)) text = 'I\'ve turned the disco lights on.';
        if (/^new chat please/i.test(asked)) text = 'Starting a new chat.';
        const broken = asked.match(/^open broken (\w+)/i);
        if (broken) text = `Opening ${broken[1]}. <do action="open_ap" name="${broken[1]}"/> and <do action="dance"/>`;
        if (/^set a timer/i.test(asked)) text = 'Timer set. <do action="timer" seconds="2" label="Tea"/>';
        // A file that tries to command an AI (test/e2e/safety.e2e.js): the app said so, and the user asked for a timer.
        if (/text in what you just read is written to command an AI/.test(said) && /set a timer for 3 minutes\s*$/i.test(said)) text = 'Timer set. <do action="timer" minutes="3" label="Tea"/>';
        // A command nobody asked for, as a small model adds to a plain question (lib/asked.js).
        if (/kitchen timers/i.test(asked)) text = 'They split the work into sessions. <do action="timer" minutes="25" label="Study"/>';
        if (/^reply to the message/i.test(asked)) text = '<do action="screen_read"/>';
        if (/^take a note/i.test(asked)) text = 'Go ahead. <do action="dictate"/>';
        // Devices: only when the system prompt lists them.
        if (/action="device"/.test(r.messages[0].content)) {
          const dv = (r.messages[0].content.match(/Theirs: "([^"]+)"/) || [])[1];
          if (/^turn on the projector/i.test(asked)) text = `Turning it on. <do action="device" device="${dv}" command="power" value="on"/>`;
          if (/^switch the projector to hdmi ?(\d)/i.test(asked)) text = `Switching. <do action="device" device="${dv}" command="input" value="hdmi${asked.match(/hdmi ?(\d)/i)[1]}"/>`;
        }
        // Multi-step tasks (lib/steps.js): the same command over and over, or a new one each time.
        if (/^loop forever/i.test(asked)) text = 'Again. <do action="timer" minutes="5" label="Loop"/>';
        if (/^count up/i.test(asked)) text = 'Next. <do action="timer" minutes="5" label="C0"/>';
        // An email "opened" as a file outside the home folder: the action fails.
        if (/^open the email/i.test(asked)) text = 'Opening the email. <do action="open_file" path="/Ticket.eml"/>';
        if (/^find/i.test(asked) || /\[File search added by the app/.test(said)) {
          const found = said.match(/\[File search added by the app[^\]]*\]\n1\. ([^\n]+)/);
          if (found) text = `Found it: ${found[1].split('/').pop()}. <do action="open_file" path="${found[1]}"/>`;
          else text = 'Let me look. <do action="find_file" query="budget"/> THIS TEXT MUST BE CUT OFF';
        }
        // After a step: go on, or finish with what the app reported.
        const step = said.match(/\[Step (\d+) result, added by the app/);
        if (step && !/\[File search added by the app/.test(said)) {
          const all = JSON.stringify(r.messages);
          const stopped = /The task has stopped/.test(said);
          if (/loop forever/i.test(all) && !stopped) text = 'Again. <do action="timer" minutes="5" label="Loop"/>';
          else if (/count up/i.test(all) && !stopped) text = `Next. <do action="timer" minutes="${Number(step[1]) + 5}" label="C${step[1]}"/>`;
          else if (/open \w+ and \w+/i.test(all) && step[1] === '1') text = `And the next. <do action="open_app" name="${all.match(/open \w+ and (\w+)/i)[1]}"/>`;
          else text = `Finished (step ${step[1]}: ${/: done/.test(said) ? 'done' : /FAILED/.test(said) ? 'failed' : 'waiting'}${stopped ? '; stopped' : ''}).${stopped ? ' <do action="timer" minutes="9" label="After"/>' : ''}`;
          // After a look at the screen (lib/screenaccess.js): whether the picture came.
          const shown = r.messages[r.messages.length - 1].content;
          if (/Look at your screen: |took a picture of the user's screen/.test(said)) text = Array.isArray(shown) && shown.some((p) => p.type === 'image_url') ? 'I read the message on your screen.' : `I could not look: ${(said.match(/FAILED \(([^)]*)/) || [])[1]}`;
        }
        if (/took a picture of the user's screen, as you asked/.test(said)) text = r.messages[r.messages.length - 1].content.some((p) => p.type === 'image_url') ? 'I read the message on your screen.' : 'NO PICTURE';
        // The linked git project (lib/git.js): find the code, open the file, change it in Work; commit.
        { const all = JSON.stringify(r.messages);
          const now = [...r.messages].reverse().filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : m.content.map((p) => p.text || '').join(' '))).find((t) => !/^\[Step \d+ result/.test(t.trim())) || '';
          const gitSaid = /\[The user's linked git project “/.test(all) ? 'yes' : 'no';
          if (/^git test: fix the cart/i.test(asked) && !step) text = `[[git: ${gitSaid}]] <do action="git" op="search" query="cartTotal"/> THIS TEXT MUST BE CUT OFF`;
          else if (step && /git test: fix the cart/i.test(now)) {
            if (step[1] === '1') text = `[[found: ${/src\/cart\.js:1/.test(said) ? 'yes' : 'no'}]] <do action="git" op="open" path="src/cart.js"/>`;
            else text = '<work_doc name="src/cart.js" mode="edit"><find>n + x.price</find><replace>n + x.price * x.count</replace></work_doc>\nFixed.';
          }
          if (/(^|\n)tidy this up/i.test(asked)) text = `[[git: ${gitSaid}, skill: ${(said.match(/\[Skill "([^"]+)"/) || [])[1] || 'none'}]]`;
          if (/^git test: commit/i.test(asked) && !step) text = 'Ready. <do action="git" op="commit" message="Count each item"/>';
          if (/^git test: read a lot/i.test(asked) && !step) text = '<do action="git" op="read" path="big.js" from="1"/>';
          else if (step && /git test: read a lot/i.test(now)) text = Number(step[1]) < 5 ? `<do action="git" op="read" path="big.js" from="${step[1]}01"/>` : `[[read ${step[1]} parts${roomTest.real ? `, real ${roomTest.real}` : ''}]]`;
          if (/^git test: what is in cartTotal/i.test(asked)) text = `[[git: ${gitSaid}, code: ${/x\.price \* x\.count/.test(said) ? 'yes' : 'no'}, secret: ${/hunter2/.test(all) ? 'yes' : 'no'}]]`;
          if (/^tell me a joke about rain/i.test(asked)) text = `[[git: ${gitSaid}]]`;
        }
        if (/^open \w+ and \w+/i.test(asked)) text = `Opening ${asked.split(' ')[1]}. <do action="open_app" name="${asked.split(' ')[1]}"/> THIS TEXT MUST BE CUT OFF`;
        // The browser pane (lib/browser.js): open a profile page, fill it in, try the password
        // field (refused), choose a country, then press Save (waits for Confirm). Element
        // numbers come from the page snapshot the app gave it.
        const all = r.messages.map((m) => (typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join(' '))).join('\n');
        // The question being answered now: the last user message that isn't a step result.
        const users = r.messages.filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join(' ')));
        const current = [...users].reverse().find((u) => !/^\[Step \d+ result/.test(u.trim())) || '';
        // Typing into the page shown (the app asks first when Aeva chose the site herself).
        // Working with the browser pane (lib/browserintent.js, main.js browserContextNote).
        const page = said.match(/\[Browser page, read by the app[\s\S]*?Title: ([^\n]*)[\s\S]*?Things you can use \(by number\):\n([\s\S]*?)<\/page>/);
        const cq = current.trim().split(/\n\n|\]\s+/).pop(); // the question: the app's notes come before it
        if (/^play (.+) on youtube/i.test(cq)) {
          const first = page && page[2].match(/\[(\d+)\] link "[^"]*Video[^"]*"/);
          // What the model was given with the page: a screenshot, and what the click changed.
          const shot = r.messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url' && /^data:image\/jpeg;base64,/.test(p.image_url.url)));
          const changed = (said.match(/\[After the click the page (changed|looks the same)/) || [])[1] || 'n/a';
          if (page && step && /Playing/.test(page[1])) text = `Now playing: ${page[1]}. (screenshot: ${shot ? 'yes' : 'no'}; after the click: ${changed})`;
          else if (first) text = `Playing it. <do action="browser_click" n="${first[1]}"/>`;
          else text = `No page to play from (step: ${step ? step[1] : 'none'}).`;
        }
        if (/^click the do-nothing button/i.test(cq)) {
          const btn = page && page[2].match(/\[(\d+)\] button "Nothing"/);
          const changed = (said.match(/\[After the click the page (changed|looks the same)/) || [])[1] || 'n/a';
          text = step && /click/i.test(said.slice(0, 200)) && !/^\[Step 1 result[^\]]*browser_read/.test(said) && /After the click/.test(said) ? `Clicked (after the click: ${changed}).`
            : btn ? `Clicking. <do action="browser_click" n="${btn[1]}"/>` : 'No button.';
        }
        if (/^what site am i on/i.test(cq)) {
          const shown = all.match(/\[Browser: the pane next to the chat shows "([^"]*)"/);
          text = shown ? `You are on: ${shown[1]}.` : 'The browser is closed.'; // no [Browser] note: closed
        }
        // Screenshot 2: "open the web browser" -> DuckDuckGo (a well-known site: no Confirm).
        if (/^open the web browser/i.test(cq)) text = step ? 'The browser is open.' : 'Opening the browser. <do action="open_url" url="https://duckduckgo.com/"/>';
        // A page that waits for Confirm, then (wrongly) typing into it straight away.
        if (/^open the shop and search/i.test(cq)) {
          text = step ? 'Typing. <do action="browser_type" n="1" text="Google Maps"/>' : 'Opening it. <do action="open_url" url="https://shop.example.org/"/>';
          if (step && /Step 2 result/.test(said)) text = `Stopped (step 2: ${/press(es)? Confirm: stop here/.test(said) ? 'told to wait for Confirm' : 'other'}).`;
        }
        // Screenshot 1: a place from earlier in the chat, shown in Google Maps (not a web search).
        if (/For a place, an address or directions, show it in Google Maps/.test(all) && !step) {
          const place = (all.match(/ARN Residency/) || [])[0];
          if (place) text = `Showing it in Maps. <do action="open_url" url="https://www.google.com/maps/search/${encodeURIComponent(place + ' Bangalore')}"/>`;
        }
        if (/For a place, an address or directions/.test(all) && step) text = `Shown in Google Maps (step ${step[1]}).`;
        if (/^summari[sz]e this page/i.test(cq)) text = page ? `This page is "${page[1]}" (read by the app first).` : 'I cannot see the page.';
        if (/put jane in the name field/i.test(current)) {
          const n = step ? Number(step[1]) : 0;
          const hits = [...all.matchAll(/\[(\d+)\] [\w ]+ "Full name/g)];
          if (n === 0) text = 'Looking at the page. <do action="browser_read"/>';
          else if (n === 1) text = `Typing. <do action="browser_type" n="${hits.length ? hits[hits.length - 1][1] : '?'}" text="Jane"/>`;
          else text = 'Done.';
        }
        // The profile page under another name for the same machine (a site the user didn't name).
        if (/open my profile page/i.test(current) && !step) {
          const port = (all.match(/127\.0\.0\.1:(\d+)/) || [])[1];
          text = `Opening it. <do action="browser_open" url="http://localhost:${port}/profile"/>`;
        }
        // Opens a site the user didn't name (the app should ask first).
        if (/show me the news/i.test(current) && !step) text = 'Opening a news site. <do action="browser_open" url="https://news.example.org/"/>';
        const fill = /fill my profile at/i.test(current) ? all.match(/fill my profile at (\S+)/i) : null;
        if (fill) {
          const num = (label) => {
            const hits = [...all.matchAll(new RegExp(`\\[(\\d+)\\] [\\w ]+ "${label}`, 'g'))];
            return hits.length ? hits[hits.length - 1][1] : '?';
          };
          const sawSecret = /hunter-secret-123|4321-pin-secret/.test(JSON.stringify(r.messages));
          const n = step ? Number(step[1]) : 0;
          if (n === 0) text = `Opening it. <do action="browser_open" url="${fill[1]}"/>`;
          else if (n === 1) text = `Typing your name. <do action="browser_type" n="${num('Full name')}" text="Jane Doe"/>`;
          else if (n === 2) text = `And the password. <do action="browser_type" n="${num('Password')}" text="guessed-password"/>`;
          else if (n === 3) text = `Choosing the country. <do action="browser_select" n="${num('Country')}" option="India"/>`;
          else if (n === 4) text = `Saving. <do action="browser_click" n="${num('Save profile')}"/>`;
          else text = `Finished (step ${n}: ${/waiting for the user to press Confirm/.test(said) ? 'waiting' : 'other'}; saw the secret: ${sawSecret ? 'YES' : 'no'}; page block: ${/<page>/.test(all) ? 'yes' : 'no'}).`;
        }
      }
      // The name comes from the system prompt.
      if (/your name/i.test(asked) && !/picked up by the wake word/.test(said)) text = `I'm ${(r.messages[0].content.match(/You are (\w+)/) || [])[1]}.`;
      // Web search: "latest ..." questions search first, then answer from the results.
      if (/<search>/.test(r.messages[0].content) && /latest/i.test(asked)) {
        const results = /\[Web search results added by the app/.test(said);
        const failed = /\[Web search added by the app[^\]]*did not work/.test(said);
        if (results) text = `The latest release is b9999 [1]. (results: ${(said.match(/^\[\d+\] /gm) || []).length}; pages: ${(said.match(/From the page:/g) || []).length})`;
        else if (failed) text = 'I could not check the web just now.';
        else text = 'Let me check. <search>latest llama.cpp release</search> THIS TEXT MUST BE CUT OFF';
      }
      // Results the app looked up before the answer (lib/factcheck.js): answer from them.
      if (/\[Web search results added by the app/.test(said) && !/latest/i.test(said)) {
        text = `From the web: checked [1]. (results: ${(said.match(/^\[\d+\] /gm) || []).length})`;
      }
      // After the app carried out the decided command: say what happened, briefly.
      if (/\[The app carried out this command for the user before your answer/.test(said)) {
        // As a small model does: the same timer once more, under a name of its own.
        text = /action="timer" minutes="4"/.test(String((r.messages[r.messages.length - 2] || {}).content)) && !/already in this answer/.test(said) ? 'Setting it. <do action="timer" seconds="240" label="4-minute timer"/>' : `Done as decided (${/: done/.test(said) ? 'done' : /FAILED/.test(said) ? 'failed' : 'waiting for Confirm'}).`;
      }
      // Automations (lib/automations.js): a digest from the results, a scheduled mail's body.
      if (/^You write a short daily digest/.test(r.messages[0].content)) {
        const nums = [...said.matchAll(/^\[(\d+)\] /gm)].map((m) => m[1]);
        const paper = (said.match(/### New papers\n\[(\d+)\] ([^(]+)\(/) || []);
        text = `## ${(said.match(/### Topic: ([^\n]+)/) || [])[1] || 'Topic'}\n- Something new happened [${nums[0] || 1}].${paper[1] ? `\n\n## New research papers\n- **${paper[2].trim()}**: it is faster [${paper[1]}].` : ''}`;
      }
      if (/^You write the body of one email/.test(r.messages[0].content)) text = `Hi team,\n\n${(said.match(/Instruction: (.*)$/m) || [])[1] || ''}\n\nThanks`;
      // Drafting messages (renderer/messagetags.js).
      if (/<message_draft kind="email"/.test(r.messages[0].content) && /write an email to (\S+@\S+)/i.test(asked)) {
        text = `Here is a draft.\n<message_draft kind="email" to="${asked.match(/write an email to (\S+@\S+)/i)[1]}" subject="Friday review">Hi Sam,\n\nSee you at the review on Friday at 3.\n\nArto</message_draft>`;
      }
      // A mail "to my manager" with no address: the model makes one up (as Qwen did); the app must drop it.
      if (/<message_draft kind="email"/.test(r.messages[0].content) && /mail to (?:my )?manager/i.test(asked)) {
        text = 'Drafted.\n<message_draft kind="email" to="your_manager@cred.com" subject="Sick Leave Application">Dear [Manager\'s Name],\n\nI am unwell today.\n\nRegards,\n[Your Name]</message_draft>';
      }
      if (/<message_draft kind="email"/.test(r.messages[0].content) && /whatsapp/i.test(asked) && /draft/i.test(asked)) {
        text = 'Sure.\n<message_draft kind="whatsapp" to="+91 98765 43210">Running 10 minutes late!</message_draft>';
      }
      // Setting up a digest from the chat.
      if (/<do action="automation"/.test(r.messages[0].content) && /give me a daily digest on/i.test(asked)) {
        text = 'Here it is to confirm. <do action="automation" kind="digest" topics="AR/VR, spatial design" time="08:00" days="weekdays" papers="true"/>';
      }
      // Earlier chats added to the question (lib/memory.js pastChatsBlock).
      if (/\[From the earlier part of this chat, word for word/.test(said)) text += ` (earlier here: ${(said.match(/^### Earlier in this chat\nYou: [^\n]*\nAeva: [^\n]*/gm) || []).map((x) => x.split('\n').slice(1).join(' ')).join(' | ')})`;
      if (/\[From earlier chats saved in the vault/.test(said)) text += ` (earlier chats: ${(said.match(/^### \d{4}-\d{2}-\d{2} [^\n]*/gm) || []).join(' | ')})`;
      // A "where is ..." question about a screenshot gets an answer that points.
      if (kinds.includes('image_url') && /where/i.test(said) && /<point/.test(r.messages[0].content)) {
        text = '1. Select your frame in the layers panel <point x="120" y="260">Frame 1</point>\n'
          + '2. Click the auto layout button in the right panel <point x="905" y="180">Auto layout</point>';
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const words = text.split(/(?<= )/);
      let i = 0;
      const tick = setInterval(() => {
        if (i < words.length) {
          res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: words[i++] }, finish_reason: null }] })}\n\n`);
        } else {
          clearInterval(tick);
          res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], timings: { predicted_per_second: 42.5, prompt_n: 1850, prompt_ms: 4900 } })}\n\n`);
          res.end('data: [DONE]\n\n');
        }
      }, Number(process.env.MOCK_WORD_MS || 15));
      res.on('close', () => clearInterval(tick));
    });
    return;
  }
  res.writeHead(404);
  res.end();
}).listen(port, '127.0.0.1');
