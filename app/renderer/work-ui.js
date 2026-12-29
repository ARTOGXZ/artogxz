'use strict';
/* global workCards, refreshWorkCards, pai, $, el, toast, renderMarkdown, PaiWorkTags, PaiSvg, PaiScreens, renderGit, gitDirty, gitSave, history, placeBrowserView, input, autoSize, send, current, askAeva */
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
let designGuides = 'off'; // 'off' | 'rulers' | 'grid' | 'layout': rulers and guides over the canvas
let designShowVersion = null; // index into the drawing's versions being looked at, or null for the current one
let workSearch = ''; // words searched for in every document of every project ('' = no search)
let docShowVersion = null; // the same for a text document in Documents
let workOutput = null; // { ok, output } of the last run
let workSaveTimer = null;
// The Work tab's extra styles: the Continue bar, search, Move to…, versions (work-extra.css).
if (!document.querySelector('link[href="work-extra.css"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'work-extra.css'; document.head.append(l); }

try {
  workMode = localStorage.getItem('aeva.workMode') === '1';
  workSub = localStorage.getItem('aeva.workSub') === 'design' ? 'design' : 'docs';
  const bgSaved = localStorage.getItem('aeva.designBg');
  if (['white', 'checker', 'dark'].includes(bgSaved)) designBg = bgSaved;
  if (localStorage.getItem('aeva.designZoom') === '1') designZoom = '1';
  const gSaved = localStorage.getItem('aeva.designGuides');
  if (['off', 'rulers', 'grid', 'layout'].includes(gSaved)) designGuides = gSaved;
} catch { /* storage off */ }
const remember = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } };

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
  workSaveTimer = setTimeout(() => { pai.work('save', ws).catch(() => {}); if (typeof refreshWorkCards === 'function') refreshWorkCards(); }, 600);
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
  if (typeof refreshWorkCards === 'function') refreshWorkCards();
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
  if (d.spec != null) {
    const check = typeof PaiScreens !== 'undefined' && PaiScreens.review ? PaiScreens.review(d.spec).map((x) => x.text) : [];
    return { name: docPath(d), lang: 'screen', text: d.spec, check, others, shown, design, ...proj };
  }
  const svgCheck = d.lang === 'svg' && design ? svgReview(d.text).map((x) => x.text) : [];
  const box = d.lang === 'svg' && design ? svgBox(d.text) : null;
  const guides = box ? guideLines(box, null).filter((l) => l.label).map((l) => `${l.label} at ${l.k === 'v' ? 'x' : 'y'} = ${Math.round(l.at * 10) / 10}`) : [];
  return { name: docPath(d), lang: d.lang, text: d.cutOff && d.cutRaw != null ? d.cutRaw : d.text, ...(d.git ? { git: true } : {}), ...(svgCheck.length ? { check: svgCheck } : {}), ...(box ? { canvas: { w: box.w, h: box.h, guides } } : {}), others, shown, design, ...proj };
}

// Answers have a length limit (Gemma on 16 GB: 1,500 tokens). A document Aeva was writing when her
// answer stopped is marked (cutOff, and cutRaw: the text as written, before an SVG was closed off
// to be shown); Continue asks her for the rest, which is joined on where it stopped.
function joinCut(raw, more) {
  let m = String(more || '').replace(/^\r?\n/, '');
  // She often starts again from the last whole line: what is already there isn't doubled.
  const last = raw.slice(raw.lastIndexOf('\n') + 1);
  if (last.trim() && m.startsWith(last)) m = m.slice(last.length);
  else if (last.trim() && m.startsWith(last.trim())) m = m.slice(last.trim().length);
  return raw + m;
}
// The design check of a screen (screens.js review): what a designer following Apple's guidelines
// would point out, with a button that asks Aeva to fix it.
function designCheck(d) {
  const found = d.spec != null ? PaiScreens.review(d.spec) : svgReview(d.text);
  if (!found.length) return null; // nothing to fix: the line at the bottom says so
  const box = el('div', 'design-check');
  box.id = 'design-check';
  box.setAttribute('role', 'status');
  box.append(el('b', null, `Design check: ${found.length} thing${found.length === 1 ? '' : 's'} to improve`));
  const ul = el('ul');
  for (const f of found) ul.append(el('li', null, f.text));
  const fix = el('button', 'btn small', 'Ask Aeva to fix these');
  fix.type = 'button';
  fix.onclick = () => {
    if (typeof send !== 'function') return;
    if (typeof current !== 'undefined' && current) { toast('Wait for Aeva to finish first.', 'warn', 3000); return; }
    input.value = `Improve the ${d.spec != null ? 'screen' : 'design'} "${docPath(d)}" in the Work tab: fix what the design check found, and keep everything else.`;
    send();
  };
  box.append(ul, fix);
  return box;
}

