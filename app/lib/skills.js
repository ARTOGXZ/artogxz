'use strict';
// Skills: instructions Aeva uses by herself when a question matches what the skill is
// for. A template is picked by the user for one question; a skill is picked by the app
// (or by the user with "/"). A skill has:
//   name, icon
//   when          when to use it, in the user's words ("when I ask for my weekly plan")
//   instructions  what to do, written to the model; steps work best
//   example       optional input and answer, as for templates
//   actions       the computer commands it uses. When the user chooses the skill, only these
//                 are allowed. When the app picks it from the question, they are guidance: the
//                 pick can be wrong, and without a skill every command is allowed anyway.
//   on            whether the app may pick it by itself
//
// Picking (match): a skill named in the question is used; otherwise the question is
// compared with each skill's name and "when" by meaning with the small embedding model
// (the one that finds vault notes), or, without it, by shared words.
//
// Stored in data/skills.json on the drive (not encrypted, like templates and preferences).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIMITS = { name: 40, when: 200, instructions: 2000, example: 1000 };
const MAX_SKILLS = 30;
// The computer commands a skill may be allowed (lib/actions.js and dotags.js).
const ACTIONS = ['open_app', 'open_url', 'open_file', 'find_file', 'timer', 'remind', 'cancel_timer', 'media', 'volume',
  'shortcut', 'copy', 'wifi', 'dark_mode', 'lock_screen', 'dictate', 'new_chat', 'device', 'automation', 'calendar_list', 'calendar_add', 'calendar_move', 'calendar_delete',
  'browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_select', 'browser_scroll', 'browser_back', 'git', 'screen_read'];
// How closely a question must match a skill (0 to 1). Measured with the real note-search model:
// tools/measure-skills.js, README "Skills". The lowest value, in steps of 0.01, at which no test
// question got a wrong skill, with example user skills added too. Most questions that fit are still missed, which matters less than
// a wrong pick.
const MIN_SIMILARITY = 0.6;

