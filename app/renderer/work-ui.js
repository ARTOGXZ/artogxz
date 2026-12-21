'use strict';
/* global pai, $, el, toast, renderMarkdown, PaiWorkTags, PaiSvg, PaiScreens, history, placeBrowserView, input, autoSize */
// The Work tab: next to the chat, in the browser pane ("Web | Work"), notes and code for this
// session. Aeva sees the open document while the tab is shown (main.js workNote) and writes into
// it with <work_doc> tags (worktags.js), which can be undone. JavaScript runs in a sandboxed page
// (lib/workrun.js); HTML and Markdown can be previewed. Saved like the chat (in the vault once
// there is one); never in Incognito mode.

const WORK_LANGS = [
  ['markdown', 'Note (Markdown)', 'md'], ['text', 'Plain text', 'txt'], ['javascript', 'JavaScript', 'js'], ['typescript', 'TypeScript', 'ts'],
  ['python', 'Python', 'py'], ['html', 'HTML', 'html'], ['svg', 'SVG drawing', 'svg'], ['css', 'CSS', 'css'], ['json', 'JSON', 'json'], ['bash', 'Shell', 'sh'],
  ['swift', 'Swift', 'swift'], ['java', 'Java', 'java'], ['c', 'C', 'c'], ['cpp', 'C++', 'cpp'], ['csharp', 'C#', 'cs'], ['go', 'Go', 'go'],
  ['rust', 'Rust', 'rs'], ['sql', 'SQL', 'sql'], ['yaml', 'YAML', 'yml'], ['php', 'PHP', 'php'], ['ruby', 'Ruby', 'rb'], ['kotlin', 'Kotlin', 'kt'],
];
const EXT_LANG = Object.fromEntries(WORK_LANGS.map(([id, , ext]) => [ext, id]));
Object.assign(EXT_LANG, { markdown: 'markdown', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', tsx: 'typescript', htm: 'html', yaml: 'yaml', h: 'c', hpp: 'cpp', zsh: 'bash' });
const LANG_ALIAS = { js: 'javascript', ts: 'typescript', py: 'python', md: 'markdown', sh: 'bash', shell: 'bash', zsh: 'bash', 'c++': 'cpp', 'c#': 'csharp', txt: 'text', plain: 'text', yml: 'yaml' };
const isNote = (lang) => lang === 'markdown' || lang === 'text';
const langOf = (name, given) => {
  const g = LANG_ALIAS[String(given || '').toLowerCase()] || String(given || '').toLowerCase();
  if (WORK_LANGS.some((l) => l[0] === g)) return g;
  const ext = String(name || '').toLowerCase().split('.').pop();
  return EXT_LANG[ext] || 'text';
};

// projects: [{ id, name, folders: [] }]; project: the one shown (null: General). A document has
// project (id, or none for General) and folder ("Scenes/Act 1", or '').
let ws = { v: 2, docs: [], active: null, projects: [], project: null, folders: [] };
let workFolder = ''; // the folder shown in the documents list ('' = all of the project)
let workLocked = false;
let workLoaded = false;
let workMode = false;
let workView = 'edit'; // 'edit' | 'preview'
let workSub = 'docs'; // 'docs' | 'design' (SVG drawings shown large, with their versions)
let designBg = 'white'; // 'white' | 'checker' | 'dark'
let designZoom = 'fit'; // 'fit' | '1'
let designShowVersion = null; // index into the drawing's versions being looked at, or null for the current one
let workOutput = null; // { ok, output } of the last run
let workSaveTimer = null;

try { workMode = localStorage.getItem('aeva.workMode') === '1'; workSub = localStorage.getItem('aeva.workSub') === 'design' ? 'design' : 'docs'; } catch { /* storage off */ }

const newId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const inProject = (d) => (d.project || null) === (ws.project || null);
const projDocs = () => ws.docs.filter(inProject);
const curProject = () => (ws.projects || []).find((p) => p.id === ws.project) || null;
const docPath = (d) => (d.folder ? `${d.folder}/${d.name}` : d.name);
const inFolder = (d) => !workFolder || (d.folder || '') === workFolder || (d.folder || '').startsWith(`${workFolder}/`);
const activeDoc = () => ws.docs.find((d) => d.id === ws.active && inProject(d)) || projDocs().filter(inFolder)[0] || projDocs()[0] || null;
// "Scenes/Scene 2.md" -> { folder: 'Scenes', name: 'Scene 2.md' }
function splitPath(p) {
  const parts = (typeof PaiWorkTags !== 'undefined' ? PaiWorkTags.cleanName(p) : String(p || '')).split('/').filter(Boolean);
  const name = parts.pop() || '';
  return { folder: parts.join('/'), name };
}
// A document of this project by its path; a bare name also finds it in any folder. Folder names
// match whatever their capitals ("scenes" is the folder "Scenes").
function findDoc(p) {
  const { folder, name } = splitPath(p);
  const l = name.toLowerCase();
  const fl = folder.toLowerCase();
  const docs = projDocs();
  return docs.find((d) => d.name.toLowerCase() === l && (d.folder || '').toLowerCase() === fl) || (!folder ? docs.find((d) => d.name.toLowerCase() === l) : null) || null;
}
// A folder path written the way the project already has it ("scenes/act 1" -> "Scenes/Act 1").
function canonFolder(f) {
  const parts = String(f || '').split('/').filter(Boolean);
  const known = projFolders();
  let path = '';
  for (const part of parts) {
    const next = path ? `${path}/${part}` : part;
    path = known.find((k) => k.toLowerCase() === next.toLowerCase()) || next;
  }
  return path;
}
function projFolders() {
  const p = curProject();
  const own = p ? (p.folders || []) : (ws.folders || []);
  const all = new Set();
  for (const f of [...own, ...projDocs().map((d) => d.folder || '')]) {
    const parts = String(f).split('/').filter(Boolean);
    for (let i = 1; i <= parts.length; i++) all.add(parts.slice(0, i).join('/'));
  }
  return [...all].sort((a, b) => a.localeCompare(b));
}
function addFolder(f) {
  const p = curProject();
  const list = p ? (p.folders = p.folders || []) : (ws.folders = ws.folders || []);
  const c = canonFolder(f);
  if (c && !list.some((x) => x.toLowerCase() === c.toLowerCase())) list.push(c);
  return c;
}
// Switch to a project by name, making it if there is none (Aeva's project="…", or the user).
function useProject(name) {
  const n = String(name || '').trim().slice(0, 60);
  if (!n || /^general$/i.test(n)) { ws.project = null; workFolder = ''; return null; }
  ws.projects = ws.projects || [];
  let p = ws.projects.find((x) => x.name.toLowerCase() === n.toLowerCase());
  if (!p) { p = { id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: n, folders: [], created: Date.now() }; ws.projects.push(p); }
  if (ws.project !== p.id) { ws.project = p.id; workFolder = ''; ws.active = (projDocs().slice(-1)[0] || {}).id || null; }
  return p;
}

function saveWork() {
  if (workLocked || !workLoaded) return;
  clearTimeout(workSaveTimer);
  workSaveTimer = setTimeout(() => pai.work('save', ws).catch(() => {}), 600);
}

async function loadWork() {
  let data = null;
  try { data = await pai.work('load'); } catch { data = null; }
  workLocked = Boolean(data && data.locked);
  if (!workLocked && data && Array.isArray(data.docs)) {
    const projects = (Array.isArray(data.projects) ? data.projects : []).filter((p) => p && p.id && p.name);
    ws = { v: 2, docs: data.docs.filter((d) => d && d.id && typeof d.text === 'string'), active: data.active, projects, project: projects.some((p) => p.id === data.project) ? data.project : null, folders: Array.isArray(data.folders) ? data.folders : [] };
    for (const d of ws.docs) if (d.project && !projects.some((p) => p.id === d.project)) delete d.project; // its project is gone
  }
  workLoaded = true;
  renderWork();
}

function newDoc(kind, name, lang, text = '', folder = null) {
  const where = folder != null ? folder : workFolder;
  const taken = new Set(projDocs().filter((d) => (d.folder || '') === where).map((d) => d.name.toLowerCase()));
  let n = name || (kind === 'code' ? 'code.js' : 'Notes.md');
  if (!name) {
    const [base, ext] = n.split('.');
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${base} ${i}.${ext}`;
  }
  const d = { id: newId(), name: n, lang: langOf(n, lang), text, updated: Date.now() };
  if (ws.project) d.project = ws.project;
  if (where) d.folder = where;
  ws.docs.push(d);
  ws.active = d.id;
  workOutput = null;
  workView = 'edit';
  saveWork();
  return d;
}

// What goes with a question while the Work tab is shown (main.js workNote), or when the question
// names it ("… in Work", "in the Work tab", "in my workspace").
const NAMES_WORK = /\b(?:in|to|into|on|from)\s+(?:the\s+|my\s+)?(?:work(?:\s+tab)?|workspace|editor)\b|\bwork tab\b/i;
function workContext(question = '') {
  if (workLocked) return null;
  const shown = workMode && document.body.classList.contains('browser-open');
  const design = shown && workSub === 'design';
  const p = curProject();
  const proj = { project: p ? p.name : '', projects: (ws.projects || []).map((x) => x.name).slice(0, 30), folders: projFolders().slice(0, 40) };
  if (!shown && !NAMES_WORK.test(String(question))) return { closed: true, ...proj, others: projDocs().map(docPath).slice(0, 40) };
  const d = activeDoc();
  const others = projDocs().filter((x) => x !== d).map(docPath).slice(0, 40);
  if (!d || (design && d.lang !== 'svg')) return { name: '', lang: design ? 'svg' : '', text: '', others, shown, design, ...proj };
  if (d.spec != null) return { name: docPath(d), lang: 'screen', text: d.spec, others, shown, design, ...proj };
  return { name: docPath(d), lang: d.lang, text: d.text, others, shown, design, ...proj };
}

// Aeva's <work_doc> tags in a finished answer: written in at once, each with Undo.
// While an answer streams: the document being written shows in the Work tab line by line.
// live: { key (the answer), base: { docId: text before this answer } } so Undo and append work.
let workLive = null;
// An app screen (lang="screen", screens.js): Aeva writes what is on it, the app draws it to Apple's
// sizes. The description is kept (d.spec) and shown to Aeva for changes; the drawing is d.text.
const screenItem = (it, d) => typeof PaiScreens !== 'undefined' && (it.lang === 'screen' || (d && d.spec != null && !it.lang));
const screenName = (n) => (/\.svg$/i.test(n) ? n : `${n.replace(/\.(screen|txt|md|ui)$/i, '')}.svg`);
function drawScreen(d, spec) {
  d.spec = spec;
  d.text = PaiScreens.render(spec).svg;
  d.lang = 'svg';
}

// The project the user's own words point to, for Aeva's documents that name none: "a project called
// Rain", "start a Rain project", "continue the Rain project", or a project of theirs named with
// "project". '' when the question names none.
function workProjectHint(question) {
  const q = String(question || '');
  if (!/\bproject\b/i.test(q)) return '';
  const clean = (s) => String(s || '').replace(/["“”'‘’]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const called = q.match(/\bproject\s+(?:called|named|titled)\s+["“']?([^"”'.,!?;:\n]{1,40})/i);
  if (called) return clean(called[1].replace(/\s+(?:and|with|in|for|to|then|so|but)\b.*$/i, ''));
  // A project the user has, named next to the word "project" ("the Rain project", "project Rain"),
  // not as an ordinary word elsewhere ("test the code in this project" is not the project Test).
  for (const p of ws.projects || []) {
    const n = esc(p.name);
    if (new RegExp(`(^|[^\\p{L}])["“']?${n}["”']?\\s+project\\b|\\bproject\\s+["“']?${n}($|[^\\p{L}])`, 'iu').test(q)) return p.name;
  }
  const named = q.match(/\b(?:the|my|a|an|new|start|continue|open|begin|for)\s+(?:(?:a|an|the|my|new|our)\s+)*["“']?([\p{L}\p{N}][\p{L}\p{N}' -]{0,38}?)["”']?\s+project\b/iu);
  if (!named) return '';
  // Only the words just before "project": "a logo for the coffee shop project" -> "coffee shop".
  let n = clean(named[1]).split(/\s+(?:for|of|to|in|on|with|about|the|a|an|and|my|our|your|this|that)\s+/i).pop();
  n = n.replace(/^(?:the|a|an|my|our|your|this|that)\s+/i, '');
  // Words that say what kind of project it is, not its name: "a short film project", "my project".
  const GENERIC = /^(?:new|short|long|film|movie|video|design|writing|coding|code|app|school|work|personal|big|small|this|that|same|current|last|first|next|side|group|team|art|music|web|website|research|my|our|your|his|her|their|the|a|an|old|whole|entire|final|main|class|college|office|home)$/i;
  if (!n || n.split(' ').every((w) => GENERIC.test(w)) || n.split(' ').length > 4) return '';
  return n;
}
// The folder the user's words name: "in a Scenes folder", "in a folder called Drafts", "into the
// Act 1 folder". '' for "in the folder", "in the same folder" and the like, which name none.
function workFolderHint(question) {
  const q = String(question || '');
  const NOT = /^(?:the|a|an|my|our|your|this|that|same|other|right|correct|new|current|same old|project|one|it|its|another)$/i;
  const called = q.match(/\bfolder\s+(?:called|named|titled)\s+["“']?([\p{L}\p{N}][\p{L}\p{N} _-]{0,30}?)["”']?(?=$|[.,!?;:]|\s+(?:and|for|then|so|but|please|now|too|with|in|to)\b)/iu);
  if (called && !NOT.test(called[1].trim())) return called[1].trim();
  const before = q.match(/\b(?:in|into|inside|under|to)\s+(?:(?:a|an|the|my|our|new)\s+)?["“']?([\p{L}\p{N}][\p{L}\p{N}_-]*(?:\s+[\p{L}\p{N}][\p{L}\p{N}_-]*){0,2}?)["”']?\s+folder\b/iu);
  if (before) {
    const n = before[1].trim().replace(/^(?:the|a|an|my|our|new)\s+/i, '');
    if (n && !NOT.test(n) && !n.split(' ').some((w) => /^(?:project|same|the|a|an)$/i.test(w))) return n;
  }
  return '';
}
const lastQuestion = () => { try { const m = [...history].reverse().find((x) => x.role === 'user'); return m ? (m.parts || []).filter((p) => p.type === 'text').map((p) => p.text).join(' ') : ''; } catch { return ''; } };
// The project for a document Aeva writes: hers if she named one, else the user's words'; a first
// folder named like the project is the project itself ("Rain/Scene 2.md" in Rain: "Scene 2.md").
function projectFor(item) {
  const proj = item.project || workProjectHint(lastQuestion());
  if (proj && (!curProject() || curProject().name.toLowerCase() !== proj.toLowerCase())) useProject(proj);
  const p = curProject();
  if (!p) return;
  const parts = String(item.name).split('/');
  if (parts.length > 1 && parts[0].toLowerCase() === p.name.toLowerCase()) item.name = parts.slice(1).join('/');
  if (item.name.includes('/') || findDoc(item.name)) return;
  // The user named the folder: "in a Scenes folder", "into the Drafts folder".
  const asked = workFolderHint(lastQuestion());
  if (asked) { item.name = `${canonFolder(asked)}/${item.name}`; return; }
  // A new document with no folder goes next to its siblings: "Rain - Scene 2.md" beside
  // "Scenes/Scene 1.md" becomes "Scenes/Scene 2.md".
  const bare = item.name.replace(new RegExp(`^${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[-–:]\\s*`, 'i'), '');
  const stem = (n) => n.toLowerCase().replace(/\.[^.]+$/, '').replace(/[\s_-]*\d+$/, '').trim();
  if (!stem(bare)) return;
  const sib = projDocs().find((d) => d.folder && stem(d.name) === stem(bare));
  if (sib) item.name = `${sib.folder}/${bare}`;
}

function workStream(text, key) {
  if (typeof PaiWorkTags === 'undefined' || workLocked) return;
  const p = PaiWorkTags.partial(text);
  if (!p || p.mode === 'edit') return;
  if (!workLive || workLive.key !== key) workLive = { key, base: {} };
  projectFor(p);
  if (p.lang === 'screen' && typeof PaiScreens !== 'undefined') p.name = screenName(p.name);
  let d = findDoc(p.name);
  if (!d) { const sp = splitPath(p.name); const fo = sp.folder ? addFolder(sp.folder) : ''; d = newDoc(isNote(langOf(sp.name, p.lang)) ? 'note' : 'code', sp.name, p.lang, '', fo); d.liveNew = true; }
  if (!(d.id in workLive.base)) { workLive.base[d.id] = d.text; (workLive.spec = workLive.spec || {})[d.id] = d.spec || ''; }
  const base = workLive.base[d.id];
  if (screenItem(p, d)) { if (PaiScreens.render(p.text).drawn) drawScreen(d, p.text); } // drawn as the lines come, once there is something to draw
  else {
    d.text = p.mode === 'append' && base ? `${base.replace(/\s+$/, '')}\n\n${p.text}` : p.text;
    if (p.lang) d.lang = langOf(d.name, p.lang);
  }
  d.writing = true;
  if (d.lang === 'svg') {
    // A drawing: shown in Design, redrawn as it is written (the last good picture stays meanwhile).
    designShowVersion = null;
    if (workSub !== 'design' || ws.active !== d.id || !workMode || !document.body.classList.contains('browser-open')) { ws.active = d.id; setWorkSub('design', false); openWork(); return; }
    designLive(d);
    return;
  }
  if (ws.active !== d.id || !workMode || !document.body.classList.contains('browser-open')) { ws.active = d.id; workView = 'edit'; openWork(); return; }
  // Only the text changes: the box is updated in place and kept scrolled to the end.
  const ta = $('#work-body textarea');
  if (ta && document.activeElement !== ta) { ta.value = d.text; ta.scrollTop = ta.scrollHeight; ta.classList.add('writing'); }
  else if (!ta) renderWork();
}

function workApply(text, key) {
  if (typeof PaiWorkTags === 'undefined') return [];
  const items = PaiWorkTags.parse(text);
  const live = workLive && workLive.key === key ? workLive : null;
  workLive = null;
  for (const d of ws.docs) d.writing = false;
  if (live) {
    // Stopped while writing: what was written stays, and Undo goes back to before.
    for (const [id, base] of Object.entries(live.base)) {
      const d = ws.docs.find((x) => x.id === id);
      if (!d) continue;
      // A design the answer stopped in the middle of: an SVG is closed so it still shows; a screen or
      // drawing with nothing drawn yet goes back to how it was (a new one is removed).
      const finished = items.some((it) => {
        const n = splitPath(it.lang === 'screen' || d.spec != null ? screenName(it.name) : it.name).name.toLowerCase();
        return n === d.name.toLowerCase() || n === d.name.toLowerCase().replace(/\.svg$/, '');
      });
      if (!finished && d.lang === 'svg') {
        const empty = d.spec != null ? !PaiScreens.render(d.spec).drawn : !/<(rect|circle|path|text|ellipse|line|polygon|image)\b/i.test(d.text);
        if (empty) {
          if (d.liveNew) ws.docs = ws.docs.filter((x) => x !== d);
          else { d.text = base; if (live.spec && live.spec[id]) d.spec = live.spec[id]; else if (d.spec != null && !live.spec?.[id]) delete d.spec; }
          toast(`Aeva's answer stopped before "${d.name}" had anything in it, so ${d.liveNew ? 'it was not added' : 'it was left as it was'}. Ask again, or for a shorter design.`, 'warn', 8000);
          continue;
        }
        if (d.spec == null) d.text = PaiSvg && PaiSvg.repair ? PaiSvg.repair(d.text) : d.text;
        toast(`Aeva's answer stopped before the end of "${d.name}": what she drew so far is shown.`, 'warn', 6000);
      }
      if (d.text !== base) d.prev = base;
    }
  }
  if (!items.length) { if (live) { saveWork(); renderWork(); } return []; }
  if (workLocked) { toast('Unlock the vault to let Aeva write in the Work tab.', 'warn', 5000); return []; }
  const done = [];
  for (const it of items) {
    projectFor(it);
    if (it.lang === 'screen' && typeof PaiScreens !== 'undefined') it.name = screenName(it.name);
    let d = findDoc(it.name);
    if (!d) { const sp = splitPath(it.name); const fo = sp.folder ? addFolder(sp.folder) : ''; d = newDoc(isNote(langOf(sp.name, it.lang)) ? 'note' : 'code', sp.name, it.lang, '', fo); }
    const before = live && d.id in live.base ? live.base[d.id] : d.text;
    if (screenItem(it, d)) {
      // A screen: the description changes (whole, added to, or find/replace), then it is drawn again.
      const specBefore = live && live.spec && d.id in live.spec ? live.spec[d.id] : (d.spec || '');
      let spec = it.mode === 'append' && specBefore ? `${specBefore.replace(/\s+$/, '')}\n${it.text}` : it.text;
      if (it.mode === 'edit') {
        const r = PaiWorkTags.applyEdits(specBefore, it.edits);
        if (r.missed.length) toast(`${r.missed.length} of Aeva's changes to ${d.name} didn't match the screen and were left out.`, 'warn', 6000);
        spec = r.text;
      }
      if (!PaiScreens.render(spec).drawn) {
        toast(`Aeva's description of "${d.name}" had nothing the app could draw, so the design was left as it was.`, 'warn', 7000);
        if (d.liveNew) ws.docs = ws.docs.filter((x) => x !== d); else if (live && d.id in live.base) { d.text = live.base[d.id]; if (specBefore) d.spec = specBefore; }
        continue;
      }
      if (before && before.trim() && d.lang === 'svg') d.versions = [...(d.versions || []), { text: before, spec: specBefore || undefined, at: Date.now() }].slice(-20);
      d.prev = before;
      d.prevSpec = specBefore;
      drawScreen(d, spec);
      d.updated = Date.now();
      d.byAeva = true;
      d.redo = null; d.redoSpec = null;
      delete d.liveNew;
      ws.active = d.id;
      done.push(d.name);
      continue;
    }
    if (it.mode === 'edit') {
      const r = PaiWorkTags.applyEdits(before, it.edits);
      if (r.missed.length) toast(`${r.missed.length} of Aeva's changes to ${d.name} didn't match the text and were left out.`, 'warn', 6000);
      if (r.text === before) continue;
      d.prev = before;
      d.text = r.text;
    } else {
      d.prev = before;
      d.text = it.mode === 'append' && before ? `${before.replace(/\s+$/, '')}\n\n${it.text}` : it.text;
      // Drawn by hand now: the screen description no longer matches (Undo brings it back).
      if (d.spec != null) { d.prevSpec = d.spec; delete d.spec; }
    }
    if (it.lang) d.lang = langOf(d.name, it.lang);
    // A drawing keeps its earlier versions (Design shows them to compare and go back to).
    if (d.lang === 'svg' && before && before.trim() && before !== d.text) d.versions = [...(d.versions || []), { text: before, spec: d.prevSpec || undefined, at: Date.now() }].slice(-20);
    d.updated = Date.now();
    d.byAeva = true;
    d.redo = null; d.redoSpec = null;
    delete d.liveNew;
    ws.active = d.id;
    done.push(d.name);
  }
  // A document only started while streaming, never finished (the answer stopped): kept as it got.
  for (const d of ws.docs) delete d.liveNew;
  workOutput = null;
  workView = 'edit';
  saveWork();
  openWork();
  return done;
}

