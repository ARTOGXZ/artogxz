// The panel's small helpers: the … and + menus, Search settings, "Learn more" under long notes,
// cards for what Aeva made in the Work tab, and Aeva's speech bubble (the tour, and what to do
// when something goes wrong). Loaded last.
/* global $, $$, el, svg, app, goTo, openVault, openSettings, closeSheets, ws, workLocked, workFolder:writable, docPath, findDoc, saveWork, openWork, setWorkSub, closeSvg, PaiSvg, toast, workView:writable, designShowVersion:writable, docShowVersion:writable */

// ---------- menus ----------
const popMenus = [];
function popMenu(button, menu) {
  const items = () => [...menu.querySelectorAll('button:not(:disabled)')];
  const close = (focus) => {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (focus) button.focus();
  };
  button.onclick = (e) => {
    const open = menu.hidden;
    for (const m of popMenus) m.close();
    if (!open) return;
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    if (e.detail === 0 && items()[0]) items()[0].focus(); // opened with the keyboard
  };
  // After the item's own handler: the menu goes away, whatever was chosen.
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) close(); });
  menu.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = items();
    const i = all.indexOf(document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
  });
  popMenus.push({ button, menu, close });
}
popMenu($('#btn-more'), $('#more-menu'));
popMenu($('#btn-plus'), $('#plus-menu'));
document.addEventListener('pointerdown', (e) => {
  for (const m of popMenus) if (!m.menu.contains(e.target) && !m.button.contains(e.target)) m.close();
}, true);
// Escape closes an open menu, and only that (app.js would minimise the panel).
document.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') { for (const m of popMenus) m.close(); return; }
  const open = popMenus.find((m) => !m.menu.hidden);
  if (e.key !== 'Escape' || !open) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  open.close(true);
}, true);

// ---------- Search settings ----------
// Words people look for that aren't on the page's own switches (most of these pages are drawn when opened).
const SETTING_WORDS = {
  device: 'model memory speed mode graphics cooling', selftest: 'test problem not working microphone fix',
  backup: 'copy restore', accounts: 'gmail google email events morning summary sign in', remote: 'mobile android tailscale pair wi-fi',
  devices: 'tv projector lights smart home', cloud: 'claude gemini openai chatgpt api key internet', browser: 'web cookies bookmarks sign in downloads',
  automations: 'schedule digest every day', library: 'wikipedia offline books', activity: 'history log', safety: 'stop emergency security protection block resume', skills: 'abilities',
  templates: 'prompts format', shortcuts: 'hotkey keys', appearance: 'theme look font motion transparent',
};
function settingsIndex() {
  const out = [];
  for (const row of $$('#set-list button.cell')) {
    const page = row.dataset.goto || '';
    out.push({ text: row.querySelector('.label').textContent, page, words: SETTING_WORDS[page] || (row.id === 'row-vault' ? 'password lock encryption files memories' : ''), row });
  }
  for (const page of $$('#sheet-settings .page:not([data-page="root"])')) {
    for (const l of page.querySelectorAll('.cell > .label, .group-title')) {
      const text = l.textContent.trim();
      if (text && !l.closest('[hidden]')) out.push({ text, page: page.dataset.page, in: page.dataset.title, words: '', target: l.closest('.cell') || l });
    }
  }
  return out;
}
function searchSettings(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Set();
  const hits = !words.length ? [] : settingsIndex().filter((x) => {
    const hay = `${x.text} ${x.in || ''} ${x.words}`.toLowerCase();
    const key = `${x.in || ''}/${x.text}`;
    if (seen.has(key) || !words.every((w) => hay.includes(w))) return false;
    if (x.in && !words.some((w) => x.text.toLowerCase().includes(w))) return false; // only its page matches: the page is listed
    seen.add(key);
    return true;
  });
  const first = (x) => (words.length && x.text.toLowerCase().includes(words[0]) ? 0 : 1);
  return hits.sort((a, b) => first(a) - first(b)).slice(0, 12);
}
function renderSettingsSearch() {
  const q = $('#set-search').value.trim();
  const box = $('#set-results');
  box.hidden = !q;
  $('#set-list').hidden = Boolean(q);
  box.replaceChildren();
  if (!q) return;
  const hits = searchSettings(q);
  if (!hits.length) { box.append(el('p', 'empty', `Nothing in Settings matches “${q}”.`)); return; }
  const g = el('div', 'group');
  for (const x of hits) {
    const b = el('button', 'cell link');
    b.type = 'button';
    const l = el('span', 'label', x.text);
    if (x.in) l.append(el('span', 'sub', x.in));
    b.append(l);
    b.onclick = () => {
      if (x.row) { x.row.click(); return; }
      goTo(x.page);
      if (!x.target.isConnected) return;
      x.target.scrollIntoView({ block: 'center' });
      x.target.classList.add('found');
      setTimeout(() => x.target.classList.remove('found'), 1800);
    };
    g.append(b);
  }
  box.append(g);
}
function clearSettingsSearch() { $('#set-search').value = ''; renderSettingsSearch(); }
$('#set-search').oninput = renderSettingsSearch;
$('#set-search').onkeydown = (e) => {
  if (e.key === 'Escape' && $('#set-search').value) { e.stopPropagation(); clearSettingsSearch(); }
  if (e.key === 'Enter') { const b = $('#set-results button'); if (b) b.click(); }
};

