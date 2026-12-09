'use strict';
/* global pai, $, el, toast, renderMarkdown, PaiWorkTags, placeBrowserView, input, autoSize */
// The Work tab: next to the chat, in the browser pane ("Web | Work"), notes and code for this
// session. Aeva sees the open document while the tab is shown (main.js workNote) and writes into
// it with <work_doc> tags (worktags.js), which can be undone. JavaScript runs in a sandboxed page
// (lib/workrun.js); HTML and Markdown can be previewed. Saved like the chat (in the vault once
// there is one); never in Incognito mode.

const WORK_LANGS = [
  ['markdown', 'Note (Markdown)', 'md'], ['text', 'Plain text', 'txt'], ['javascript', 'JavaScript', 'js'], ['typescript', 'TypeScript', 'ts'],
  ['python', 'Python', 'py'], ['html', 'HTML', 'html'], ['css', 'CSS', 'css'], ['json', 'JSON', 'json'], ['bash', 'Shell', 'sh'],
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

let ws = { v: 1, docs: [], active: null };
let workLocked = false;
let workLoaded = false;
let workMode = false;
let workView = 'edit'; // 'edit' | 'preview'
let workOutput = null; // { ok, output } of the last run
let workSaveTimer = null;

try { workMode = localStorage.getItem('aeva.workMode') === '1'; } catch { /* storage off */ }

const newId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const activeDoc = () => ws.docs.find((d) => d.id === ws.active) || ws.docs[0] || null;

function saveWork() {
  if (workLocked || !workLoaded) return;
  clearTimeout(workSaveTimer);
  workSaveTimer = setTimeout(() => pai.work('save', ws).catch(() => {}), 600);
}

async function loadWork() {
  let data = null;
  try { data = await pai.work('load'); } catch { data = null; }
  workLocked = Boolean(data && data.locked);
  if (!workLocked && data && Array.isArray(data.docs)) ws = { v: 1, docs: data.docs.filter((d) => d && d.id && typeof d.text === 'string'), active: data.active };
  workLoaded = true;
  renderWork();
}

function newDoc(kind, name, lang, text = '') {
  const taken = new Set(ws.docs.map((d) => d.name.toLowerCase()));
  let n = name || (kind === 'code' ? 'code.js' : 'Notes.md');
  if (!name) {
    const [base, ext] = n.split('.');
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${base} ${i}.${ext}`;
  }
  const d = { id: newId(), name: n, lang: langOf(n, lang), text, updated: Date.now() };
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
  if (!shown && !NAMES_WORK.test(String(question))) return null;
  const d = activeDoc();
  if (!d) return { name: '', lang: '', text: '', others: [], shown };
  return { name: d.name, lang: d.lang, text: d.text, others: ws.docs.filter((x) => x !== d).map((x) => x.name), shown };
}

// Aeva's <work_doc> tags in a finished answer: written in at once, each with Undo.
// While an answer streams: the document being written shows in the Work tab line by line.
// live: { key (the answer), base: { docId: text before this answer } } so Undo and append work.
let workLive = null;
function workStream(text, key) {
  if (typeof PaiWorkTags === 'undefined' || workLocked) return;
  const p = PaiWorkTags.partial(text);
  if (!p || p.mode === 'edit') return;
  if (!workLive || workLive.key !== key) workLive = { key, base: {} };
  let d = ws.docs.find((x) => x.name.toLowerCase() === p.name.toLowerCase());
  if (!d) { d = newDoc(isNote(langOf(p.name, p.lang)) ? 'note' : 'code', p.name, p.lang, ''); d.liveNew = true; }
  if (!(d.id in workLive.base)) workLive.base[d.id] = d.text;
  const base = workLive.base[d.id];
  d.text = p.mode === 'append' && base ? `${base.replace(/\s+$/, '')}\n\n${p.text}` : p.text;
  if (p.lang) d.lang = langOf(d.name, p.lang);
  d.writing = true;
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
    for (const [id, base] of Object.entries(live.base)) { const d = ws.docs.find((x) => x.id === id); if (d && d.text !== base) d.prev = base; }
  }
  if (!items.length) { if (live) { saveWork(); renderWork(); } return []; }
  if (workLocked) { toast('Unlock the vault to let Aeva write in the Work tab.', 'warn', 5000); return []; }
  const done = [];
  for (const it of items) {
    let d = ws.docs.find((x) => x.name.toLowerCase() === it.name.toLowerCase());
    if (!d) d = newDoc(isNote(langOf(it.name, it.lang)) ? 'note' : 'code', it.name, it.lang, '');
    const before = live && d.id in live.base ? live.base[d.id] : d.text;
    if (it.mode === 'edit') {
      const r = PaiWorkTags.applyEdits(before, it.edits);
      if (r.missed.length) toast(`${r.missed.length} of Aeva's changes to ${d.name} didn't match the text and were left out.`, 'warn', 6000);
      if (r.text === before) continue;
      d.prev = before;
      d.text = r.text;
    } else {
      d.prev = before;
      d.text = it.mode === 'append' && before ? `${before.replace(/\s+$/, '')}\n\n${it.text}` : it.text;
    }
    if (it.lang) d.lang = langOf(d.name, it.lang);
    d.updated = Date.now();
    d.byAeva = true;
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

function uniqueName(name, self) {
  const taken = new Set(ws.docs.filter((d) => d !== self).map((d) => d.name.toLowerCase()));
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

function renderWork() {
  const pane = $('#work-pane');
  if (!pane || !workMode) return;
  const tabs = $('#work-docs');
  const body = $('#work-body');
  tabs.replaceChildren();
  body.replaceChildren();
  if (workLocked) {
    body.append(el('p', 'work-empty', 'Your Work documents are in the vault. Unlock it to see them.'));
    return;
  }
  for (const d of ws.docs) {
    const t = el('button', `work-tab${d.id === (activeDoc() || {}).id ? ' on' : ''}`, d.name);
    t.type = 'button';
    t.title = d.name;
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
  if (['markdown', 'html'].includes(d.lang)) {
    btn(workView === 'preview' ? 'Edit' : 'Preview', d.lang === 'html' ? 'See the page (scripts don\'t run in the preview)' : 'See it formatted', () => { workView = workView === 'preview' ? 'edit' : 'preview'; renderWork(); });
  }
  btn('Ask Aeva', 'Ask about this document', () => {
    if (!input.value.trim()) input.value = isNote(d.lang) ? 'Tidy up these notes and fix any mistakes.' : 'Review this code: anything wrong or worth improving?';
    if (typeof autoSize === 'function') autoSize();
    input.focus();
    input.select();
  });
  if (d.prev != null) btn('Undo Aeva', 'Back to how it was before Aeva\'s last change', () => { const t = d.text; d.text = d.prev; d.prev = null; d.redo = t; saveWork(); renderWork(); toast('Aeva\'s change was undone.', 'ok', 2000); });
  btn('Copy', 'Copy the whole document', async () => { await navigator.clipboard.writeText(d.text); toast('Copied.', 'ok', 1500); });
  btn('Save to vault', 'Save it in the vault\'s Files › Work (encrypted)', async () => {
    const r = await pai.work('toVault', { name: d.name, text: d.text });
    if (r && r.ok) toast(`Saved in the vault: ${r.rel.replace(/^Files\//, '').replace(/\//g, ' › ')}`, 'ok', 4000);
    else toast((r && (r.message || r.error)) || 'It couldn\'t be saved.', 'error', 5000);
  });
  btn('Export…', 'Save a copy outside the vault, where you choose', async () => { const r = await pai.work('export', { name: d.name, text: d.text }); if (r && r.ok) toast(`Saved to ${r.path}`, 'ok', 4000); else if (r && r.error) toast(r.error, 'error'); });
  btn('Delete', 'Delete this document', () => {
    if (d.text.trim() && !confirm(`Delete “${d.name}”?`)) return;
    ws.docs = ws.docs.filter((x) => x !== d);
    ws.active = ws.docs.length ? ws.docs[ws.docs.length - 1].id : null;
    saveWork(); renderWork();
  }, 'danger');
  body.append(head, actions);

  if (workView === 'preview' && d.lang === 'markdown') {
    const pv = el('div', 'work-preview bubble');
    pv.innerHTML = renderMarkdown(d.text);
    body.append(pv);
  } else if (workView === 'preview' && d.lang === 'html') {
    // Sandboxed, scripts off (the app's content policy applies too): only how the page looks.
    const f = document.createElement('iframe');
    f.className = 'work-preview';
    f.setAttribute('sandbox', '');
    f.srcdoc = d.text;
    body.append(f);
  } else {
    const ta = el('textarea', `work-editor${isNote(d.lang) ? ' note' : ' code'}`);
    ta.value = d.text;
    ta.spellcheck = isNote(d.lang);
    ta.setAttribute('aria-label', d.name);
    ta.placeholder = isNote(d.lang) ? 'Write here…' : '// Code here…';
    ta.oninput = () => { d.text = ta.value; d.updated = Date.now(); d.byAeva = false; saveWork(); footer(); };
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
    foot.textContent = d.writing ? `Aeva is writing… ${lines} line${lines === 1 ? '' : 's'} so far`
      : `${lines} line${lines === 1 ? '' : 's'} · ${words} word${words === 1 ? '' : 's'}${pos} · Aeva can see this while the Work tab is open${d.byAeva ? ' · last written by Aeva' : ''}`;
  };
  footer();
}

function focusEditor() { const ta = $('#work-body textarea'); if (ta) ta.focus(); }

async function runDoc(d) {
  const b = $('#work-body .work-run');
  if (b) { b.disabled = true; b.textContent = 'Running…'; }
  try { workOutput = await pai.work('run', d.text); } catch (err) { workOutput = { ok: false, output: err.message }; }
  if (!workOutput || workOutput.error) workOutput = { ok: false, output: (workOutput && workOutput.error) || 'It couldn\'t run.' };
  renderWork();
}

// Web | Work switch in the browser pane's toolbar
for (const b of document.querySelectorAll('#bw-modes button')) b.onclick = () => setWorkMode(b.dataset.mode === 'work');
// The vault unlocked or locked: its documents come or go.
pai.onState((s) => {
  const v = s && s.vault;
  if (!v) return;
  if (workLocked && v.unlocked) loadWork();
  else if (!workLocked && v.exists && !v.unlocked && workLoaded) { workLocked = true; ws = { v: 1, docs: [], active: null }; renderWork(); }
});
setWorkMode(workMode);
loadWork();