// The drawing's size from its viewBox (or width and height).
function svgBox(svg) {
  const vb = (String(svg).match(/<svg\b[^>]*\bviewBox\s*=\s*["']\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)/i) || []).slice(1).map(Number);
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { x: vb[0], y: vb[1], w: vb[2], h: vb[3], viewBox: true };
  const w = Number((String(svg).match(/<svg\b[^>]*\bwidth\s*=\s*["']([\d.]+)/i) || [])[1]);
  const h = Number((String(svg).match(/<svg\b[^>]*\bheight\s*=\s*["']([\d.]+)/i) || [])[1]);
  return w > 0 && h > 0 ? { x: 0, y: 0, w, h, viewBox: false } : null;
}
// Guide lines for a drawing, in its own units: margins, columns, safe areas for screens; the
// center, thirds, optical center and clear space for other drawings. [{ k: 'v'|'h', at, label }]
function guideLines(box, spec) {
  const { x, y, w, h } = box;
  const out = [];
  const v = (at, label, kind = 'guide') => out.push({ k: 'v', at: x + at, label, kind });
  const hz = (at, label, kind = 'guide') => out.push({ k: 'h', at: y + at, label, kind });
  if (spec != null && typeof PaiScreens !== 'undefined') {
    const dn = ((spec.match(/^\s*device\s*:\s*(\w+)/im) || [])[1] || 'iphone').toLowerCase();
    const dev = PaiScreens.DEVICES[dn] || PaiScreens.DEVICES.iphone;
    if (dn === 'web') {
      const c = Math.min(dev.col, w - 2 * dev.m);
      const x0 = (w - c) / 2;
      const g = 24;
      const cw = (c - g * 11) / 12;
      for (let i = 0; i < 12; i++) out.push({ k: 'col', at: x + x0 + i * (cw + g), size: cw, kind: 'column' });
      v(x0, `content ${Math.round(c)}`, 'margin'); v(x0 + c, '', 'margin');
    } else {
      v(dev.m, `margin ${dev.m}`, 'margin'); v(w - dev.m, '', 'margin');
      if (dev.status) hz(dev.status, `safe area ${dev.status}`, 'safe');
      if (dev.home) hz(h - dev.home, `safe area ${dev.home}`, 'safe');
      if (dn === 'iphone') hz(h * 0.5, 'thumb zone below', 'guide');
    }
    v(w / 2, 'center');
    return out;
  }
  const clear = Math.round(Math.min(w, h) * 0.094); // 48 on a 512 mark
  v(clear, `clear space ${clear}`, 'margin'); v(w - clear, '', 'margin'); hz(clear, '', 'margin'); hz(h - clear, '', 'margin');
  v(w / 2, 'center'); hz(h / 2, 'center');
  v(w / 3, 'third', 'third'); v(2 * w / 3, '', 'third'); hz(h / 3, 'third', 'third'); hz(2 * h / 3, '', 'third');
  hz(h * 0.47, 'optical center', 'optical');
  return out;
}
// The drawing with rulers (and the grid or layout guides) around and over it, as one SVG, so
// they line up at any zoom. mode: 'rulers' | 'grid' | 'layout'.
function guidedSvg(svg, mode, spec) {
  const box = svgBox(svg);
  if (!box) return '';
  let inner;
  try {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const root = doc.documentElement;
    if (!root || root.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) return '';
    root.setAttribute('x', box.x); root.setAttribute('y', box.y); root.setAttribute('width', box.w); root.setAttribute('height', box.h);
    if (!box.viewBox) root.setAttribute('viewBox', `0 0 ${box.w} ${box.h}`);
    inner = new XMLSerializer().serializeToString(root);
  } catch { return ''; }
  const { x, y, w, h } = box;
  const big = Math.max(w, h);
  const R = Math.round(big * 0.045); // ruler width
  const fs = Math.max(4, R * 0.42);
  const sw = big / 900; // a hairline at fit size
  const nice = [1, 2, 4, 5, 8, 10, 16, 20, 25, 32, 40, 50, 64, 100, 128, 200, 250, 256, 500, 512, 1000, 2000];
  const step = nice.find((n) => big / n <= 12) || 5000;
  const minor = step / (step % 8 === 0 ? 8 : step % 5 === 0 ? 5 : 4);
  const parts = [];
  if (mode === 'grid') {
    let g = 8;
    while (big / g > 120) g *= 2;
    const lines = [];
    for (let i = Math.ceil(x / g) * g; i <= x + w; i += g) lines.push(`M${i} ${y}V${y + h}`);
    for (let j = Math.ceil(y / g) * g; j <= y + h; j += g) lines.push(`M${x} ${j}H${x + w}`);
    parts.push(`<path d="${lines.join('')}" stroke="#00A3FF" stroke-opacity="0.22" stroke-width="${sw}" fill="none"/>`);
    parts.push(`<text x="${x + w - fs * 0.4}" y="${y + h - fs * 0.5}" font-size="${fs}" fill="#00A3FF" text-anchor="end" font-family="system-ui, sans-serif">grid ${g}</text>`);
  }
  if (mode === 'layout') {
    const col = { guide: '#FF2D95', margin: '#FF2D95', safe: '#FF9500', third: '#AF52DE', optical: '#34C759', column: '#FF2D95' };
    for (const l of guideLines(box, spec)) {
      if (l.k === 'col') { parts.push(`<rect x="${l.at}" y="${y}" width="${l.size}" height="${h}" fill="#FF2D95" fill-opacity="0.07"/>`); continue; }
      const c = col[l.kind] || '#FF2D95';
      const dash = l.kind === 'third' || l.kind === 'optical' ? ` stroke-dasharray="${sw * 8} ${sw * 6}"` : '';
      parts.push(l.k === 'v' ? `<line x1="${l.at}" y1="${y}" x2="${l.at}" y2="${y + h}" stroke="${c}" stroke-width="${sw * 1.5}"${dash}/>` : `<line x1="${x}" y1="${l.at}" x2="${x + w}" y2="${l.at}" stroke="${c}" stroke-width="${sw * 1.5}"${dash}/>`);
      if (l.label) parts.push(`<text x="${l.k === 'v' ? l.at + fs * 0.3 : x + fs * 0.3}" y="${l.k === 'v' ? y + fs * 1.2 : l.at - fs * 0.3}" font-size="${fs * 0.85}" fill="${c}" font-family="system-ui, sans-serif">${l.label}</text>`);
    }
  }
  // Rulers: top and left, numbered in the drawing's own units.
  const ticks = [];
  const labels = [];
  for (let i = Math.ceil(x / minor) * minor; i <= x + w + 1e-6; i += minor) {
    const major = Math.abs(i / step - Math.round(i / step)) < 1e-6;
    ticks.push(`M${i} ${y - (major ? R * 0.6 : R * 0.25)}V${y}`);
    if (major) labels.push(`<text x="${i + fs * 0.2}" y="${y - R * 0.55}" font-size="${fs}">${Math.round(i)}</text>`);
  }
  for (let j = Math.ceil(y / minor) * minor; j <= y + h + 1e-6; j += minor) {
    const major = Math.abs(j / step - Math.round(j / step)) < 1e-6;
    ticks.push(`M${x - (major ? R * 0.6 : R * 0.25)} ${j}H${x}`);
    if (major) labels.push(`<text x="${x - R * 0.55}" y="${j + fs * 0.2}" font-size="${fs}" transform="rotate(-90 ${x - R * 0.55} ${j + fs * 0.2})" text-anchor="end">${Math.round(j)}</text>`);
  }
  const rulers = `<g id="rulers"><rect x="${x - R}" y="${y - R}" width="${w + R}" height="${R}" fill="#F2F2F7"/><rect x="${x - R}" y="${y}" width="${R}" height="${h}" fill="#F2F2F7"/>`
    + `<path d="${ticks.join('')}" stroke="#6C6C70" stroke-width="${sw}"/><g fill="#6C6C70" font-family="system-ui, sans-serif">${labels.join('')}</g>`
    + `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#C6C6C8" stroke-width="${sw}"/></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x - R} ${y - R} ${w + R} ${h + R}" width="${w + R}" height="${h + R}">${inner}<g id="guides">${parts.join('')}</g>${rulers}</svg>`;
}
// The design check of a drawing that is not a screen (a logo, icon, poster): what a designer
// would point out, from its code. [{ rule, text }]
function svgReview(svg) {
  const out = [];
  const add = (rule, text) => out.push({ rule, text });
  const box = svgBox(svg);
  if (!box) { add('size', 'No viewBox: give the drawing viewBox="0 0 W H" with width and height, so it scales and can be measured.'); return out; }
  let doc;
  try { doc = new DOMParser().parseFromString(svg, 'image/svg+xml'); if (doc.querySelector('parsererror')) return out; } catch { return out; }
  const { x, y, w, h } = box;
  const nums = [];
  const outside = [];
  for (const e of doc.querySelectorAll('rect, circle, ellipse, line, text, image, use')) {
    const n = (a) => (e.hasAttribute(a) ? Number(e.getAttribute(a)) : null);
    for (const a of ['x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2']) { const v2 = n(a); if (v2 != null && Number.isFinite(v2)) nums.push(v2); }
    if (e.closest('defs, clipPath, mask, pattern, symbol') || e.closest('[transform]')) continue;
    const r = n('r') || 0;
    const ex = n('x') != null ? n('x') : n('cx') != null ? n('cx') - r : n('x1');
    const ey = n('y') != null ? n('y') : n('cy') != null ? n('cy') - r : n('y1');
    const ew = n('width') || (r ? 2 * r : 0);
    const eh = n('height') || (r ? 2 * r : 0);
    if (ex == null || ey == null) continue;
    if (ex + ew < x - 1 || ey + eh < y - 1 || ex > x + w + 1 || ey > y + h + 1 || ex < x - w * 0.02 || ey < y - h * 0.02 || ex + ew > x + w * 1.02 || ey + eh > y + h * 1.02) outside.push(e.getAttribute('id') || e.nodeName);
  }
  const off = nums.filter((v2) => Math.abs(v2 * 2 - Math.round(v2 * 2)) > 1e-6 || (Math.round(v2) % 4 !== 0 && Math.abs(v2) > 4)).length;
  if (nums.length >= 6 && off / nums.length > 0.4) add('grid', `${off} of ${nums.length} positions and sizes are off the 4-point grid: round them to multiples of 4 or 8 (16 on a 512 logo), so edges line up.`);
  if (outside.length) add('canvas', `${outside.length} part${outside.length === 1 ? '' : 's'} (${[...new Set(outside)].slice(0, 3).join(', ')}) reach${outside.length === 1 ? 'es' : ''} outside the canvas (viewBox ${w} × ${h}): move or shrink them inside.`);
  const colors = new Set((svg.match(/(?:fill|stroke|stop-color)\s*[=:]\s*["']?\s*(#[0-9a-f]{3,8}|rgb[a]?\([^)]*\)|[a-z]{3,20})/gi) || []).map((m) => m.replace(/^.*[=:]\s*["']?\s*/, '').toLowerCase()).filter((c) => !['none', 'transparent', 'currentcolor', 'url', 'inherit'].includes(c)));
  if (colors.size > 6) add('color', `${colors.size} different colors: keep one accent, its tints and shades, and neutrals (a logo 2 colors at most).`);
  const fonts = new Set((svg.match(/font-family\s*[=:]\s*["']?([^"';>]+)/gi) || []).map((m) => m.replace(/^font-family\s*[=:]\s*["']?/i, '').trim()));
  const outsideFonts = [...fonts].filter((f) => !/(system-ui|-apple-system|sans-serif|serif|monospace|georgia|helvetica|arial|sf pro|new york|menlo|courier)/i.test(f));
  if (outsideFonts.length) add('font', `The font ${outsideFonts[0]} may not be on this computer: use system-ui, sans-serif (or Georgia, serif) so it draws as meant.`);
  if (/<image\b[^>]*href\s*=\s*["']https?:/i.test(svg)) add('image', 'A picture from the internet won\'t show (drawings can\'t load outside files): draw it or describe it.');
  if (/<(filter|feGaussianBlur|feDropShadow)\b/i.test(svg) && Math.abs(w - h) < 1) add('effects', 'Filters and shadows blur when small: a logo or icon should work as flat shapes.');
  return out.slice(0, 6);
}

function cutBar(d) {
  const bar = el('div', 'work-cut');
  bar.setAttribute('role', 'status');
  bar.append(el('span', null, `Aeva's answer stopped before the end of this ${d.lang === 'svg' ? 'design' : 'document'} (answers have a length limit). Continue asks her to write the rest.`));
  const go = el('button', 'btn small', 'Continue');
  go.type = 'button';
  go.onclick = () => continueDoc(d);
  const no = el('button', 'btn ghost small', 'Dismiss');
  no.type = 'button';
  no.title = 'Keep it as it is';
  no.onclick = () => { delete d.cutOff; delete d.cutRaw; saveWork(); renderWork(); };
  bar.append(go, no);
  return bar;
}
function continueDoc(d) {
  if (typeof send !== 'function') return;
  if (typeof current !== 'undefined' && current) { toast('Wait for Aeva to finish, then press Continue.', 'warn', 3000); return; }
  ws.active = d.id;
  designShowVersion = null;
  const isScreen = d.spec != null;
  const raw = isScreen ? d.spec : (d.cutRaw != null ? d.cutRaw : d.text);
  const tail = isScreen ? raw.trim().split('\n').slice(-2).join('\n') : raw.slice(-160);
  input.value = `Continue "${docPath(d)}" in the Work tab from exactly where it stopped. Write only the rest, in <work_doc name="${docPath(d)}"${isScreen ? ' lang="screen"' : ''} mode="append">…</work_doc>, starting right after its last characters:\n${tail}\nDon't repeat what is already there${d.lang === 'svg' && !isScreen ? '. It is SVG code, not a screen description: continue the SVG code and end it with </svg>' : ''}.`;
  send();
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
  if (screenItem(p, d)) {
    // Drawn as the lines come, once there is something to draw (added to the description for append).
    const sb = workLive.spec[d.id];
    const full = p.mode === 'append' && sb ? `${sb.replace(/\s+$/, '')}\n${p.text}` : p.text;
    if (PaiScreens.render(full).drawn) drawScreen(d, full);
  } else {
    d.text = p.mode === 'append' && d.cutOff && d.cutRaw != null ? joinCut(d.cutRaw, p.text)
      : p.mode === 'append' && base ? `${base.replace(/\s+$/, '')}\n\n${p.text}` : p.text;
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
  // The last words of a tag still open when the answer ended: in before it is marked cut off
  // (streaming only shows what had arrived at the last screen refresh, which for a quick answer can
  // be none of it).
  if ((!workLive || workLive.key === key) && PaiWorkTags.partial(text)) workStream(text, key);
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
        d.cutOff = Date.now();
        d.cutRaw = d.spec != null ? null : d.text;
        if (d.spec == null) d.text = PaiSvg && PaiSvg.repair ? (PaiSvg.repair(d.text) || d.text) : d.text;
        toast(`Aeva's answer stopped before the end of "${d.name}": what she drew so far is shown. Continue, in the Work tab, asks for the rest.`, 'warn', 7000);
      } else if (!finished && d.text !== base && d.text.trim()) {
        d.cutOff = Date.now();
        d.cutRaw = d.text;
        toast(`Aeva's answer stopped before the end of "${d.name}". Continue, in the Work tab, asks for the rest.`, 'warn', 7000);
      }
      if (d.text !== base) d.prev = base;
    }
  }
  if (!items.length) { if (live) { saveWork(); renderWork(); } return []; }
  if (workLocked) { toast('Unlock the vault to let Aeva write in the Work tab.', 'warn', 5000); return []; }
  const done = [];
  for (const it of items) {
    const askedName = it.name;
    projectFor(it);
    if (it.lang === 'screen' && typeof PaiScreens !== 'undefined') it.name = screenName(it.name);
    let d = findDoc(it.name);
    if (!d && it.mode === 'edit') { toast(`There is no document called "${it.name}" in the Work tab, so Aeva's changes to it were left out.`, 'warn', 5000); continue; }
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
      if (before && before.trim() && d.lang === 'svg') keepVersion(d, before, specBefore, 'before Aeva');
      d.prev = before;
      d.prevSpec = specBefore;
      drawScreen(d, spec);
      delete d.cutOff; delete d.cutRaw;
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
    } else if (it.mode === 'append' && d.cutOff && d.cutRaw != null) {
      // The rest of a document whose answer stopped: joined on where it stopped.
      d.prev = before;
      d.text = d.lang === 'svg' && /^\s*<svg\b/i.test(it.text) ? it.text : joinCut(d.cutRaw, it.text);
    } else {
      d.prev = before;
      d.text = it.mode === 'append' && before ? `${before.replace(/\s+$/, '')}\n\n${it.text}` : it.text;
      // Drawn by hand now: the screen description no longer matches (Undo brings it back).
      if (d.spec != null) { d.prevSpec = d.spec; delete d.spec; }
    }
    if (it.lang) d.lang = langOf(d.name, it.lang);
    delete d.cutOff; delete d.cutRaw;
    // Still not the whole drawing (Continue was cut off too): closed to be shown, Continue again.
    if (d.lang === 'svg' && /<svg\b/i.test(d.text) && !/<\/svg>\s*$/i.test(d.text)) { d.cutOff = Date.now(); d.cutRaw = d.text; d.text = PaiSvg.repair(d.text) || d.text; }
    // A drawing the app took out of the chat, cut off there: it can be continued too.
    if (adoptCut.has(askedName)) { d.cutOff = Date.now(); d.cutRaw = adoptCut.get(askedName); }
    // A drawing keeps its earlier versions (Design shows them to compare and go back to).
    if (before && before.trim() && before !== d.text) keepVersion(d, before, d.lang === 'svg' ? d.prevSpec : null, 'before Aeva');
    d.updated = Date.now();
    d.byAeva = true;
    d.redo = null; d.redoSpec = null;
    delete d.liveNew;
    ws.active = d.id;
    done.push(d.name);
  }
  // A document only started while streaming, never finished (the answer stopped): kept as it got.
  for (const d of ws.docs) delete d.liveNew;
  adoptCut.clear();
  workOutput = null;
  workView = 'edit';
  // The document shown is the one just written: a drawing in Design, text in Documents.
  const shownDoc = activeDoc();
  if (shownDoc && done.length) setWorkSub(shownDoc.lang === 'svg' ? 'design' : 'docs', false);
  saveWork();
  openWork();
  return done;
}

// Writing, designing and planning belong in the Work tab. When an answer still has a drawing (SVG)
// or a long code block in the chat, it becomes a work_doc tag here, so workApply puts it in the
// Work tab and the chat shows a short line. Short snippets stay in the chat (with "→ Work").
const ADOPT_LINES = 15;
const adoptCut = new Map(); // name -> the drawing as Aeva wrote it, when it was cut off in the chat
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
      const fixed = typeof PaiSvg !== 'undefined' && PaiSvg.repair ? PaiSvg.repair(svgText.replace(/\s*…\s*$/, '')) : '';
      if (!fixed) return m;
      toast('Aeva\'s drawing was cut off at the answer\'s length limit: what she drew so far is in the Work tab, where Continue asks for the rest.', 'warn', 7000);
      const target = svgTarget();
      adoptCut.set(target, svgText.replace(/```\s*$/, '').replace(/\s*…\s*$/, '')); // the chat's "…" for a stopped answer isn't part of it
      return tag(target, 'svg', fixed);
    });
  }
  return n ? out : t;
}

// Each code block in an answer gets "→ Work": into the Work tab as a new document.
function workDecorate(bubble) {
  if (!bubble) return;
  if (typeof workCards === 'function') workCards(bubble); // "Wrote …" becomes a card (ui-extras.js)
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

// Earlier versions of a document (Aeva's changes, and the ones the user saves): at most 20, and
// for long documents fewer, so the Work file stays small.
const VERSION_CHARS = 1000000;
function keepVersion(d, text, spec, by) {
  if (!text || !text.trim()) return;
  const last = (d.versions || [])[(d.versions || []).length - 1];
  if (last && last.text === text) return;
  const v = { text, at: Date.now(), by };
  if (spec) v.spec = spec;
  let list = [...(d.versions || []), v].slice(-20);
  while (list.length > 1 && list.reduce((n, x) => n + x.text.length + (x.spec || '').length, 0) > VERSION_CHARS) list = list.slice(1);
  d.versions = list;
}

// "Move to…": another folder of this project, or another project (its top level). A name already
// taken there gets a number, as for a new document.
function moveDoc(d, to) {
  const [kind, val] = [to.slice(0, 2), to.slice(2)];
  const project = kind === 'p:' ? (val || null) : (d.project || null);
  const folder = kind === 'f:' ? val : '';
  const taken = new Set(ws.docs.filter((x) => x !== d && (x.project || null) === project && (x.folder || '') === folder).map((x) => x.name.toLowerCase()));
  let name = d.name;
  if (taken.has(name.toLowerCase())) {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 2; ; i++) if (!taken.has(`${base} ${i}${ext}`.toLowerCase())) { name = `${base} ${i}${ext}`; break; }
  }
  d.name = name;
  if (project) d.project = project; else delete d.project;
  if (folder) d.folder = folder; else delete d.folder;
  d.updated = Date.now();
  saveWork();
  const where = kind === 'p:' ? `the project ${((ws.projects || []).find((p) => p.id === project) || { name: 'General' }).name}` : folder ? `the folder ${folder}` : 'the top of this project';
  toast(`Moved “${d.name}” to ${where}.`, 'ok', 3000);
}
function moveSelect(d, render) {
  const sel = el('select', 'work-lang work-move');
  sel.setAttribute('aria-label', 'Move to');
  sel.title = 'Move this to another folder or project';
  const opt = (v, t, dis = false) => { const o = el('option', null, t); o.value = v; o.disabled = dis; sel.append(o); };
  opt('', 'Move to…');
  const here = d.folder || '';
  if (here) opt('f:', 'Top of this project');
  for (const fo of projFolders()) if (fo !== here) opt(`f:${fo}`, `📁 ${fo}`);
  const others = [{ id: '', name: 'General' }, ...(ws.projects || [])].filter((p) => (p.id || null) !== (d.project || null));
  for (const p of others) opt(`p:${p.id}`, `Project: ${p.name}`);
  sel.value = '';
  sel.onchange = () => { if (!sel.value) return; moveDoc(d, sel.value); render(); };
  return sel;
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

// One tab of a switch (Web | Work, Documents | Design) is on: shown, and said by a screen reader.
function markTabs(list, isOn) {
  for (const b of document.querySelectorAll(`${list} button`)) {
    const on = isOn(b);
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
}

// The "…" button with the less used actions. item() adds one; add() puts any control in it.
const MORE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18" cy="12" r="1.4"/></svg>';
function closeMenus(except) {
  for (const m of document.querySelectorAll('.work-menu:not([hidden])')) {
    if (m === except) continue;
    m.hidden = true;
    m.previousElementSibling.setAttribute('aria-expanded', 'false');
  }
}
document.addEventListener('pointerdown', (e) => { if (!(e.target instanceof Element) || !e.target.closest('.work-more')) closeMenus(); }, true);
function moreMenu(label, side = '') {
  const wrap = el('div', `work-more ${side}`.trim());
  const b = el('button', 'work-more-btn');
  b.type = 'button';
  b.innerHTML = MORE_ICON;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.setAttribute('aria-expanded', 'false');
  const menu = el('div', 'work-menu');
  menu.hidden = true;
  const stops = () => [...menu.querySelectorAll('button, select')];
  b.onclick = (e) => {
    closeMenus(menu);
    menu.hidden = !menu.hidden;
    b.setAttribute('aria-expanded', String(!menu.hidden));
    if (!menu.hidden && e.detail === 0 && stops()[0]) stops()[0].focus(); // opened with the keyboard
  };
  wrap.onkeydown = (e) => {
    if (menu.hidden) return;
    if (e.key === 'Escape') { e.stopPropagation(); closeMenus(); b.focus(); return; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.tagName !== 'SELECT') {
      e.preventDefault();
      const all = stops();
      const i = all.indexOf(document.activeElement);
      all[i < 0 ? (e.key === 'ArrowDown' ? 0 : all.length - 1) : (i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
    }
  };
  wrap.append(b, menu);
  return {
    wrap,
    add: (node) => menu.append(node),
    item: (text, title, fn, cls = '') => {
      const x = el('button', cls, text);
      x.type = 'button';
      x.title = title;
      x.onclick = () => { closeMenus(); b.focus(); fn(); };
      menu.append(x);
      return x;
    },
  };
}

// Nothing open yet: what this space is for, and ways to begin.
function emptyState(title, text, buttons, asks) {
  const box = el('div', 'work-start');
  box.append(el('b', null, title), el('p', 'work-empty', text));
  const row = el('div', 'work-start-row');
  for (const [label, fn, main] of buttons) { const b = el('button', `btn${main ? '' : ' ghost'}`, label); b.type = 'button'; b.onclick = fn; row.append(b); }
  const ideas = el('div', 'work-start-asks');
  for (const q of asks) { const b = el('button', 'work-ask', q); b.type = 'button'; b.title = 'Put this in the message box'; b.onclick = () => askAeva(q); ideas.append(b); }
  box.append(row, el('span', 'work-start-or', 'or ask Aeva'), ideas);
  return box;
}
// The list of open documents scrolls; the one shown is kept in view.
function showActiveTab(strip) { const on = strip.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }

async function openWork() {
  setWorkMode(true);
  if (!document.body.classList.contains('browser-open')) await pai.browserToggle(true);
  renderWork();
}

function setWorkMode(on) {
  workMode = Boolean(on);
  try { localStorage.setItem('aeva.workMode', workMode ? '1' : '0'); } catch { /* storage off */ }
  document.body.classList.toggle('work-mode', workMode);
  markTabs('#bw-modes', (b) => (b.dataset.mode === 'work') === workMode);
  $('#work-pane').hidden = !workMode;
  // The web page is a separate view over #browser-view: hidden (no room) while Work is shown.
  if (workMode) pai.browserBounds({ x: 0, y: 0, width: 0, height: 0 });
  else requestAnimationFrame(() => { if (typeof placeBrowserView === 'function') placeBrowserView(); });
  if (workMode) renderWork();
}

function setWorkSub(sub, render = true) {
  workSub = sub === 'design' ? 'design' : 'docs';
  try { localStorage.setItem('aeva.workSub', workSub); } catch { /* storage off */ }
  markTabs('#work-sub', (b) => b.dataset.sub === workSub);
  if (workSub === 'design') { const d = activeDoc(); if (!d || d.lang !== 'svg') { const s = projDocs().filter((x) => x.lang === 'svg').pop(); if (s) ws.active = s.id; } }
  designShowVersion = null;
  if (render) renderWork();
}

// A PNG of a drawing at twice its size (at most 4,096 pixels a side), on the background shown
// (none for Transparent). A data: URL.
async function svgToPng(svg, bg) {
  const img = new Image();
  img.src = PaiSvg.toDataUrl(svg);
  await img.decode();
  const w0 = img.naturalWidth || 512;
  const h0 = img.naturalHeight || 512;
  const k = Math.min(2, 4096 / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * k));
  c.height = Math.max(1, Math.round(h0 * k));
  const g = c.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); }
  g.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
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
  const tabStrip = el('div', 'work-tabs');
  tabs.append(tabStrip);
  for (const d of drawings) {
    const t = el('button', `work-tab design-thumb${d.id === (activeDoc() || {}).id ? ' on' : ''}`);
    t.type = 'button';
    t.title = d.name;
    const im = el('img');
    im.alt = '';
    im.src = PaiSvg.toDataUrl(closeSvg(d.text) || BLANK_SVG);
    t.append(im, el('span', null, d.name.replace(/\.svg$/i, '')));
    t.onclick = () => { ws.active = d.id; designShowVersion = null; saveWork(); renderWork(); };
    if (t.classList.contains('on')) t.setAttribute('aria-current', 'true');
    tabStrip.append(t);
  }
  showActiveTab(tabStrip);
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
    body.append(emptyState('Design here', 'Logos, icons, screens, diagrams and illustrations. Aeva draws them here, and earlier versions are kept.', [['New design', () => add.click(), true], ['Add an SVG…', () => file.click()]], ['Design a logo for a bakery', 'Design a sign-in screen for a phone app']));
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
  bg.onchange = () => { designBg = bg.value; remember('aeva.designBg', designBg); renderWork(); };
  const zoom = el('select', 'work-lang');
  zoom.setAttribute('aria-label', 'Size');
  for (const [v, t] of [['fit', 'Fit'], ['1', 'Actual size']]) { const o = el('option', null, t); o.value = v; zoom.append(o); }
  zoom.value = designZoom;
  zoom.onchange = () => { designZoom = zoom.value; remember('aeva.designZoom', designZoom); renderWork(); };
  const guidesSel = el('select', 'work-lang');
  guidesSel.setAttribute('aria-label', 'Rulers and guides');
  guidesSel.title = 'Rulers along the edges, the 8-point grid, or layout guides (margins, columns, safe areas, center and thirds)';
  for (const [v, t] of [['off', 'No guides'], ['rulers', 'Rulers'], ['grid', 'Rulers + grid'], ['layout', 'Rulers + layout']]) { const o = el('option', null, t); o.value = v; guidesSel.append(o); }
  guidesSel.value = designGuides;
  guidesSel.onchange = () => { designGuides = guidesSel.value; remember('aeva.designGuides', designGuides); renderWork(); };
  head.append(name, bg, zoom, guidesSel);
  const move = moveSelect(d, () => { const next = projDocs().filter((x) => x.lang === 'svg').pop(); ws.active = next ? next.id : null; renderWork(); });
  const more = moreMenu('More actions for this design');

  const actions = el('div', 'work-actions');
  const btn = (label, title, fn, cls = '') => { const b = el('button', `btn ghost ${cls}`.trim(), label); b.type = 'button'; b.title = title; b.onclick = fn; actions.append(b); return b; };
  btn('Ask Aeva', 'Ask for a change to this design', () => {
    if (!input.value.trim()) input.value = 'Improve this design: ';
    if (typeof autoSize === 'function') autoSize();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
  if (viewing) btn('Use this version', 'Go back to this version (the current one is kept as a version too)', () => {
    keepVersion(d, d.text, d.spec, 'before going back');
    d.prev = d.text;
    d.prevSpec = d.spec != null ? d.spec : '';
    d.text = viewing.text;
    if (viewing.spec != null) d.spec = viewing.spec; else delete d.spec;
    designShowVersion = null;
    saveWork(); renderWork();
    toast('That version is the design again.', 'ok', 2000);
  });
  more.item('Code', 'See and edit the SVG code', () => { setWorkSub('docs', false); workView = 'edit'; renderWork(); });
  more.item('Save to vault', 'Save it in the vault\'s Files › Drawings (encrypted)', async () => {
    const r = await pai.work('toVault', { name: d.name, text: shownText, folder: vaultFolderFor(d, 'Drawings') });
    if (r && r.ok) toast(`Saved in the vault: ${r.rel.replace(/^Files\//, '').replace(/\//g, ' › ')}`, 'ok', 4000);
    else toast((r && (r.message || r.error)) || 'It couldn\'t be saved.', 'error', 5000);
  });
  more.item('Export…', 'Save the SVG where you choose', async () => { const r = await pai.work('export', { name: d.name, text: shownText }); if (r && r.ok) toast(`Saved to ${r.path}`, 'ok', 4000); });
  more.item('PNG…', 'Save it as a picture (PNG, twice the size for sharp screens) where you choose', async () => {
    try {
      const png = await svgToPng(closeSvg(shownText) || shownText, designBg === 'dark' ? '#1c1c1e' : designBg === 'white' ? '#ffffff' : null);
      const r = await pai.work('export', { name: d.name.replace(/\.svg$/i, '.png'), base64: png.split(',')[1] });
      if (r && r.ok) toast(`Saved to ${r.path}`, 'ok', 4000); else if (r && r.error) toast(r.error, 'error');
    } catch { toast('This drawing couldn\'t be turned into a picture.', 'error', 4000); }
  });
  more.add(move);
  more.item('Delete', 'Delete this design', () => {
    if (!confirm(`Delete “${d.name}” and its versions?`)) return;
    ws.docs = ws.docs.filter((x) => x !== d);
    const next = projDocs().filter((x) => x.lang === 'svg').pop();
    ws.active = next ? next.id : (ws.docs[0] || {}).id || null;
    saveWork(); renderWork();
  }, 'danger');
  actions.append(more.wrap);
  head.append(actions);
  body.append(head);
  if (d.cutOff && !viewing) body.append(cutBar(d));

  // The canvas: the drawing as a picture (an <img>, so nothing in it runs).
  const canvas = el('div', `design-canvas bg-${designBg}${designZoom === 'fit' ? ' fit' : ''}`);
  canvas.id = 'design-canvas';
  const img = el('img');
  img.alt = d.name;
  const t = closeSvg(shownText);
  const withGuides = designGuides !== 'off' && t ? guidedSvg(t, designGuides, d.spec != null ? d.spec : null) : '';
  img.src = PaiSvg.toDataUrl(withGuides || t || BLANK_SVG);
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
  const checks = !viewing && !d.writing && Boolean(d.spec != null ? typeof PaiScreens !== 'undefined' && PaiScreens.review : d.text);
  const check = checks ? designCheck(d) : null;
  if (check) body.append(check);
  const foot = el('div', 'work-foot');
  foot.id = 'design-foot';
  const size = (shownText.match(/viewBox="([^"]+)"/) || [])[1];
  foot.textContent = d.writing ? 'Aeva is drawing…' : viewing ? `Version ${designShowVersion + 1} of ${versions.length + 1} · "Use this version" to go back to it` : `${versions.length + 1} version${versions.length ? 's' : ''}${size ? ` · viewBox ${size}` : ''} · Aeva can see this design while Design is open`;
  if (checks && !check) foot.textContent = `✓ Design check: nothing to fix · ${foot.textContent}`;
  body.append(foot);
}

// Search: every document of every project, by name and text. Results replace the document.
function searchDocs(q) {
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const d of ws.docs) {
    const body = d.spec != null ? d.spec : d.lang === 'svg' ? (d.text.match(/>([^<]+)</g) || []).map((x) => x.slice(1, -1)).join(' ') : d.text;
    const hay = `${d.name}\n${body}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const at = body.toLowerCase().indexOf(words[0]);
    const snip = at < 0 ? '' : `${at > 50 ? '…' : ''}${body.slice(Math.max(0, at - 50), at + 90).replace(/\s+/g, ' ')}`;
    const score = (d.name.toLowerCase().includes(words[0]) ? 2 : 0) + (d.project === ws.project ? 1 : 0);
    out.push({ d, snip, score });
  }
  return out.sort((a, b) => b.score - a.score || (b.d.updated || 0) - (a.d.updated || 0)).slice(0, 50);
}
// Text with the searched words marked (built from text nodes, so nothing in a document runs).
function markWords(text, words) {
  const span = el('span', 'snip');
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  for (const part of String(text).split(re)) {
    if (!part) continue;
    if (words.some((w) => w === part.toLowerCase())) span.append(el('mark', null, part)); else span.append(document.createTextNode(part));
  }
  return span;
}
function renderSearch() {
  docsHome();
  const body = $('#work-body');
  const tabs = $('#work-docs');
  if (!body || !tabs) return;
  tabs.replaceChildren();
  body.replaceChildren();
  const words = workSearch.toLowerCase().split(/\s+/).filter(Boolean);
  const found = searchDocs(workSearch);
  const head = el('p', 'work-foot', found.length ? `${found.length === 50 ? 'The first 50' : found.length} document${found.length === 1 ? '' : 's'} with “${workSearch.trim()}”, in every project` : `No document has “${workSearch.trim()}”.`);
  head.setAttribute('role', 'status');
  const list = el('div', 'work-results');
  for (const { d, snip } of found) {
    const b = el('button', 'work-result');
    b.type = 'button';
    const p = (ws.projects || []).find((x) => x.id === d.project);
    b.append(el('b', null, d.name), el('span', 'where', [p ? p.name : 'General', d.folder || ''].filter(Boolean).join(' › ')));
    if (snip) b.append(markWords(snip, words));
    b.onclick = () => {
      ws.project = d.project || null;
      workFolder = '';
      ws.active = d.id;
      workSearch = '';
      docShowVersion = null;
      setWorkSub(d.lang === 'svg' && workSub === 'design' ? 'design' : 'docs', false);
      saveWork(); renderWork();
    };
    list.append(b);
  }
  body.append(head, list);
}

// The project bar (top of the Work tab) and, for documents, the folder chips.
function renderProjects(addingFolder = false) {
  let bar = $('#work-projects');
  if (!bar) { bar = el('div', 'work-projects'); bar.id = 'work-projects'; $('#work-docs').before(bar); }
  bar.replaceChildren();
  $('#work-bar').replaceChildren();
  if (workLocked) return;
  const row = el('div', 'work-proj-row'); // in the bar at the top, beside Documents | Design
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
    row.replaceChildren(box);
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
  sel.title = 'Project';
  const more = moreMenu('Project and folder actions', 'from-left');
  row.append(sel, more.wrap);
  const p = curProject();
  if (workSub !== 'design') more.item('New folder…', workFolder ? `A new folder inside ${workFolder}` : 'A new folder in this project', () => { renderProjects(true); });
  if (p) {
    more.item('Rename project…', 'Rename this project', () => nameBox('Project name', p.name, (v) => {
      if ((ws.projects || []).some((x) => x !== p && x.name.toLowerCase() === v.toLowerCase())) { toast(`There is already a project called “${v}”.`, 'warn', 4000); return; }
      if (/^general$/i.test(v)) { toast('“General” is the space outside projects; choose another name.', 'warn', 4000); return; }
      p.name = v; saveWork();
    }));
    more.item('Delete project…', 'Delete this project and its documents', () => {
      const n = projDocs().length;
      if (!confirm(`Delete the project “${p.name}”${n ? ` and its ${n} document${n === 1 ? '' : 's'}` : ''}? This can't be undone.`)) return;
      ws.docs = ws.docs.filter((d) => d.project !== p.id);
      ws.projects = ws.projects.filter((x) => x !== p);
      ws.project = null; workFolder = '';
      ws.active = (projDocs().slice(-1)[0] || {}).id || null;
      saveWork(); renderWork();
    }, 'danger');
  }
  const search = el('input', 'work-search');
  search.type = 'search';
  search.placeholder = 'Search all documents';
  search.setAttribute('aria-label', 'Search all documents');
  search.value = workSearch;
  let searchTimer = null;
  search.oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const had = Boolean(workSearch.trim());
      workSearch = search.value;
      if (workSearch.trim()) renderSearch();
      else if (had) { renderWork(); const s2 = $('#work-bar .work-search'); if (s2) s2.focus(); }
    }, 150);
  };
  search.onkeydown = (e) => { if (e.key === 'Escape' && search.value) { e.stopPropagation(); search.value = ''; workSearch = ''; renderWork(); const s2 = $('#work-bar .work-search'); if (s2) s2.focus(); } };
  row.append(search);
  $('#work-bar').append(row);
  if (typeof renderGit === 'function') renderGit(bar, row); // git-ui.js
  if (workSub === 'design') { if (!p) more.wrap.remove(); return; }
  if (!projFolders().length && !addingFolder) return; // no folders: no row for them (… > New folder)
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
    more.item(`Delete folder “${workFolder}”…`, 'Delete this folder and the documents in it', () => {
      const gone = projDocs().filter((d) => (d.folder || '') === workFolder || (d.folder || '').startsWith(`${workFolder}/`));
      if (!confirm(`Delete the folder “${workFolder}”${gone.length ? ` and its ${gone.length} document${gone.length === 1 ? '' : 's'}` : ''}? This can't be undone.`)) return;
      ws.docs = ws.docs.filter((d) => !gone.includes(d));
      const pr = curProject();
      const keep = (l) => (l || []).filter((f) => f !== workFolder && !f.startsWith(`${workFolder}/`));
      if (pr) pr.folders = keep(pr.folders); else ws.folders = keep(ws.folders);
      workFolder = '';
      ws.active = (projDocs().slice(-1)[0] || {}).id || null;
      saveWork(); renderWork();
    }, 'danger');
  }
  bar.append(chips);
  if (addingFolder) nf.click();
}

// One row of controls when there is room: the open documents sit in front of the name and buttons.
// Narrower than this they have a row of their own (#work-docs above #work-body).
const ONE_ROW = 940;
function docsHome() {
  const docs = $('#work-docs');
  const body = $('#work-body');
  if (docs && body && docs.parentElement !== body.parentElement) body.before(docs);
}
function placeDocs() {
  const docs = $('#work-docs');
  const pane = $('#work-pane');
  if (!docs || !pane) return;
  // Drawn while out of sight (the orb, another tab): no width to go by yet. The observer only tells
  // of a size other than the last one it saw, so a pane that comes back as wide as before would
  // stay on two rows: observed anew, it tells of the first width there is.
  if (!pane.clientWidth) { paneSize.unobserve(pane); paneSize.observe(pane); return; }
  const head = $('#work-body > .work-head');
  const into = head && pane.clientWidth >= ONE_ROW ? head : null;
  if (into ? docs.parentElement === into : docs.parentElement === pane) return;
  const had = docs.contains(document.activeElement) ? document.activeElement : null;
  if (into) into.prepend(docs); else docsHome();
  const strip = docs.querySelector('.work-tabs');
  if (strip) showActiveTab(strip);
  if (had) had.focus({ preventScroll: true });
}
const paneSize = new ResizeObserver(() => placeDocs());
paneSize.observe($('#work-pane'));

function renderWork() {
  const pane = $('#work-pane');
  if (!pane || !workMode) return;
  docsHome();
  queueMicrotask(placeDocs);
  const none = !workLocked && !workSearch.trim() && (workSub === 'design' ? (activeDoc() || {}).lang !== 'svg' && !projDocs().some((x) => x.lang === 'svg') : !activeDoc());
  $('#work-docs').classList.toggle('none', none); // the empty screen has its own New buttons
  // Everything here is drawn again: the button the keyboard was on gets the focus back.
  const had = document.activeElement;
  if (had && pane.contains(had) && /^(BUTTON|SELECT)$/.test(had.tagName)) {
    const key = (x) => `${x.tagName} ${x.getAttribute('aria-label') || x.textContent}`;
    const was = key(had);
    queueMicrotask(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const same = [...pane.querySelectorAll('button, select')].find((x) => key(x) === was && x.offsetParent);
      if (same) same.focus({ preventScroll: true });
    });
  }
  renderProjects();
  if (workSearch.trim() && !workLocked) { $('#work-docs').classList.remove('design'); renderSearch(); return; }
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
  const strip = el('div', 'work-tabs');
  tabs.append(strip);
  for (const d of projDocs().filter(inFolder)) {
    const shown = workFolder && (d.folder || '') === workFolder ? d.name : docPath(d);
    const t = el('button', `work-tab${d.id === (activeDoc() || {}).id ? ' on' : ''}`, shown);
    t.type = 'button';
    t.title = docPath(d);
    if (t.classList.contains('on')) t.setAttribute('aria-current', 'true');
    t.onclick = () => { ws.active = d.id; workOutput = null; workView = 'edit'; docShowVersion = null; saveWork(); renderWork(); };
    strip.append(t);
  }
  showActiveTab(strip);
  const addNote = el('button', 'work-add', '+ Note');
  addNote.type = 'button';
  addNote.onclick = () => { newDoc('note'); renderWork(); focusEditor(); };
  const addCode = el('button', 'work-add', '+ Code');
  addCode.type = 'button';
  addCode.onclick = () => { newDoc('code'); renderWork(); focusEditor(); };
  tabs.append(addNote, addCode);

  const d = activeDoc();
  if (!d) {
    body.append(emptyState(workFolder ? `“${workFolder}” is empty` : 'Write and code here', 'Aeva can see the document that is open here, so you can ask about it, or ask her to change it.', [['New note', () => addNote.click(), true], ['New code file', () => addCode.click()]], ['Write a packing list for a weekend trip', 'Write a JavaScript function that sorts names']));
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
  const versions = (d.versions || []);
  const viewing = docShowVersion != null && versions[docShowVersion] ? versions[docShowVersion] : null;
  if (!viewing) docShowVersion = null;
  const vs = el('select', 'work-lang work-versions');
  vs.setAttribute('aria-label', 'Versions');
  vs.title = 'Earlier versions of this document';
  const vo = (v, t) => { const o = el('option', null, t); o.value = v; vs.append(o); };
  vo('', versions.length ? `Now (${versions.length} earlier)` : 'No earlier versions');
  versions.forEach((v, i) => vo(String(i), `${i + 1} · ${new Date(v.at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}${v.by ? ` · ${v.by}` : ''}`));
  vs.value = viewing ? String(docShowVersion) : '';
  vs.disabled = !versions.length;
  vs.onchange = () => { docShowVersion = vs.value === '' ? null : Number(vs.value); workView = 'edit'; renderWork(); };
  head.append(name, lang);
  if (versions.length) head.append(vs);
  const move = moveSelect(d, () => { ws.active = (projDocs().filter(inFolder).slice(-1)[0] || {}).id || null; renderWork(); });

  const actions = el('div', 'work-actions');
  const btn = (label, title, fn, cls = '') => { const b = el('button', `btn ghost ${cls}`.trim(), label); b.type = 'button'; b.title = title; b.onclick = fn; actions.append(b); return b; };
  if (d.lang === 'javascript') btn('▶ Run', 'Run it here, sandboxed: no internet, no files (Ctrl+Enter)', () => runDoc(d), 'work-run');
  if (['markdown', 'html', 'svg'].includes(d.lang)) {
    btn(workView === 'preview' ? 'Edit' : 'Preview', d.lang === 'html' ? 'See the page (scripts don\'t run in the preview)' : d.lang === 'svg' ? 'See the drawing' : 'See it formatted', () => { workView = workView === 'preview' ? 'edit' : 'preview'; renderWork(); });
  }
  const more = moreMenu('More actions for this document');
  btn('Ask Aeva', 'Ask about this document', () => {
    if (!input.value.trim()) input.value = isNote(d.lang) ? 'Tidy up these notes and fix any mistakes.' : 'Review this code: anything wrong or worth improving?';
    if (typeof autoSize === 'function') autoSize();
    input.focus();
    input.select();
  });
  if (viewing) btn('Use this version', 'Go back to this version (the current one is kept as a version too)', () => {
    keepVersion(d, d.text, d.spec, 'before going back');
    d.text = viewing.text;
    if (viewing.spec != null) d.spec = viewing.spec; else delete d.spec;
    d.prev = null; d.prevSpec = null; d.redo = null; d.redoSpec = null;
    delete d.cutOff; delete d.cutRaw;
    d.updated = Date.now();
    docShowVersion = null;
    saveWork(); renderWork();
    toast('That version is the document again.', 'ok', 2000);
  });
  else more.item('Save version', 'Keep a copy of the document as it is now, to come back to', () => { keepVersion(d, d.text, d.spec, 'saved'); saveWork(); renderWork(); toast('Version saved.', 'ok', 1500); });
  if (d.prev != null) btn('Undo Aeva', 'Back to how it was before Aeva\'s last change', () => { undoAeva(d); renderWork(); toast('Aeva\'s change was undone.', 'ok', 2000); });
  else if (d.redo != null) btn('Redo Aeva', 'Put Aeva\'s change back', () => { redoAeva(d); renderWork(); toast('Aeva\'s change is back.', 'ok', 2000); });
  if (d.git && !viewing) {
    const s = btn(d.git.readOnly ? 'Can\'t save to project' : 'Save to project', d.git.readOnly ? 'This file\'s encoding or line ends would be changed by saving it here' : `Write it back to ${d.git.path}`, () => gitSave(d));
    s.disabled = d.git.readOnly || !gitDirty(d);
    s.classList.add('git-save');
  }
  more.item('Copy', 'Copy the whole document', async () => { await navigator.clipboard.writeText(d.text); toast('Copied.', 'ok', 1500); });
  more.item('Save to vault', 'Save it in the vault\'s Files › Work (encrypted)', async () => {
    const r = await pai.work('toVault', { name: d.name, text: d.text, folder: vaultFolderFor(d, 'Work') });
    if (r && r.ok) toast(`Saved in the vault: ${r.rel.replace(/^Files\//, '').replace(/\//g, ' › ')}`, 'ok', 4000);
    else toast((r && (r.message || r.error)) || 'It couldn\'t be saved.', 'error', 5000);
  });
  more.item('Export…', 'Save a copy outside the vault, where you choose', async () => { const r = await pai.work('export', { name: d.name, text: d.text }); if (r && r.ok) toast(`Saved to ${r.path}`, 'ok', 4000); else if (r && r.error) toast(r.error, 'error'); });
  more.add(move);
  more.item('Delete', 'Delete this document', () => {
    if (d.text.trim() && !confirm(`Delete “${d.name}”?`)) return;
    ws.docs = ws.docs.filter((x) => x !== d);
    ws.active = (projDocs().filter(inFolder).slice(-1)[0] || {}).id || null;
    saveWork(); renderWork();
  }, 'danger');
  actions.append(more.wrap);
  head.append(actions);
  body.append(head);
  if (d.cutOff) body.append(cutBar(d));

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
    ta.value = viewing ? (viewing.spec != null ? viewing.spec : viewing.text) : isScreen ? d.spec : d.text;
    if (viewing) { ta.readOnly = true; ta.setAttribute('aria-label', `${d.name}, version ${docShowVersion + 1}`); }
    ta.spellcheck = isNote(d.lang);
    if (!viewing) ta.setAttribute('aria-label', isScreen ? `${d.name}: screen description` : d.name);
    ta.placeholder = isNote(d.lang) ? 'Write here…' : '// Code here…';
    ta.oninput = () => {
      if (isScreen) { d.spec = ta.value; const r = PaiScreens.render(ta.value); if (r.drawn) d.text = r.svg; } else d.text = ta.value;
      if (ownEdit(d)) renderActionsSoon();
      const gs = d.git && !d.git.readOnly && body.querySelector('.git-save');
      if (gs) gs.disabled = !gitDirty(d);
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
  if (d.cutOff) { delete d.cutOff; delete d.cutRaw; }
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
markTabs('#work-sub', (b) => b.dataset.sub === workSub);
// Left and right move between the tabs of a switch, as in other apps.
for (const list of ['#bw-modes', '#work-sub']) {
  $(list).onkeydown = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const all = [...document.querySelectorAll(`${list} button`)];
    const next = all[(all.indexOf(document.activeElement) + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
    e.preventDefault();
    next.click();
    next.focus();
  };
}

// Web | Work switch in the browser pane's toolbar
for (const b of document.querySelectorAll('#bw-modes button')) b.onclick = () => setWorkMode(b.dataset.mode === 'work');
// The vault unlocked or locked: its documents come or go.
pai.onState((s) => {
  const v = s && s.vault;
  if (!v) return;
  if (workLocked && v.unlocked) loadWork();
  else if (!workLocked && v.exists && !v.unlocked && workLoaded) { workLocked = true; ws = { v: 2, docs: [], active: null, projects: [], project: null, folders: [] }; workFolder = ''; workSearch = ''; renderWork(); }
});
setWorkMode(workMode);
loadWork();