// ---------- long notes ----------
// On pages drawn when opened, a long note shows its first sentence; the rest is behind Learn more.
// Notes that report a problem, and notes the page rewrites (they have an id), are left whole.
const LONG_NOTE = 200;
// Never folded away: what leaves the computer, what is or isn't protected, what happens without asking, what can't be got back.
const MUST_SHOW = /\bsen[dt]s?\b|encrypt|password|without asking|can.t be undone|⚠|\blos[te]\b|\bdeleted?\b|nobody/i;
const openNotes = new Set();
function foldNote(p) {
  if (p.id || p.children.length || p.className !== 'footnote' || p.closest('details')) return;
  const text = p.textContent;
  if (text.length < LONG_NOTE) return;
  const cut = text.search(/[.!?] (?=[A-Z“"])/);
  if (cut < 20 || cut > 150 || MUST_SHOW.test(text.slice(cut))) return;
  const d = el('details', 'footnote more');
  const lead = text.slice(0, cut + 1);
  const s = el('summary', null, `${lead} `);
  s.append(el('span', 'learn', 'Learn more'));
  d.append(s, el('p', null, text.slice(cut + 2)));
  d.open = openNotes.has(lead); // the page may be drawn again while it is open
  d.ontoggle = () => { if (!d.isConnected) return; if (d.open) openNotes.add(lead); else openNotes.delete(lead); };
  p.replaceWith(d);
}
new MutationObserver((list) => {
  for (const m of list) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue;
    if (n.matches('p.footnote')) foldNote(n);
    else for (const p of n.querySelectorAll('p.footnote')) foldNote(p);
  }
}).observe($('#sheet-settings .pages'), { childList: true, subtree: true });

// ---------- what Aeva made, as a card in the chat ----------
// worktags.js shows a document she wrote as a line of its own: “✎ Wrote “name” in the Work tab”.
const MADE = /^✎ (Wrote|Added to|Changed) “(.+)” in the Work tab$/;
function madeDoc(name) {
  if (typeof ws === 'undefined' || workLocked) return null;
  const l = name.toLowerCase();
  return findDoc(name) || ws.docs.find((d) => docPath(d).toLowerCase() === l || d.name.toLowerCase() === l) || null;
}
function workCards(bubble) {
  for (const em of bubble.querySelectorAll('p > em:only-child')) {
    const p = em.parentElement;
    const m = p.textContent.trim().match(MADE);
    if (!m) continue;
    const b = el('button', 'work-card');
    b.type = 'button';
    b.dataset.doc = m[2];
    const t = el('span', 'txt');
    t.append(el('b', null, m[2].split('/').pop()), el('span', null, `${m[1] === 'Wrote' ? 'Made' : m[1] === 'Changed' ? 'Changed' : 'Added to'} in the Work tab`));
    b.append(el('span', 'thumb'), t, el('span', 'go', 'Open'));
    b.setAttribute('aria-label', `Open ${m[2]} in the Work tab`);
    b.onclick = () => openMade(m[2]);
    fillCard(b);
    p.replaceWith(b);
  }
}
function fillCard(b) {
  const d = madeDoc(b.dataset.doc);
  const box = b.querySelector('.thumb');
  const art = d && d.lang === 'svg' ? PaiSvg.toDataUrl(closeSvg(d.text) || d.text) : '';
  if (box.dataset.art === (art || 'icon')) return;
  box.dataset.art = art || 'icon';
  if (!art) { box.innerHTML = svg('doc'); return; }
  const img = el('img'); // as a picture: nothing in the drawing runs
  img.alt = '';
  img.src = art;
  img.onerror = () => { box.innerHTML = svg('doc'); };
  box.replaceChildren(img);
}
function refreshWorkCards() { for (const b of $$('.work-card')) fillCard(b); }
function openMade(name) {
  if (workLocked) { toast('Unlock the vault to see your Work documents.', 'warn', 4000); return; }
  const d = madeDoc(name);
  if (!d) { toast(`“${name}” is no longer in the Work tab. It may have been renamed or deleted.`, 'warn', 5000); return; }
  ws.project = d.project || null;
  workFolder = '';
  ws.active = d.id;
  workView = 'edit';
  docShowVersion = null;
  designShowVersion = null;
  setWorkSub(d.lang === 'svg' ? 'design' : 'docs', false);
  saveWork();
  openWork();
}

// ---------- Aeva's speech bubble ----------
// It takes its own room under the title bar, so it never covers anything. Plain words: no sass here.
let saysTimer = null;
function aevaQuiet() {
  clearTimeout(saysTimer);
  $('#aeva-says').hidden = true;
  $('#aeva-says').replaceChildren();
  for (const x of $$('.spotlight')) x.classList.remove('spotlight');
}
// buttons: [{ label, run, ghost }]; kind: 'tour' (start screen only) or 'help'.
function aevaSays(text, buttons, kind = 'help', ms = 0) {
  aevaQuiet();
  const box = $('#aeva-says');
  box.className = kind;
  const row = el('div', 'says-row');
  for (const x of buttons) {
    const b = el('button', `btn${x.ghost ? ' ghost' : ''}`, x.label);
    b.type = 'button';
    b.onclick = x.run;
    row.append(b);
  }
  box.append(el('p', null, text), row);
  box.hidden = false;
  if (ms) saysTimer = setTimeout(aevaQuiet, ms);
}

// Problems she can explain: what happened and what to do, with a button that goes there.
const EXPLAIN = [
  [/Screen Recording/i, 'I can’t see your screen yet: macOS needs your permission. Open System Settings → Privacy & Security → Screen Recording, allow this app, then try again.'],
  [/too hot/i, 'This computer is too hot, so I’ve paused. I’ll be able to carry on once it cools down.'],
  [/probably scanned pages/i, 'That PDF is made of pictures, so there’s no text for me to read. Open it on your screen and choose + → My screen: I can read it that way.'],
  [/No models found/i, 'My AI model isn’t on this drive. Run the drive setup again to add it.'],
  [/engine for .* is missing or would not start/i, 'The part of me that runs the AI is missing or won’t start on this computer. Run the drive setup again to repair it.'],
  [/unlock (the|your) vault( first)?/i, 'That’s in your private vault, which is locked.', 'Unlock', () => openVault()],
];
function explainError(text) {
  const x = EXPLAIN.find(([re]) => re.test(String(text || '')));
  return x ? { say: x[1], label: x[2], run: x[3] } : null;
}
function aevaExplains(text) {
  const x = explainError(text);
  if (!x || !document.body.classList.contains('mode-panel') || $$('.sheet').some((s) => !s.hidden)) return false;
  const buttons = x.run ? [{ label: x.label, run: () => { aevaQuiet(); x.run(); } }] : [];
  aevaSays(x.say, [...buttons, { label: 'OK', ghost: Boolean(x.run), run: aevaQuiet }], 'help', 30000);
  return true;
}

// The tour: shown once, on the start screen. Settings → This computer shows it again.
const TOUR = [
  ['Hi, I’m Aeva. This is my home, and I change my face with what I’m doing. Want a quick look around?', null],
  ['Type here, or press the microphone and talk. + shows me your screen, a file or a template.', '#btn-plus'],
  ['When I write or draw something, it opens in the Work tab next to this chat. This strip opens and closes it.', '#browser-tab'],
  ['… has your morning summary and your private vault.', '#btn-more'],
  ['This one sends me behind your other windows until you call me.', '#btn-back'],
  ['Everything else is in Settings. You can search it.', '#btn-settings'],
];
const tourDone = () => { try { localStorage.setItem('aeva.tourDone', '1'); } catch { /* storage off */ } aevaQuiet(); };
function tour(i = 0) {
  const [text, at] = TOUR[i];
  const last = i === TOUR.length - 1;
  aevaSays(text, [
    { label: i === 0 ? 'Show me' : last ? 'Done' : 'Next', run: () => (last ? tourDone() : tour(i + 1)) },
    ...(last ? [] : [{ label: 'Skip', ghost: true, run: tourDone }]),
  ], 'tour');
  if (i) $('#aeva-says .says-row').append(el('span', 'says-count', `${i} of ${TOUR.length - 1}`));
  const spot = at && $(at);
  if (spot) spot.classList.add('spotlight');
}
function maybeTour() {
  let done = false;
  try { done = localStorage.getItem('aeva.tourDone') === '1'; } catch { done = true; }
  if (done || !$('#aeva-says').hidden || app.phase !== 'ready' || !$('#messages > .welcome')) return;
  tour(0);
}
new MutationObserver(maybeTour).observe($('#messages'), { childList: true });
maybeTour();
$('#btn-tour').onclick = () => {
  closeSheets();
  if (!$('#messages > .welcome')) { toast('The tour is on the start screen. Press New chat first.', 'info', 4000); return; }
  tour(0);
};