const DEFAULTS = [
  {
    id: 'explain-simply', icon: '💡', name: 'Explain simply', on: true,
    when: 'when I ask what something means, or ask you to explain a topic, idea or word simply',
    instructions: 'Explain it in plain words, as to a smart friend who is new to the topic.\n1. One sentence that says what it is.\n2. One everyday example.\n3. Why it matters, in one or two sentences.\nNo jargon; if a technical word is needed, explain it.',
    exampleIn: '', exampleOut: '', actions: [],
  },
  {
    id: 'find-open-file', icon: '📂', name: 'Find and open a file', on: true,
    when: 'when I ask you to find, look for or open a document, file or folder on this computer',
    instructions: '1. Search with find_file using the most distinctive words of the name.\n2. If exactly one file clearly matches, open it with open_file.\n3. If several match, list them (name and folder) and ask which one.\n4. If none match, say so and suggest other words to search for.',
    exampleIn: '', exampleOut: '', actions: ['find_file', 'open_file'],
  },
  {
    id: 'script-writing', icon: '🎬', name: 'Script writing', on: true,
    when: 'when I ask you to write, outline, fix or translate a script, screenplay, scene, dialogue, short film, play, ad, reel or YouTube video, in English or Malayalam (തിരക്കഥ, സ്ക്രിപ്റ്റ്, രംഗം, സംഭാഷണം)',
    instructions: 'Always write the script in the Work tab, never in the chat: one work_doc tag, lang="markdown", named after the title ("Rain at the bus stop - script.md"); for changes to a script already there, mode="edit". In the chat say only, in a sentence or two, what you wrote.\nWrite in the language asked for: English, Malayalam in Malayalam script (not Manglish unless asked), or both. If none is named, my message\'s language or that of the earlier scenes. In a project, the next scene goes in the folder of the earlier ones ("Scenes/Scene 2.md").\n1. If the brief is thin, choose length, genre and characters yourself and state the choices in one line; ask only when the kind of script is unclear.\n2. Format by kind: film, short film or web series: screenplay. YouTube, reel or ad: a table with time | visual | audio/voice-over. Radio or podcast: speaker lines with SFX and MUSIC cues. Stage play: names with stage directions in brackets.\n3. Screenplay layout: a scene heading on its own line with number, INT./EXT., place, DAY/NIGHT (Malayalam: രംഗം 1. അകം/പുറം. സ്ഥലം. പകൽ/രാത്രി). Action in the present tense, short paragraphs, only what can be seen or heard. The character name in bold on its own line above the dialogue; a short (parenthetical) only when needed. Transitions such as CUT TO: (കട്ട് ടു:) rarely.\n4. Story: the main character wants something and something stands in the way; enter each scene late and leave early; every scene changes something; show feelings through action, not by explaining them; end on a turn or a payoff.\n5. Dialogue as people really speak. Malayalam: everyday spoken Malayalam for dialogue and plain written Malayalam for action lines; keep a dialect the user names (Thrissur, Kozhikode, Thiruvananthapuram…) consistent.\n6. Length: about one page per minute on screen.\n7. Write original work: never copy scenes or dialogue from existing films or plays.\n8. After the script, offer in one line: a revision, a version in the other language, or a scene list.',
    exampleIn: 'Write a short Malayalam scene: two friends at a tea shop in the rain.',
    exampleOut: '<work_doc name="Tea shop in the rain - script.md" lang="markdown" mode="replace">\nരംഗം 1. പുറം. ചായക്കട. സന്ധ്യ.\n\nമഴ പെയ്യുന്നു. ഓലമേഞ്ഞ ചായക്കടയുടെ ബെഞ്ചിൽ അനുവും രാഹുലും. അനുവിന്റെ കയ്യിൽ ഒരു കവർ.\n\n**രാഹുൽ**\nഎന്താടീ കയ്യിൽ? ജോലി കിട്ടിയോ?\n\n**അനു**\n(കവർ മറച്ചുകൊണ്ട്)\nകിട്ടി. ദുബായിൽ.\n\nരാഹുൽ ചായ ഗ്ലാസ് താഴെ വെക്കുന്നു. മഴയുടെ ശബ്ദം മാത്രം.\n\n**രാഹുൽ**\nഅപ്പോ... പോവാണോ?\n\nകട്ട് ടു:\n</work_doc>\nI wrote the scene in the Work tab. Want a longer version, or the same scene in English?',
    actions: [],
  },
  {
    id: 'design', icon: '🎨', name: 'Design', on: true,
    when: 'when I ask you to design, draw or lay out a logo, icon, app screen, interface, website page, poster, card, diagram or illustration',
    instructions: 'Designs go in Work → Design; in the chat say only, in a sentence or two, what you made and the main decision.\nScreens, websites, landing pages: never SVG. One work_doc tag, lang="screen", named after it ("Bakery login.svg"), holding a screen description in the given format; the app draws it to Apple\'s sizes. To change it, write the whole description again on the same name.\nLogos, icons, posters, diagrams: SVG in a work_doc tag named after it.\nRules (numbers, not taste):\n1. Brief first: audience, the 1 goal of the screen, 3 brand words, 1 accent color. Real words, never lorem.\n2. Order = importance: identity → content → inputs → 1 main button → other actions → small print. Filled buttons per screen = 1.\n3. Space s ∈ {4, 8, 16, 24, 32, 48, 80}: gap inside a group < gap between items < gap between groups < gap between sections.\n4. Type size = 17 × 1.25^n (n = -2…4 → 11, 14, 17, 21, 27, 33, 42); at most 4 sizes and 2 weights; headline ≥ 2 steps above body.\n5. Contrast(text, bg) ≥ 4.5 (≥ 3 for text ≥ 24 px or icons). Colors: 60% neutral, 30% surfaces, 10% accent; red only for delete.\n6. Line length 45 ≤ chars ≤ 75. Tap target ≥ 44 pt. Tabs 2…5. Button label ≤ 3 words, verb first.\n7. Phone: 1 screen = 1 task, ≤ 14 parts. Web: nav (Name | 3-5 links | button), hero, 2-4 sections of ≤ 6 cards, closing button, footer.\n8. Canvas guides (rulers in viewBox units): center W/2, H/2; thirds W/3, 2W/3; optical center y = 0.47 H; clear space ≈ 0.094 × side (48 on 512); screens: margins, safe areas, 12 web columns. Put edges and centers on them; numbers in multiples of 8.\n9. Before presenting, fix everything the app\'s design check lists. When asked to make it better, name the 2-3 things improved.\n10. Original work only: never copy any brand\'s logos or trademarks.',
    exampleIn: '', exampleOut: '', actions: [],
  },
  {
    id: 'logo-design', icon: '✒️', name: 'Logo design', on: true,
    when: 'when I ask you to design, draw, improve or give ideas for a logo, brand mark, monogram, wordmark, emblem or app icon',
    instructions: 'Draw the logo as SVG in Work → Design: one work_doc tag named after it ("Kayal Homestay logo.svg"); for changes, the same name. In the chat, one sentence per idea: what it shows and why it fits.\nRules:\n1. Brief: name, business, 3 personality words, where it is used. Pick a type: lettermark (1-3 initials, for long names), wordmark (short names), pictorial (1 object = the benefit), or combination.\n2. Grid: mark viewBox="0 0 512 512" width="512" height="512"; mark + name viewBox="0 0 1200 400". Coordinates in multiples of 16; clear space ≥ 48 at every edge of a 512 mark.\n3. Shapes: 2 ≤ shapes ≤ 5, from circle, rect rx, ellipse and paths with ≤ 8 points; stroke widths all equal (≥ 24 at 512 so it survives at 16 px = 512/32). Optical center: y ≈ 0.47 × height.\n4. Lettermark: <rect x="32" y="32" width="448" height="448" rx="112" fill="ACCENT"/> + <text x="256" y="326" font-size="200" font-weight="800" text-anchor="middle" fill="#FFFFFF">AB</text> for 2 letters (baseline y = 256 + 0.35 × font-size); 3 letters: font-size 160, y = 312.\n5. Color: ≤ 2 colors (accent + #1D1D1F or #FFFFFF); contrast of letters on accent ≥ 4.5; no gradients, shadows, filters, images or web fonts.\n6. Type: font-family="system-ui, -apple-system, sans-serif" (modern, friendly) or "Georgia, serif" (heritage, luxury); weight 600-800.\n7. Group parts: <g id="mark">, <g id="wordmark">. Every shape inside the viewBox.\n8. Test in your head at 16 px and in 1 color: if the idea is lost, remove detail.\n9. Offer: a one-color version, the mark alone, or 2 more ideas.\n10. Original only: never copy or imitate another brand\'s logo.',
    exampleIn: '', exampleOut: '', actions: [],
  },
  {
    id: 'typography', icon: '🔤', name: 'Typography', on: true,
    when: 'when I ask about fonts, typefaces, font pairing, font sizes, a type scale, text styles, line spacing or making text look better',
    instructions: 'Answer with numbers the user can apply; when a document or design is open, apply them there.\nRules:\n1. Scale: size(n) = base × r^n. Interfaces: base 17, r = 1.2 (17, 20, 24, 29, 35) or Apple\'s styles 34/28/22/20/17/15/13/12. Web: base 18, r = 1.25 (14, 18, 22, 28, 35, 44, 55). Posters: r = 1.5. Use ≤ 4-5 sizes; headline ≥ base × r^2.\n2. Line height = size × k: k = 1.5 for body (1.4-1.6), 1.2 for headlines (1.1-1.25).\n3. Line length: 45 ≤ characters ≤ 75; width ≈ 0.5 × size × characters (18 px × 66 chars ≈ 600 px).\n4. Letter spacing: -0.02 em at ≥ 40 px, 0 for body, +0.05 em for small capitals and labels.\n5. Weights ≤ 2-3: 400 body, 600 labels and buttons, 700-800 titles.\n6. Contrast ≥ 4.5:1 (≥ 3:1 at ≥ 24 px or 19 px bold); body ≥ 16 px web, ≥ 17 pt iPhone, never < 11.\n7. Pairing: 1 family in 2 weights, or a serif headline + sans body. Never 2 similar sans faces.\n8. Faces by feel: system-ui / SF Pro (neutral, apps), Georgia or New York (classic, warm), rounded sans (friendly), monospace (technical).\n9. Space: heading-to-its-text gap < gap above the heading; paragraph gap ≈ 1 line.\n10. Left-align paragraphs; center only short headings and buttons; no justified text on screens.\nGive the result as a small table: role, size, weight, line height.',
    exampleIn: '', exampleOut: '', actions: [],
  },
  {
    id: 'coding', icon: '💻', name: 'Coding', on: true,
    when: 'when I ask you to write, fix, review, explain, refactor or test code, find a bug, or work on my git project, its changes or commits',
    instructions: 'Work from the real code, never from memory of what such code usually looks like.\n1. If a git project is linked and the code is not in front of you, look first: search for the name, then read those lines. Name the file and line for what you say.\n2. Bug: find the line that causes it and say why in one sentence before changing anything. If you cannot find the cause, say what you checked and what would show it.\n3. To change a project file: open it (git op="open"), then change only the lines needed with work_doc mode="edit", keeping its style and names. New code goes in the Work tab too.\n4. Check your change against each place that uses it (search for the name), and edge cases: empty, missing, zero, error.\n5. Never invent a function, option, file or library. If unsure one exists, search the project or say so.\n6. You did not run it: say "not run yet" and give the one command or step that tests it.\n7. Commit only when asked. Read the diff first. Message: what changed and why, first line at most 60 characters, starting with a verb.',
    exampleIn: '', exampleOut: '', actions: ['git'],
  },
];

