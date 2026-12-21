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
  'browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_select', 'browser_scroll', 'browser_back'];
// Not measured with the real embedding model; notes use 0.6. Set a little higher, since a
// wrongly picked skill changes the answer more than an extra note does.
const MIN_SIMILARITY = 0.65;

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
    instructions: 'Designs go in Work → Design, following Apple\'s Human Interface Guidelines. In the chat say only, in a sentence or two, what you made.\nApp screens, websites and landing pages (login, home, list, settings, form, checkout, a page for a business…): never write SVG for them, and never place shapes yourself. Write a work_doc tag with lang="screen" named after the screen ("Bakery login.svg") holding a screen description in the format given; the app draws it with Apple\'s sizes, spacing and type. Put the parts in a sensible order: identity (logo, title, subtitle), then inputs grouped, then one main button, then other actions, then small print. One main action per screen; a short title; real labels and placeholders. To change a screen, write its whole description again on the same name.\nLogos, icons, posters, cards, diagrams and illustrations: SVG in a work_doc tag named after it ("Bakery logo.svg"); to change it, the same name.\n1. Hierarchy: the most important thing largest and boldest; related things grouped; generous space on an 8-point grid (8, 16, 24, 32).\n2. Type: font-family system-ui, -apple-system, sans-serif; two weights at most; left-aligned text in paragraphs.\n3. Color: one accent color, neutral backgrounds, red only for destructive actions; text contrast at least 4.5:1.\n4. Logos and icons: simple shapes that still read at 16 to 32 pixels and in one color; an app icon is square artwork with no text (the system rounds its corners).\n5. SVG: viewBox plus width and height, parts grouped and named (<g id="mark">), text as real text, centered text with text-anchor="middle" at the true center, no outside images or fonts.\n6. Original work only: never copy Apple\'s or any brand\'s logos, icons or trademarks.\n7. Afterwards offer in one line: variations, a dark version, or another screen.',
    exampleIn: '', exampleOut: '', actions: [],
  },
];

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
        const [qv] = await embedder.embed([`${embedder.queryPrefix || ''}${q.slice(0, 1000)}`]);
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