// Writing, designing and planning belong in the Work tab. When an answer still has a drawing (SVG)
// or a long code block in the chat, it becomes a work_doc tag here, so workApply puts it in the
// Work tab and the chat shows a short line. Short snippets stay in the chat (with "→ Work").
const ADOPT_LINES = 15;
function workAdopt(text, question = '') {
  const t = String(text || '');
  if (workLocked || typeof PaiWorkTags === 'undefined' || /<work_doc\b/i.test(t)) return t;
  const q = String(question);
  const base = (q.match(/(?:called|named)\s+["“]?([\p{L}\p{N}][\p{L}\p{N} '&-]{1,40})/u) || q.match(/\bfor\s+(?:a |an |the |my )?["“]?([\p{L}\p{N}][\p{L}\p{N} '&-]{1,40})/u) || [])[1];
  const slug = (base || '').trim().replace(/[^\p{L}\p{N} -]/gu, '').replace(/\s+/g, ' ').slice(0, 40);
  let n = 0;
  // With a design open in Work → Design and no new one asked for, a drawing in the chat updates it.
  const open = activeDoc();
  const designShown = workMode && workSub === 'design' && document.body.classList.contains('browser-open');
  const svgTarget = () => (designShown && open && open.lang === 'svg' && !/\b(new|another|second|separate)\b/i.test(q)
    ? docPath(open) : uniqueName(`${slug || 'Design'}.svg`, null));
  const tag = (name, lang, body) => { n++; return `\n<work_doc name="${name}" lang="${lang}" mode="replace">\n${body.replace(/\n+$/, '')}\n</work_doc>\n`; };
  // Code fences: SVG always; other code when long.
  let out = t.replace(/```([\w+#.-]*)[^\n]*\n([\s\S]*?)\n```/g, (m, lang, body) => {
    const l = String(lang || '').toLowerCase();
    const isSvg = l === 'svg' || (/^\s*<svg\b/i.test(body) && /<\/svg>\s*$/i.test(body));
    if (isSvg) return tag(svgTarget(), 'svg', body);
    if (body.split('\n').length < ADOPT_LINES || !l || /^(text|txt|markdown|md|output|console)$/.test(l)) return m;
    const lg = langOf('', l);
    const ext = (WORK_LANGS.find((x) => x[0] === lg) || [, , 'txt'])[2];
    return tag(uniqueName(`${slug || 'code'}.${ext}`, null), lg, body);
  });
  // A bare <svg>…</svg> written straight into the answer.
  if (!n) out = out.replace(/<svg\b[\s\S]*?<\/svg>/i, (m) => tag(svgTarget(), 'svg', m));
  // Cut off in the middle (the answer reached its length limit): what was drawn, closed.
  if (!n) {
    out = out.replace(/(?:```(?:svg|xml|html)?[^\n]*\n)?(<svg\b[\s\S]*)$/i, (m, svgText) => {
      const fixed = typeof PaiSvg !== 'undefined' && PaiSvg.repair ? PaiSvg.repair(svgText) : '';
      if (!fixed) return m;
      toast('Aeva\'s drawing was cut off at the answer\'s length limit: what she drew so far is in the Work tab.', 'warn', 7000);
      return tag(svgTarget(), 'svg', fixed);
    });
  }
  return n ? out : t;
}

// Each code block in an answer gets "→ Work": into the Work tab as a new document.
function workDecorate(bubble) {
  if (!bubble) return;
  for (const pre of bubble.querySelectorAll('pre')) {
    if (pre.querySelector('.work-send')) continue;
    const code = pre.querySelector('code');
    const lang = code ? ((code.className.match(/language-([\w+#-]+)/) || [])[1] || '') : '';
    const b = el('button', 'work-send', '→ Work');
    b.type = 'button';
    b.title = 'Put this in the Work tab';
    b.onclick = (e) => {
      e.stopPropagation();
      if (workLocked) { toast('Unlock the vault first.', 'warn'); return; }
      const l = langOf('', lang || 'text');
      const ext = (WORK_LANGS.find((x) => x[0] === l) || [, , 'txt'])[2];
      newDoc(isNote(l) ? 'note' : 'code', null, l, (code || pre).textContent.replace(/\n$/, ''));
      activeDoc().name = uniqueName(`snippet.${ext}`, activeDoc());
      saveWork();
      openWork();
    };
    pre.append(b);
  }
}

// The vault folder for a document: Files › Work (or Drawings) › project › its folders.
function vaultFolderFor(d, top) {
  const p = (ws.projects || []).find((x) => x.id === d.project);
  return [top, p ? p.name : '', d.folder || ''].filter(Boolean).join('/');
}

function uniqueName(name, self) {
  const where = self ? (self.folder || '') : workFolder;
  const taken = new Set(projDocs().filter((d) => d !== self && (d.folder || '') === where).map((d) => d.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}${ext}`.toLowerCase())) return `${base} ${i}${ext}`;
}

async function openWork() {
  setWorkMode(true);
  if (!document.body.classList.contains('browser-open')) await pai.browserToggle(true);
  renderWork();
}

function setWorkMode(on) {
  workMode = Boolean(on);
  try { localStorage.setItem('aeva.workMode', workMode ? '1' : '0'); } catch { /* storage off */ }
  document.body.classList.toggle('work-mode', workMode);
  for (const b of document.querySelectorAll('#bw-modes button')) b.classList.toggle('on', (b.dataset.mode === 'work') === workMode);
  $('#work-pane').hidden = !workMode;
  // The web page is a separate view over #browser-view: hidden (no room) while Work is shown.
  if (workMode) pai.browserBounds({ x: 0, y: 0, width: 0, height: 0 });
  else requestAnimationFrame(() => { if (typeof placeBrowserView === 'function') placeBrowserView(); });
  if (workMode) renderWork();
}

function setWorkSub(sub, render = true) {
  workSub = sub === 'design' ? 'design' : 'docs';
  try { localStorage.setItem('aeva.workSub', workSub); } catch { /* storage off */ }
  for (const b of document.querySelectorAll('#work-sub button')) b.classList.toggle('on', b.dataset.sub === workSub);
  if (workSub === 'design') { const d = activeDoc(); if (!d || d.lang !== 'svg') { const s = projDocs().filter((x) => x.lang === 'svg').pop(); if (s) ws.active = s.id; } }
  designShowVersion = null;
  if (render) renderWork();
}

const BLANK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="400" height="300">\n  <rect width="400" height="300" fill="#ffffff"/>\n</svg>';

// An SVG still being written, closed off so it can be drawn so far (null if it can't be yet).
function closeSvg(t) {
  let s = String(t || '');
  if (!/<svg[\s>]/i.test(s)) return null;
  if (/<\/svg>\s*$/i.test(s)) return s;
  s = s.replace(/<[^>]*$/, ''); // a tag cut in the middle
  // Close the elements left open, innermost first.
  const open = [];
  s.replace(/<(\/?)([a-zA-Z][\w:-]*)[^>]*?(\/?)>/g, (m, close, name, self) => {
    if (self) return m;
    if (close) { const i = open.lastIndexOf(name); if (i >= 0) open.splice(i); } else open.push(name);
    return m;
  });
  return s + open.reverse().map((n) => `</${n}>`).join('');
}

let designLastGood = '';
function designLive(d) {
  const img = $('#design-canvas img');
  if (!img) { renderWork(); return; }
  const t = closeSvg(d.text);
  if (!t) return;
  const url = PaiSvg.toDataUrl(t);
  const probe = new Image();
  probe.onload = () => { img.src = url; designLastGood = url; };
  probe.src = url;
  const foot = $('#design-foot');
  if (foot) foot.textContent = `Aeva is drawing… ${d.text.split('\n').length} lines so far`;
}

function renderDesign(tabs, body) {
  const drawings = projDocs().filter((x) => x.lang === 'svg');
  for (const d of drawings) {
    const t = el('button', `work-tab design-thumb${d.id === (activeDoc() || {}).id ? ' on' : ''}`);
    t.type = 'button';
    t.title = d.name;
    const im = el('img');
    im.alt = '';
    im.src = PaiSvg.toDataUrl(closeSvg(d.text) || BLANK_SVG);
    t.append(im, el('span', null, d.name.replace(/\.svg$/i, '')));
    t.onclick = () => { ws.active = d.id; designShowVersion = null; saveWork(); renderWork(); };
    tabs.append(t);
  }
  const add = el('button', 'work-add', '+ New design');
  add.type = 'button';
  add.onclick = () => { newDoc('code', uniqueName('Design.svg'), 'svg', BLANK_SVG); renderWork(); };
  const file = el('input');
  file.type = 'file';
  file.accept = '.svg,image/svg+xml';
  file.hidden = true;
  file.onchange = async () => {
    const f = file.files && file.files[0];
    if (!f) return;
    const text = await f.text();
    if (!PaiSvg.looksLikeSvg(text)) { toast(`${f.name} isn't an SVG.`, 'error'); return; }
    newDoc('code', uniqueName(f.name.replace(/[\\/:*?"<>|]/g, '')), 'svg', text);
    renderWork();
  };
  const imp = el('button', 'work-add', '+ Add SVG…');
  imp.type = 'button';
  imp.onclick = () => file.click();
  tabs.append(add, imp, file);

  const d = activeDoc();
  if (!d || d.lang !== 'svg') {
    body.append(el('p', 'work-empty', 'A space to design: logos, icons, diagrams, layouts, illustrations. Start a design or add an SVG, or ask Aeva ("design a logo for my bakery", "draw a flowchart of my morning routine"). She draws it here as she writes it; then ask for changes ("make the text bigger", "try it in blue") and every version is kept so you can compare and go back.'));
    return;
  }
  const versions = d.versions || [];
  const viewing = designShowVersion != null && versions[designShowVersion] ? versions[designShowVersion] : null;
  const shownText = viewing ? viewing.text : d.text;

  const head = el('div', 'work-head');
  const name = el('input', 'work-name');
  name.value = d.name.replace(/\.svg$/i, '');
  name.setAttribute('aria-label', 'Design name');
  name.onchange = () => { const v = name.value.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 76); if (v) { d.name = uniqueName(`${v}.svg`, d); saveWork(); } renderWork(); };
  const bg = el('select', 'work-lang');
  bg.setAttribute('aria-label', 'Background');
  for (const [v, t] of [['white', 'White'], ['checker', 'Transparent'], ['dark', 'Dark']]) { const o = el('option', null, t); o.value = v; bg.append(o); }
  bg.value = designBg;
  bg.onchange = () => { designBg = bg.value; renderWork(); };
  const zoom = el('select', 'work-lang');
  zoom.setAttribute('aria-label', 'Size');
  for (const [v, t] of [['fit', 'Fit'], ['1', 'Actual size']]) { const o = el('option', null, t); o.value = v; zoom.append(o); }
  zoom.value = designZoom;
  zoom.onchange = () => { designZoom = zoom.value; renderWork(); };
  head.append(name, bg, zoom);

  const actions = el('div', 'work-actions');
  const btn = (label, title, fn, cls = '') => { const b = el('button', `btn ghost ${cls}`.trim(), label); b.type = 'button'; b.title = title; b.onclick = fn; actions.append(b); return b; };
  btn('Ask Aeva', 'Ask for a change to this design', () => {
    if (!input.value.trim()) input.value = 'Improve this design: ';
    if (typeof autoSize === 'function') autoSize();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  if (viewing) btn('Use this version', 'Go back to this version (the current one is kept as a version too)', () => {
    d.versions = [...versions, { text: d.text, spec: d.spec, at: Date.now() }].slice(-20);
    d.prev = d.text;
    d.prevSpec = d.spec != null ? d.spec : '';
    d.text = viewing.text;
    if (viewing.spec != null) d.spec = viewing.spec; else delete d.spec;
    designShowVersion = null;
    saveWork(); renderWork();
    toast('That version is the design again.', 'ok', 2000);
  });
  btn('Code', 'See and edit the SVG code', () => { setWorkSub('docs', false); workView = 'edit'; renderWork(); });
  btn('Save to vault', 'Save it in the vault\'s Files › Drawings (encrypted)', async () => {
    const r = await pai.work('toVault', { name: d.name, text: shownText, folder: vaultFolderFor(d, 'Drawings') });
    if (r && r.ok) toast(`Saved in the vault: ${r.rel.replace(/^Files\//, '').replace(/\//g, ' › ')}`, 'ok', 4000);
    else toast((r && (r.message || r.error)) || 'It couldn\'t be saved.', 'error', 5000);
  });
  btn('Export…', 'Save a copy where you choose', async () => { const r = await pai.work('export', { name: d.name, text: shownText }); if (r && r.ok) toast(`Saved to ${r.path}`, 'ok', 4000); });
  btn('Delete', 'Delete this design', () => {
    if (!confirm(`Delete “${d.name}” and its versions?`)) return;
    ws.docs = ws.docs.filter((x) => x !== d);
    const next = projDocs().filter((x) => x.lang === 'svg').pop();
    ws.active = next ? next.id : (ws.docs[0] || {}).id || null;
    saveWork(); renderWork();
  }, 'danger');
  body.append(head, actions);

  // The canvas: the drawing as a picture (an <img>, so nothing in it runs).
  const canvas = el('div', `design-canvas bg-${designBg}${designZoom === 'fit' ? ' fit' : ''}`);
  canvas.id = 'design-canvas';
  const img = el('img');
  img.alt = d.name;
  const t = closeSvg(shownText);
  img.src = PaiSvg.toDataUrl(t || BLANK_SVG);
  img.onerror = () => { if (designLastGood) img.src = designLastGood; else canvas.replaceChildren(el('p', 'work-empty', 'This SVG has a mistake and can\'t be drawn. Ask Aeva to fix it, or open Code.')); };
  img.onload = () => { if (!viewing) designLastGood = img.src; };
  canvas.append(img);
  body.append(canvas);

  // Versions: Aeva's earlier ones, oldest first, then the current one.
  if (versions.length) {
    const strip = el('div', 'design-versions');
    versions.forEach((v, i) => {
      const b = el('button', `design-version${designShowVersion === i ? ' on' : ''}`);
      b.type = 'button';
      b.title = `Version ${i + 1}, ${new Date(v.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
      const im = el('img');
      im.alt = '';
      im.src = PaiSvg.toDataUrl(closeSvg(v.text) || BLANK_SVG);
      b.append(im, el('span', null, String(i + 1)));
      b.onclick = () => { designShowVersion = i; renderWork(); };
      strip.append(b);
    });
    const cur = el('button', `design-version${designShowVersion == null ? ' on' : ''}`);
    cur.type = 'button';
    cur.title = 'The current version';
    const im = el('img');
    im.alt = '';
    im.src = PaiSvg.toDataUrl(closeSvg(d.text) || BLANK_SVG);
    cur.append(im, el('span', null, 'Now'));
    cur.onclick = () => { designShowVersion = null; renderWork(); };
    strip.append(cur);
    body.append(strip);
  }
  const foot = el('div', 'work-foot');
  foot.id = 'design-foot';
  const size = (shownText.match(/viewBox="([^"]+)"/) || [])[1];
  foot.textContent = d.writing ? 'Aeva is drawing…' : viewing ? `Version ${designShowVersion + 1} of ${versions.length + 1} · "Use this version" to go back to it` : `${versions.length + 1} version${versions.length ? 's' : ''}${size ? ` · viewBox ${size}` : ''} · Aeva can see this design while Design is open`;
  body.append(foot);
}

// The project bar (top of the Work tab) and, for documents, the folder chips.
function renderProjects() {
  let bar = $('#work-projects');
  if (!bar) { bar = el('div', 'work-projects'); bar.id = 'work-projects'; $('#work-docs').before(bar); }
  bar.replaceChildren();
  if (workLocked) return;
  const row = el('div', 'work-proj-row');
  const sel = el('select', 'work-lang work-proj');
  sel.setAttribute('aria-label', 'Project');
  const add = (v, t) => { const o = el('option', null, t); o.value = v; sel.append(o); };
  add('', 'General');
  for (const p of ws.projects || []) add(p.id, p.name);
  add('+', '+ New project…');
  sel.value = ws.project || '';
  const nameBox = (placeholder, value, done) => {
    const box = el('input', 'work-name');
    box.placeholder = placeholder;
    box.value = value || '';
    box.setAttribute('aria-label', placeholder);
    let over = false; // Enter, then the blur as the box goes away: only once
    const finish = (ok) => { if (over) return; over = true; const v = box.value.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60); if (ok && v) done(v); renderWork(); };
    box.onkeydown = (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
    box.onblur = () => finish(true);
    row.replaceChildren(el('span', 'work-proj-label', 'Project'), box);
    box.focus();
    box.select();
  };
  sel.onchange = () => {
    if (sel.value === '+') { nameBox('New project name', '', (v) => { if (/^general$/i.test(v)) { toast('“General” is the space outside projects; choose another name.', 'warn', 4000); return; } useProject(v); saveWork(); }); return; }
    ws.project = sel.value || null;
    workFolder = '';
    ws.active = (projDocs().slice(-1)[0] || {}).id || null;
    saveWork(); renderWork();
  };
  row.append(el('span', 'work-proj-label', 'Project'), sel);
  const p = curProject();
  const small = (label, title, fn, cls = '') => { const b = el('button', `btn ghost small ${cls}`.trim(), label); b.type = 'button'; b.title = title; b.onclick = fn; row.append(b); };
  if (p) {
    small('Rename', 'Rename this project', () => nameBox('Project name', p.name, (v) => {
      if ((ws.projects || []).some((x) => x !== p && x.name.toLowerCase() === v.toLowerCase())) { toast(`There is already a project called “${v}”.`, 'warn', 4000); return; }
      if (/^general$/i.test(v)) { toast('“General” is the space outside projects; choose another name.', 'warn', 4000); return; }
      p.name = v; saveWork();
    }));
    small('Delete', 'Delete this project and its documents', () => {
      const n = projDocs().length;
      if (!confirm(`Delete the project “${p.name}”${n ? ` and its ${n} document${n === 1 ? '' : 's'}` : ''}? This can't be undone.`)) return;
      ws.docs = ws.docs.filter((d) => d.project !== p.id);
      ws.projects = ws.projects.filter((x) => x !== p);
      ws.project = null; workFolder = '';
      ws.active = (projDocs().slice(-1)[0] || {}).id || null;
      saveWork(); renderWork();
    }, 'danger');
  }
  bar.append(row);
  if (workSub === 'design') return;
  // Folders of this project: All, each folder, + Folder (new documents go into the one shown).
  const chips = el('div', 'work-folders');
  const chip = (label, f) => {
    const b = el('button', `work-folder${workFolder === f ? ' on' : ''}`, label);
    b.type = 'button';
    b.title = f ? `Show the folder ${f}; new documents go into it` : 'Show every document of this project';
    b.onclick = () => { workFolder = f; const d = activeDoc(); ws.active = d ? d.id : null; renderWork(); };
    chips.append(b);
  };
  chip('All', '');
  for (const f of projFolders()) chip(`📁 ${f.split('/').map((x, i, a) => (i < a.length - 1 ? '' : x)).join('')}${f.includes('/') ? ` (in ${f.split('/').slice(0, -1).join('/')})` : ''}`, f);
  const nf = el('button', 'work-add', '+ Folder');
  nf.type = 'button';
  nf.title = workFolder ? `A new folder inside ${workFolder}` : 'A new folder in this project';
  nf.onclick = () => {
    const box = el('input', 'work-name');
    box.placeholder = 'Folder name';
    box.setAttribute('aria-label', 'Folder name');
    let over = false;
    const finish = (ok) => {
      if (over) return;
      over = true;
      const v = box.value.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60);
      if (ok && v) { workFolder = addFolder(workFolder ? `${workFolder}/${v}` : v); saveWork(); }
      renderWork();
    };
    box.onkeydown = (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
    box.onblur = () => finish(true);
    nf.replaceWith(box);
    box.focus();
  };
  chips.append(nf);
  if (workFolder) {
    const df = el('button', 'btn ghost small danger', 'Delete folder');
    df.type = 'button';
    df.title = 'Delete this folder and the documents in it';
    df.onclick = () => {
      const gone = projDocs().filter((d) => (d.folder || '') === workFolder || (d.folder || '').startsWith(`${workFolder}/`));
      if (!confirm(`Delete the folder “${workFolder}”${gone.length ? ` and its ${gone.length} document${gone.length === 1 ? '' : 's'}` : ''}? This can't be undone.`)) return;
      ws.docs = ws.docs.filter((d) => !gone.includes(d));
      const pr = curProject();
      const keep = (l) => (l || []).filter((f) => f !== workFolder && !f.startsWith(`${workFolder}/`));
      if (pr) pr.folders = keep(pr.folders); else ws.folders = keep(ws.folders);
      workFolder = '';
      ws.active = (projDocs().slice(-1)[0] || {}).id || null;
      saveWork(); renderWork();
    };
    chips.append(df);
  }
  bar.append(chips);
}

function renderWork() {
  const pane = $('#work-pane');
  if (!pane || !workMode) return;
  renderProjects();
  if (workSub === 'design' && !workLocked) {
    $('#work-docs').replaceChildren();
    $('#work-body').replaceChildren();
    $('#work-docs').classList.add('design');
    renderDesign($('#work-docs'), $('#work-body'));
    return;
  }
  $('#work-docs').classList.remove('design');
  const tabs = $('#work-docs');
  const body = $('#work-body');
  tabs.replaceChildren();
  body.replaceChildren();
  if (workLocked) {
    body.append(el('p', 'work-empty', 'Your Work documents are in the vault. Unlock it to see them.'));
    return;
  }
  for (const d of projDocs().filter(inFolder)) {
    const shown = workFolder && (d.folder || '') === workFolder ? d.name : docPath(d);
    const t = el('button', `work-tab${d.id === (activeDoc() || {}).id ? ' on' : ''}`, shown);
    t.type = 'button';
    t.title = docPath(d);
    t.onclick = () => { ws.active = d.id; workOutput = null; workView = 'edit'; saveWork(); renderWork(); };
    tabs.append(t);
  }
  const addNote = el('button', 'work-add', '+ Note');
  addNote.type = 'button';
  addNote.onclick = () => { newDoc('note'); renderWork(); focusEditor(); };
  const addCode = el('button', 'work-add', '+ Code');
  addCode.type = 'button';
  addCode.onclick = () => { newDoc('code'); renderWork(); focusEditor(); };
  tabs.append(addNote, addCode);

  const d = activeDoc();
  if (!d) {
    body.append(el('p', 'work-empty', 'Notes and code for this session. Start a note or a code file, or ask Aeva to write one ("write a Python script that … in Work"). While this tab is open, Aeva can see the open document, so you can ask about it, or ask her to fix or change it.'));
    return;
  }

  // Name, language, actions
  const head = el('div', 'work-head');
  const name = el('input', 'work-name');
  name.value = d.name;
  name.spellcheck = false;
  name.setAttribute('aria-label', 'Document name');
  name.onchange = () => {
    const v = name.value.replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 80);
    if (!v) { name.value = d.name; return; }
    d.name = uniqueName(v, d);
    const l = langOf(d.name);
    if (d.name.includes('.')) d.lang = l;
    saveWork(); renderWork();
  };
  const lang = el('select', 'work-lang');
  lang.setAttribute('aria-label', 'Language');
  for (const [id, label] of WORK_LANGS) { const o = el('option', null, label); o.value = id; lang.append(o); }
  lang.value = d.lang;
  lang.onchange = () => { d.lang = lang.value; saveWork(); renderWork(); };
  head.append(name, lang);

  const actions = el('div', 'work-actions');
  const btn = (label, title, fn, cls = '') => { const b = el('button', `btn ghost ${cls}`.trim(), label); b.type = 'button'; b.title = title; b.onclick = fn; actions.append(b); return b; };
  if (d.lang === 'javascript') btn('▶ Run', 'Run it here, sandboxed: no internet, no files (Ctrl+Enter)', () => runDoc(d), 'work-run');
  if (['markdown', 'html', 'svg'].includes(d.lang)) {
    btn(workView === 'preview' ? 'Edit' : 'Preview', d.lang === 'html' ? 'See the page (scripts don\'t run in the preview)' : d.lang === 'svg' ? 'See the drawing' : 'See it formatted', () => { workView = workView === 'preview' ? 'edit' : 'preview'; renderWork(); });
  }
  btn('Ask Aeva', 'Ask about this document', () => {
    if (!input.value.trim()) input.value = isNote(d.lang) ? 'Tidy up these notes and fix any mistakes.' : 'Review this code: anything wrong or worth improving?';
    if (typeof autoSize === 'function') autoSize();
    input.focus();
    input.select();
  });
  if (d.prev != null) btn('Undo Aeva', 'Back to how it was before Aeva\'s last change', () => { undoAeva(d); renderWork(); toast('Aeva\'s change was undone.', 'ok', 2000); });
  else if (d.redo != null) btn('Redo Aeva', 'Put Aeva\'s change back', () => { redoAeva(d); renderWork(); toast('Aeva\'s change is back.', 'ok', 2000); });
  btn('Copy', 'Copy the whole document', async () => { await navigator.clipboard.writeText(d.text); toast('Copied.', 'ok', 1500); });
  btn('Save to vault', 'Save it in the vault\'s Files › Work (encrypted)', async () => {
    const r = await pai.work('toVault', { name: d.name, text: d.text, folder: vaultFolderFor(d, 'Work') });
    if (r && r.ok) toast(`Saved in the vault: ${r.rel.replace(/^Files\//, '').replace(/\//g, ' › ')}`, 'ok', 4000);
    else toast((r && (r.message || r.error)) || 'It couldn\'t be saved.', 'error', 5000);
  });
  btn('Export…', 'Save a copy outside the vault, where you choose', async () => { const r = await pai.work('export', { name: d.name, text: d.text }); if (r && r.ok) toast(`Saved to ${r.path}`, 'ok', 4000); else if (r && r.error) toast(r.error, 'error'); });
  btn('Delete', 'Delete this document', () => {
    if (d.text.trim() && !confirm(`Delete “${d.name}”?`)) return;
    ws.docs = ws.docs.filter((x) => x !== d);
    ws.active = (projDocs().filter(inFolder).slice(-1)[0] || {}).id || null;
    saveWork(); renderWork();
  }, 'danger');
  body.append(head, actions);

  if (workView === 'preview' && d.lang === 'markdown') {
    const pv = el('div', 'work-preview bubble');
    pv.innerHTML = renderMarkdown(d.text);
    body.append(pv);
  } else if (workView === 'preview' && d.lang === 'svg') {
    // As an <img>: nothing in the SVG runs.
    const pv = el('div', 'work-preview svg-preview');
    const img = el('img');
    img.alt = d.name;
    img.src = PaiSvg.toDataUrl(d.text);
    img.onerror = () => pv.replaceChildren(el('p', 'work-empty', 'This SVG has a mistake and can\'t be drawn.'));
    pv.append(img);
    body.append(pv);
  } else if (workView === 'preview' && d.lang === 'html') {
    // Sandboxed, scripts off (the app's content policy applies too): only how the page looks.
    const f = document.createElement('iframe');
    f.className = 'work-preview';
    f.setAttribute('sandbox', '');
    f.srcdoc = d.text;
    body.append(f);
  } else {
    // A screen (drawn by the app): its description is what is edited; the drawing follows.
    const isScreen = d.spec != null && typeof PaiScreens !== 'undefined';
    const ta = el('textarea', `work-editor${isNote(d.lang) || isScreen ? ' note' : ' code'}`);
    ta.value = isScreen ? d.spec : d.text;
    ta.spellcheck = isNote(d.lang);
    ta.setAttribute('aria-label', isScreen ? `${d.name}: screen description` : d.name);
    ta.placeholder = isNote(d.lang) ? 'Write here…' : '// Code here…';
    ta.oninput = () => {
      if (isScreen) { d.spec = ta.value; const r = PaiScreens.render(ta.value); if (r.drawn) d.text = r.svg; } else d.text = ta.value;
      if (ownEdit(d)) renderActionsSoon();
      footer();
    };
    ta.onkeydown = (e) => {
      if (e.key === 'Tab' && !isNote(d.lang)) { // indent, not leave the box
        e.preventDefault();
        ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
        ta.dispatchEvent(new Event('input'));
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && d.lang === 'javascript') { e.preventDefault(); runDoc(d); }
    };
    ta.onkeyup = ta.onclick = () => footer();
    body.append(ta);
  }
  if (workOutput) {
    const out = el('pre', `work-output${workOutput.ok ? '' : ' bad'}`, workOutput.output);
    body.append(out);
  }
  const foot = el('div', 'work-foot');
  body.append(foot);
  const footer = () => {
    const ta = body.querySelector('textarea');
    const lines = d.text ? d.text.split('\n').length : 0;
    const words = (d.text.match(/\S+/g) || []).length;
    let pos = '';
    if (ta) { const before = ta.value.slice(0, ta.selectionStart).split('\n'); pos = ` · line ${before.length}, column ${before[before.length - 1].length + 1}`; }
    if (d.spec != null && !d.writing) { foot.textContent = `Screen description: one part per line; the app draws it in Design · Aeva can see this while the Work tab is open${d.byAeva ? ' · last written by Aeva' : ''}`; return; }
    foot.textContent = d.writing ? `Aeva is writing… ${lines} line${lines === 1 ? '' : 's'} so far`
      : `${lines} line${lines === 1 ? '' : 's'} · ${words} word${words === 1 ? '' : 's'}${pos} · Aeva can see this while the Work tab is open${d.byAeva ? ' · last written by Aeva' : ''}`;
  };
  footer();
}

// After the first keystroke following Aeva's change, the Undo button goes: redrawn once typing pauses.
let actionsTimer = null;
function renderActionsSoon() {
  clearTimeout(actionsTimer);
  actionsTimer = setTimeout(() => {
    const ta = $('#work-body textarea');
    const pos = ta ? [ta.selectionStart, ta.selectionEnd, ta.scrollTop] : null;
    const focused = ta && document.activeElement === ta;
    renderWork();
    const nt = $('#work-body textarea');
    if (nt && pos) { nt.scrollTop = pos[2]; if (focused) { nt.focus(); nt.setSelectionRange(pos[0], pos[1]); } }
  }, 400);
}
// Undo and Redo of Aeva's last change, with the screen description when there is one.
function undoAeva(d) {
  d.redo = d.text;
  d.redoSpec = d.spec != null ? d.spec : '';
  d.text = d.prev;
  d.prev = null;
  if (d.prevSpec != null) { if (d.prevSpec) d.spec = d.prevSpec; else delete d.spec; d.prevSpec = null; }
  saveWork();
}
function redoAeva(d) {
  d.prev = d.text;
  d.prevSpec = d.spec != null ? d.spec : '';
  d.text = d.redo;
  if (d.redoSpec) d.spec = d.redoSpec; else delete d.spec;
  d.redo = null;
  d.redoSpec = null;
  saveWork();
}
// The user typed: Undo Aeva would now throw their typing away too, so it is no longer offered.
function ownEdit(d) {
  d.updated = Date.now();
  d.byAeva = false;
  const had = d.prev != null || d.redo != null;
  d.prev = null; d.prevSpec = null; d.redo = null; d.redoSpec = null;
  saveWork();
  return had;
}

function focusEditor() { const ta = $('#work-body textarea'); if (ta) ta.focus(); }

async function runDoc(d) {
  const b = $('#work-body .work-run');
  if (b) { b.disabled = true; b.textContent = 'Running…'; }
  try { workOutput = await pai.work('run', d.text); } catch (err) { workOutput = { ok: false, output: err.message }; }
  if (!workOutput || workOutput.error) workOutput = { ok: false, output: (workOutput && workOutput.error) || 'It couldn\'t run.' };
  renderWork();
}

// Documents | Design inside Work
for (const b of document.querySelectorAll('#work-sub button')) b.onclick = () => setWorkSub(b.dataset.sub);
for (const b of document.querySelectorAll('#work-sub button')) b.classList.toggle('on', b.dataset.sub === workSub);

// Web | Work switch in the browser pane's toolbar
for (const b of document.querySelectorAll('#bw-modes button')) b.onclick = () => setWorkMode(b.dataset.mode === 'work');
// The vault unlocked or locked: its documents come or go.
pai.onState((s) => {
  const v = s && s.vault;
  if (!v) return;
  if (workLocked && v.unlocked) loadWork();
  else if (!workLocked && v.exists && !v.unlocked && workLoaded) { workLocked = true; ws = { v: 2, docs: [], active: null, projects: [], project: null, folders: [] }; workFolder = ''; renderWork(); }
});
setWorkMode(workMode);
loadWork();