// Earlier built-in instruction texts (sha-256, first 16 hex digits), from the git history.
const textHash = (t) => crypto.createHash('sha256').update(String(t).trim()).digest('hex').slice(0, 16);
const OLD_DEFAULT_TEXTS = new Set(['ada6e1af4d534f87', 'fbcd96811ab43a74', 'bbda21ab3ad1e060', '72ffe4b99710b522', 'e871e8cfccd52bff', 'db82f02b1274f608']);

const clip = (v, n) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, n);

function cleanActions(list) {
  const raw = Array.isArray(list) ? list : String(list || '').split(/[\s,]+/);
  return [...new Set(raw.map((a) => String(a).trim().toLowerCase()).filter((a) => ACTIONS.includes(a)))];
}

function clean(s) {
  const name = clip(s.name, LIMITS.name);
  const when = clip(s.when, LIMITS.when);
  const instructions = clip(s.instructions, LIMITS.instructions);
  if (!name) throw new Error('A skill needs a name.');
  if (!when) throw new Error('A skill needs to say when to use it.');
  if (!instructions) throw new Error('A skill needs instructions.');
  return {
    id: /^[\w-]{1,40}$/.test(String(s.id || '')) ? s.id : crypto.randomBytes(6).toString('hex'),
    icon: clip(s.icon, 4) || '🧩',
    name,
    when,
    instructions,
    exampleIn: clip(s.exampleIn, LIMITS.example),
    exampleOut: clip(s.exampleOut, LIMITS.example),
    actions: cleanActions(s.actions),
    on: s.on !== false,
  };
}

// The note put in front of the question while the skill is in use.
// chosen: the user picked it; otherwise the app did, from the question.
function noteFor(s, { chosen = false, canAct = false } = {}) {
  const lines = [chosen
    ? `[Skill "${s.name}", chosen by the user for this question. Follow it.]`
    : `[Skill "${s.name}" (for: ${s.when}). The app picked it because the question seems to match. Follow it if the question is about that; otherwise ignore it and answer normally.]`];
  lines.push(s.instructions);
  if (s.exampleIn && s.exampleOut) lines.push(`Example of what is wanted:\nInput: ${s.exampleIn}\nOutput: ${s.exampleOut}`);
  if (canAct && chosen) {
    lines.push(s.actions.length
      ? `In this skill you may use only these computer commands: ${s.actions.join(', ')}.`
      : 'Do not use computer commands in this skill.');
  } else if (canAct && s.actions.length) {
    lines.push(`This skill uses these computer commands: ${s.actions.join(', ')}.`);
  }
  return lines.join('\n');
}

// Whether a skill the user chose allows a computer command. No skill, or one the app picked:
// everything the settings allow.
function allows(skill, action, { chosen = true } = {}) {
  return !skill || !chosen || skill.actions.includes(String(action || '').toLowerCase());
}

const STOP = new Set(('a an and are as ask asks asked at be but by can could do does for from get give have how i if in '
  + 'into is it its me my of on or please say tell that the them then there this to use want was what when where which '
  + 'who why will with would you your about some something computer thing things help just like need').split(' '));
function words(text) {
  return new Set(String(text || '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map((w) => w.replace(/(ies)$/, 'y').replace(/(es|s)$/, ''))
    .filter((w) => w.length >= 3));
}

function cosine(a, b) {
  let d = 0; let na = 0; let nb = 0;
  for (let i = 0; i < a.length && i < b.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}

class Skills {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'skills.json');
    this.vectors = new Map(); // "name. when" -> vector, for the embedding model in use
    this.vectorModel = '';
  }

  list() {
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(saved)) {
        const list = saved.map((s) => { try { return clean(s); } catch { return null; } }).filter(Boolean);
        return this.addNewDefaults(list);
      }
    } catch { /* first run, or unreadable: the defaults */ }
    return DEFAULTS.map(clean);
  }

  // Built-in skills added in an update reach existing lists once; one the user removed stays removed.
  get seenFile() { return path.join(path.dirname(this.file), 'skills-defaults.json'); }
  seen() { try { const x = JSON.parse(fs.readFileSync(this.seenFile, 'utf8')); return Array.isArray(x) ? x : []; } catch { return []; } }
  markSeen(ids) {
    const all = [...new Set([...this.seen(), ...ids])];
    try { fs.writeFileSync(this.seenFile, JSON.stringify(all)); } catch { /* read-only: offered again next time */ }
  }
  addNewDefaults(list) {
    // A built-in skill still holding an earlier built-in text (the user never changed it) gets the
    // new text; one the user edited stays as it is.
    let changed = false;
    list = list.map((x) => {
      const d = DEFAULTS.find((y) => y.id === x.id);
      if (!d || x.instructions === d.instructions || !OLD_DEFAULT_TEXTS.has(textHash(x.instructions))) return x;
      changed = true;
      return clean({ ...d, on: x.on });
    });
    if (changed) this.write(list);
    const seen = new Set(this.seen());
    const add = DEFAULTS.filter((d) => !seen.has(d.id) && !list.some((x) => x.id === d.id));
    const marked = DEFAULTS.filter((d) => !seen.has(d.id)).map((d) => d.id);
    if (!marked.length) return list;
    const out = add.length && list.length + add.length <= MAX_SKILLS ? [...list, ...add.map(clean)] : list;
    if (out !== list) this.write(out); else this.markSeen(marked);
    return out;
  }

  get(id) {
    return this.list().find((s) => s.id === id) || null;
  }

  write(list) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2));
    fs.renameSync(tmp, this.file);
    this.markSeen(DEFAULTS.filter((d) => list.some((x) => x.id === d.id)).map((d) => d.id)); // removed later: stays removed
    return list;
  }

  save(s) {
    const list = this.list();
    const item = clean(s);
    const at = list.findIndex((x) => x.id === item.id);
    if (at >= 0) list[at] = item;
    else if (list.length >= MAX_SKILLS) throw new Error(`At most ${MAX_SKILLS} skills.`);
    else list.push(item);
    return this.write(list);
  }

  remove(id) {
    return this.write(this.list().filter((s) => s.id !== id));
  }

  reset() {
    return this.write(DEFAULTS.map(clean));
  }

  // A switched-on skill named in the question ("use my weekly plan skill", "weekly plan for this
  // week"), or null. The longest name wins.
  named(question) {
    const lower = String(question || '').toLowerCase();
    return this.list().filter((s) => s.on && s.name.length >= 4 && lower.includes(s.name.toLowerCase()))
      .sort((a, b) => b.name.length - a.name.length)[0] || null;
  }

  // The skill that fits a question best, or null: { skill, how: 'name'|'meaning'|'words', score }.
  // embedder: { ready(), embed(texts), queryPrefix, documentPrefix, model } (optional).
  async match(question, { embedder = null, minSimilarity = MIN_SIMILARITY } = {}) {
    const q = String(question || '').trim();
    if (!q) return null;
    const skills = this.list().filter((s) => s.on);
    if (!skills.length) return null;
    const named = this.named(q);
    if (named) return { skill: named, how: 'name', score: 1 };

    if (embedder && embedder.ready()) {
      try {
        if (this.vectorModel !== (embedder.model || '')) { this.vectors.clear(); this.vectorModel = embedder.model || ''; }
        const docs = skills.map((s) => `${s.name}. Use ${s.when}`);
        const missing = docs.filter((d) => !this.vectors.has(d));
        if (missing.length) {
          const vs = await embedder.embed(missing.map((d) => `${embedder.documentPrefix || ''}${d}`));
          missing.forEach((d, i) => this.vectors.set(d, vs[i]));
        }
        // Without the full stop at the end: it alone raises the scores of unrelated questions a lot
        // ("Open Safari" 0.56, "Open Safari." 0.66), and speech-to-text can add one.
        const asked = q.slice(0, 1000).replace(/[\s.…]+$/, '') || q;
        const [qv] = await embedder.embed([`${embedder.queryPrefix || ''}${asked}`]);
        let best = null;
        skills.forEach((s, i) => {
          const score = cosine(qv, this.vectors.get(docs[i]));
          if (score >= minSimilarity && (!best || score > best.score)) best = { skill: s, how: 'meaning', score };
        });
        return best;
      } catch { /* fall back to words */ }
    }

    // Without the embedding model: at least two words shared with the name and "when".
    const qw = words(q);
    let best = null;
    for (const s of skills) {
      const sw = words(`${s.name} ${s.when}`);
      let shared = 0;
      for (const w of qw) if (sw.has(w)) shared++;
      if (shared >= 2 && (!best || shared > best.score)) best = { skill: s, how: 'words', score: shared };
    }
    return best;
  }
}

module.exports = { Skills, DEFAULTS, LIMITS, ACTIONS, MIN_SIMILARITY, clean, noteFor, allows, words, cosine };
