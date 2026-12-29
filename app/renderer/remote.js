'use strict';
/* global PaiMath, marked, DOMPurify, PaiPoints, PaiMemTags, PaiSearchTags, PaiSpeech, PaiListen, PaiDraftTags */
// Aeva on a phone or iPad: a chat page served by the computer over the local
// network. The model, memories and web search all run on the computer; this
// page only sends the conversation and shows (and speaks) the answer.

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

let info = null;          // what the computer reports (/api/state)
let history = [];         // [{role, parts, sources?}]
let current = null;       // the answer being written
let pending = [];         // photos waiting to be sent: data URLs
let pendingDocs = [];     // documents waiting to be sent: { name, what, text } (their text, read on the phone)
let speakOn = store.get('aeva-speak', true);
let thinkOn = store.get('aeva-think', false);
let templates = [];       // [{id, icon, name, kind?}] from the computer; skills have kind: 'skill'
let tpl = null;           // the template chosen for the next question
let mainV = 0;            // the computer's main chat, as last loaded (0: this phone has a chat of its own)
let earlier = { chats: [], next: 0, more: true }; // the saved chats before the main chat, as far as opened
let directOnce = false;   // "Search once without Tor": the next question's searches skip Tor

// ---------- network ----------
async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (res.status === 401 && path !== '/api/pair') { showPair(); throw new Error('not paired'); }
  return res;
}

async function refreshState() {
  try {
    const res = await api('/api/state');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    info = await res.json();
    renderHeader(true);
    if ((info.main || 0) !== mainV) await syncMain();
    renderOwnNote();
  } catch (err) {
    if (err.message === 'not paired') return;
    info = null;
    renderHeader(false);
  }
}

// ---------- one main chat ----------
// While the vault is unlocked the computer shares its chat (info.main, lib/mainchat.js): it is
// shown here and questions go into it. Otherwise this phone has a chat of its own (this tab's).
// What the computer sends is kept in memory only, never in the phone's storage.
const idFor = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
async function syncMain() {
  if (current) return; // the next check, after the answer
  if (!info || !info.main) {
    if (!mainV) return;
    mainV = 0;
    earlier = { chats: [], next: 0, more: true };
    history = loadHistory();
    renderAll();
    return;
  }
  let r;
  try {
    const res = await api('/api/main');
    if (!res.ok) return;
    r = await res.json();
  } catch { return; }
  if (current) return;
  // Messages already here keep their cards (Keep, Save, Confirm) and photos.
  const mine = new Map(mainV ? history.filter((m) => m.mid).map((m) => [`${m.role} ${m.mid}`, m]) : []);
  const before = mainV ? history : null;
  history = r.messages.map((m) => (m.mid && mine.get(`${m.role} ${m.mid}`)) || (m.role === 'user'
    ? { role: 'user', mid: m.mid, parts: [{ type: 'text', text: m.text }], template: (m.chips || []).join(' · ') }
    : { role: 'assistant', mid: m.mid, parts: [{ type: 'text', text: m.text }], sources: m.sources, skill: m.skill, note: m.stopped ? 'Stopped' : '' }));
  mainV = r.v;
  history.left = r.left;
  const same = before && before.length === history.length && history.every((m, i) => m === before[i] || (m.role === before[i].role && m.parts[0].text === before[i].parts[0].text));
  if (same) return;
  if (!history.length || (before && before.length && !r.left && history[0].parts[0].text !== before[0].parts[0].text)) earlier = { chats: [], next: 0, more: true };
  renderAll();
}

// While the vault is locked on the computer, this phone says so: what is asked now is a chat of its
// own. Unlocked again, that chat can be added to the main one; only when its user presses Add.
const ownWhileLocked = () => loadHistory().filter((m) => m.locked);
function renderOwnNote() {
  const box = $('#own-note');
  const kind = !info ? '' : info.mainClosed === 'locked' ? 'locked' : mainV && ownWhileLocked().length > 1 ? 'add' : '';
  if (box.dataset.kind === kind && kind !== 'add') return;
  box.dataset.kind = kind;
  box.hidden = !kind;
  box.replaceChildren();
  if (kind === 'locked') box.append(el('span', null, '🔒 The vault is locked on your computer, so your main chat is closed. This is a separate chat until you unlock it there.'));
  if (kind !== 'add') return;
  const n = ownWhileLocked().filter((m) => m.role === 'user').length;
  const add = el('button', 'own-add', 'Add');
  const no = el('button', 'own-no', 'Not now');
  // Kept in this tab as before; not offered again.
  no.onclick = () => { dropOwn(new Set()); renderOwnNote(); };
  add.onclick = async () => {
    add.disabled = true;
    try {
      const messages = ownWhileLocked().map((m) => ({ role: m.role, mid: m.mid, text: (m.parts || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n') }));
      const r = await (await api('/api/main/add', { method: 'POST', body: JSON.stringify({ messages }) })).json();
      if (r.error) { toast(r.error); return; }
      dropOwn(new Set(r.mids));
      setTimeout(refreshState, 600); // the computer has saved it by then
    } catch { toast('Can\'t reach the computer.'); } finally { add.disabled = false; renderOwnNote(); }
  };
  box.append(el('span', null, `Add ${n === 1 ? 'the question' : `the ${n} questions`} you asked while the vault was locked to your main chat?`), add, no);
}
// Those now in the main chat leave this tab's own chat; the rest stay in it, no longer offered.
function dropOwn(mids) {
  const left = loadHistory().filter((m) => !(m.locked && mids.has(m.mid))).map(({ locked, ...m }) => m);
  try { sessionStorage.setItem('aeva-chat', JSON.stringify(left)); } catch { /* storage unavailable */ }
}

async function loadEarlier() {
  let r;
  try { r = await (await api(`/api/main?chats=${earlier.next}`)).json(); } catch { toast('Can\'t reach the computer.'); return; }
  if (r.error) { toast(r.error); return; }
  const box = $('#messages');
  const below = box.scrollHeight - box.scrollTop;
  earlier = { chats: [...earlier.chats, ...r.chats], next: r.next, more: r.more };
  renderAll();
  box.scrollTop = box.scrollHeight - below;
}
function earlierPart() {
  const part = el('div', 'earlier');
  if (earlier.more) {
    const b = el('button', 'earlier-more', 'Show earlier chats');
    b.onclick = () => { b.disabled = true; loadEarlier().finally(() => { b.disabled = false; }); };
    part.append(b);
  } else part.append(el('div', 'earlier-title', earlier.next ? 'This is where your chats begin' : 'No earlier chats yet'));
  for (const c of [...earlier.chats].reverse()) {
    part.append(el('div', 'earlier-title', [c.when, c.title].filter(Boolean).join(' · ')));
    for (const m of c.messages) {
      const wrap = el('div', `msg ${m.role}`);
      const b = el('div', 'bubble');
      if (m.role === 'user') b.textContent = m.text;
      else b.innerHTML = answerHtml(m.text, []);
      wrap.append(b);
      part.append(wrap);
    }
  }
  if (history.left) part.append(el('div', 'earlier-title', `${history.left} older messages of this chat are on the computer`));
  return part;
}

// ---------- pairing ----------
function showPair(message) {
  $('#chat').hidden = true;
  $('#pair').hidden = false;
  if (message) $('#pair-error').textContent = message;
}

async function pair(code) {
  $('#pair-error').textContent = '';
  $('#pair-btn').disabled = true;
  try {
    const res = await api('/api/pair', { method: 'POST', body: JSON.stringify({ code }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    window.history.replaceState(null, '', '/');
    await start();
    toast(`Paired. You can add Aeva to your home screen from the Share menu.`);
  } catch (err) {
    showPair(err.message === 'Failed to fetch' ? 'Can\'t reach the computer. Is it on the same Wi-Fi, with Aeva running?' : err.message);
  } finally {
    $('#pair-btn').disabled = false;
  }
}

$('#pair-form').onsubmit = (e) => { e.preventDefault(); pair($('#pair-code').value); };

// ---------- header ----------
function renderHeader(reachable) {
  const dot = $('#dot');
  const sub = $('#sub');
  const banner = $('#banner');
  banner.hidden = true;
  if (!reachable) {
    dot.className = 'dot off';
    sub.textContent = 'Can\'t reach the computer';
    banner.textContent = /\.ts\.net$/.test(window.location.hostname)
      ? 'Can\'t reach your computer. Check that it is on and awake, Aeva is running, and Tailscale is on here and on the computer.'
      : 'Can\'t reach your computer. Check that it is on, Aeva is running, and this device is on the same Wi-Fi.';
    banner.hidden = false;
    return;
  }
  const ready = info.phase === 'ready';
  dot.className = `dot ${ready ? 'on' : info.phase === 'error' ? 'off' : 'wait'}`;
  const bits = [];
  if (ready) bits.push(`${info.mode} · ${info.model}`);
  else bits.push(info.message || 'Starting…');
  if (info.live && info.live.weather) bits.push(info.live.weather);
  sub.textContent = bits.join(' · ');
  if (info.heat === 'hot' || info.heat === 'critical') {
    banner.textContent = info.heat === 'critical' ? 'Your computer is too hot. Aeva has paused and resumes by itself.' : 'Your computer is hot, so answers are shorter and slower.';
    banner.hidden = false;
  }
  $('#btn-photo').hidden = !info.photos;
  $('#btn-doc').hidden = !info.files;
  $('#btn-brief').hidden = !info.brief;
  // The voice buttons are always shown: where the microphone can't be used (an http
  // address, or speech-to-text off on the computer), tapping one says why and what to do.
  $('#btn-mic').hidden = false;
  $('#btn-mic').classList.toggle('off', !micReady());
  $('#btn-talk').hidden = false;
  $('#think-row').hidden = !info.thinking;
  $('#set-think').checked = thinkOn;
  $('#btn-tpl').hidden = !templates.length;
  $('#menu-computer').textContent = info.computer || 'Your computer';
  $('#menu-device').textContent = info.device;
  $('#menu-vault').textContent = info.vault === 'unlocked' ? 'Unlocked' : info.vault === 'locked' ? 'Locked' : 'Not set up';
  $('#menu-model').textContent = info.model ? `${info.model} (${info.mode})` : '…';
}

// ---------- messages ----------
const renderMarkdown = (text) => DOMPurify.sanitize(marked.parse(PaiMath.convert(text || '')), { ADD_ATTR: ['target'] });

function answerHtml(text, sources, streaming = false, tor = false, memory = null, files = null) {
  const filed = typeof PaiFileTags !== 'undefined' ? PaiFileTags.display(text, { streaming, results: files && files.length ? files : null }) : text;
  let t = PaiSearchTags.linkCitations(PaiSearchTags.display(PaiDraftTags.display(filed, { streaming }), { streaming, tor }), sources);
  t = PaiMemTags.display(t, { linkable: true, results: memory && memory.length ? memory : null }).text;
  t = PaiPoints.extract(t, { linkable: false }).text;
  // Web searches and memories are notes about what Aeva did, not part of the answer:
  // shown small and grey.
  const box = document.createElement('div');
  box.innerHTML = renderMarkdown(t);
  for (const p of box.querySelectorAll('p')) {
    const only = p.children.length === 1 && p.firstElementChild.tagName === 'EM' && p.textContent.trim() === p.firstElementChild.textContent.trim();
    if (only && p.textContent.trim().startsWith('🔎')) {
      // Through Tor (Hide my IP): purple, pulsing while it runs.
      p.className = / through Tor/.test(p.textContent) ? `tool-note tor${/^🔎\s*Searching/.test(p.textContent.trim()) ? ' live' : ''}` : 'tool-note';
      p.textContent = p.textContent.trim().replace(/^🔎\s*/, '');
    }
  }
  for (const a of box.querySelectorAll('a[href^="#mem-"]')) {
    const chip = el('span', 'mem-chip', a.textContent.replace(/^🧠\s*|^🗑️\s*|^💾\s*/u, ''));
    a.replaceWith(chip);
  }
  return box.innerHTML;
}

function sourcesRow(sources) {
  const list = el('div', 'sources');
  list.append(el('span', 'src-title', 'Sources'));
  for (const x of sources) {
    let host = x.url;
    try { host = new URL(x.url).hostname.replace(/^www\./, ''); } catch { /* keep */ }
    const a = el('a', 'src');
    a.append(el('span', 'src-n', String(x.n)), el('span', 'src-host', host));
    a.title = x.title || host;
    a.href = x.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    list.append(a);
  }
  return list;
}

function renderMessage(m) {
  const wrap = el('div', `msg ${m.role}`);
  if (m.role === 'user') {
    if (m.parts.some((p) => p.type === 'audio')) wrap.append(el('div', 'doc-chip', '🎤 Spoken question'));
    const imgs = m.parts.filter((p) => p.type === 'image');
    if (imgs.length) {
      const row = el('div', 'photos');
      for (const p of imgs) { const i = el('img'); i.src = p.url; i.alt = 'Photo'; row.append(i); }
      wrap.append(row);
    }
    const files = m.parts.filter((p) => p.type === 'text' && (p.file || /^File "[^"]+"/.test(p.text || '')));
    for (const f of files) wrap.append(el('div', 'doc-chip', `📄 ${f.file || f.text.match(/^File "([^"]+)"/)[1]}`));
    const text = m.parts.filter((p) => p.type === 'text' && !files.includes(p)).map((p) => p.text).join('\n').trim();
    if (m.template) wrap.append(el('div', 'tpl-tag', m.template));
    if (text) wrap.append(el('div', 'bubble', text));
  } else {
    if (m.skill) wrap.append(skillNote(m.skill));
    const b = el('div', 'bubble');
    b.innerHTML = answerHtml(m.parts[0].text, m.sources, false, m.viaTor, m.memory, m.files);
    if (typeof PaiSvg !== 'undefined') PaiSvg.decorate(b); // SVG drawings shown as pictures
    wrap.append(b);
    for (const d of m.drafts || []) wrap.append(draftCard(d));
    if ((m.memory || []).some((r) => r.pending && r.memId)) wrap.append(memoryCard(m, b));
    if ((m.files || []).some((r) => r.pending && r.confirmId)) wrap.append(fileCard(m, b));
    if (m.searchFailed && !m.searchRetried) wrap.append(searchCard(m));
    if (m.sources && m.sources.length) wrap.append(sourcesRow(m.sources));
    const meta = el('div', 'meta');
    const read = el('button', 'meta-btn');
    read.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 9.5v5h3.5l4.5 4V5.5l-4.5 4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6"/></svg>';
    read.append('Read aloud');
    read.onclick = () => { speaker.unlock(); speaker.speakText(m.parts[0].text); };
    meta.append(read);
    if (m.note) meta.append(el('span', 'meta-note', m.note));
    wrap.append(meta);
  }
  $('#messages').append(wrap);
  return wrap;
}

function skillNote(s) {
  return el('div', 'skill-note', `${s.icon || '🧩'} Using skill: ${s.name}`);
}

// A template or skill Aeva drafted: saved on the computer only if Save is tapped.
function draftCard(d) {
  const card = el('div', 'draft-card');
  const it = d.item || {};
  const kind = d.kind === 'skill' ? 'skill' : 'template';
  if (!d.pending) {
    card.append(el('div', d.ok ? 'draft-done' : 'draft-sub', `${d.ok ? '✓' : d.cancelled ? '✗' : '⚠️'} ${d.message || ''}`));
    return card;
  }
  card.append(el('div', 'draft-title', `${it.icon || ''} New ${kind}: ${it.name}`));
  if (kind === 'skill') card.append(el('div', 'draft-sub', `Use it ${it.when}`));
  card.append(el('div', 'draft-body', it.instructions || ''));
  const row = el('div', 'draft-actions');
  const yes = el('button', 'draft-yes', 'Save');
  const no = el('button', 'draft-no', 'Don\'t save');
  const decide = async (save) => {
    yes.disabled = true; no.disabled = true;
    let r;
    try { r = await (await api('/api/draft', { method: 'POST', body: JSON.stringify({ id: d.draftId, save }) })).json(); } catch { r = { ok: false, message: 'Can\'t reach the computer.' }; }
    if (!r.ok && !r.cancelled && r.message === 'Can\'t reach the computer.') { yes.disabled = false; no.disabled = false; toast(r.message); return; }
    Object.assign(d, { pending: false, ok: Boolean(r.ok), cancelled: Boolean(r.cancelled), message: r.message || '' });
    card.replaceWith(draftCard(d));
    saveHistory();
    if (r.ok) loadTemplates();
  };
  yes.onclick = () => decide(true);
  no.onclick = () => decide(false);
  row.append(yes, no);
  card.append(row);
  return card;
}

// What Aeva wrote to remember, forget or save: kept in the vault on the computer only if
// Keep is tapped.
function memoryCard(m, bubble) {
  const card = el('div', 'draft-card');
  const list = m.memory.filter((r) => r.pending && r.memId);
  card.append(el('div', 'draft-title', '🧠 Keep this in your vault?'));
  const what = { remember: 'Remember', forget: 'Forget', save: 'Save a note' };
  for (const r of list) card.append(el('div', 'draft-sub', `${what[r.kind] || r.kind}: ${r.kind === 'save' ? [r.folder || 'Notes', r.title].filter(Boolean).join(' › ') : r.text}`));
  const row = el('div', 'draft-actions');
  const yes = el('button', 'draft-yes', 'Keep');
  const no = el('button', 'draft-no', 'Don\'t keep');
  const decide = async (keep) => {
    yes.disabled = true; no.disabled = true;
    let r;
    try { r = await (await api('/api/memory', { method: 'POST', body: JSON.stringify({ id: list[0].memId, keep }) })).json(); } catch { r = null; }
    if (!r) { yes.disabled = false; no.disabled = false; toast('Can\'t reach the computer.'); return; }
    const out = r.results || list.map((x) => ({ kind: x.kind, ok: false, error: r.message }));
    m.memory = m.memory.map((x) => (x.memId === list[0].memId ? (out.shift() || { ...x, pending: false }) : x));
    card.replaceChildren(el('div', r.ok ? 'draft-done' : 'draft-sub', `${r.ok ? '✓' : r.cancelled ? '✗' : '⚠️'} ${r.message || ''}`));
    bubble.innerHTML = answerHtml(m.parts[0].text, m.sources, false, m.viaTor, m.memory, m.files);
    saveHistory();
  };
  yes.onclick = () => decide(true);
  no.onclick = () => decide(false);
  row.append(yes, no);
  card.append(row);
  return card;
}

// File and folder changes in the vault waiting for Confirm (a delete, or after outside content).
function fileCard(m, bubble) {
  const card = el('div', 'draft-card');
  card.append(el('div', 'draft-title', '🗂 Do this in your vault?'));
  const verb = { folder: 'Make the folder', file: 'Save', edit: 'Change', move: 'Move', delete: 'Delete' };
  const where = (p) => String(p || '').split('/').join(' › ');
  for (const r of m.files.filter((x) => x.pending && x.confirmId)) {
    card.append(el('div', 'draft-sub', `${verb[r.op] || r.op} ${r.op === 'move' ? `${where(r.from)} → ${where(r.to)}` : where(r.path)}`));
    const row = el('div', 'draft-actions');
    const yes = el('button', 'draft-yes', r.op === 'delete' ? 'Delete' : 'Confirm');
    const no = el('button', 'draft-no', 'Cancel');
    const decide = async (keep) => {
      yes.disabled = true; no.disabled = true;
      let res;
      try { res = await (await api('/api/files', { method: 'POST', body: JSON.stringify({ id: r.confirmId, keep }) })).json(); } catch { res = null; }
      if (!res) { yes.disabled = false; no.disabled = false; toast('Can\'t reach the computer.'); return; }
      const i = m.files.indexOf(r);
      if (i >= 0) m.files[i] = { ...r, pending: false, ok: Boolean(res.ok), message: res.ok ? '' : res.cancelled ? 'cancelled' : res.message };
      row.replaceChildren(el('div', res.ok ? 'draft-done' : 'draft-sub', `${res.ok ? '✓' : res.cancelled ? '✗' : '⚠️'} ${res.message || ''}`));
      bubble.innerHTML = answerHtml(m.parts[0].text, m.sources, false, m.viaTor, m.memory, m.files);
      saveHistory();
    };
    yes.onclick = () => decide(true);
    no.onclick = () => decide(false);
    row.append(yes, no);
    card.append(row);
  }
  return card;
}

// A search that didn't work through Tor: ask the same question again, searching directly once.
function searchCard(m) {
  const card = el('div', 'draft-card');
  card.append(el('div', 'draft-title', '🔎 The search didn\'t work through Tor'),
    el('div', 'draft-sub', `${m.searchFailed.reason}. Ask again with the search sent directly, just this once? The search site then sees your computer's IP address for that search.`));
  const row = el('div', 'draft-actions');
  const go = el('button', 'draft-yes', 'Search once without Tor');
  go.onclick = () => {
    if (current) return;
    const i = history.indexOf(m);
    const q = i > 0 ? history[i - 1] : null;
    const text = q ? q.parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n').trim() : '';
    if (!text) return;
    m.searchRetried = true;
    card.remove();
    saveHistory();
    input.value = text;
    directOnce = true;
    send().then((sent) => { if (!sent) directOnce = false; });
  };
  row.append(go);
  card.append(row);
  return card;
}

function renderAll() {
  $('#messages').replaceChildren();
  if (mainV) $('#messages').append(earlierPart());
  if (!history.length) {
    const w = el('div', 'welcome');
    w.append(el('h2', null, 'Hi, I\'m Aeva.'), el('p', null, 'I run on your computer, privately. Ask me anything.'));
    // A few ways to start, matched to what is switched on.
    const ideas = [['☀️', 'What\'s the weather today?']];
    if (info && info.webSearch) ideas.push(['🔎', 'What\'s in the news today?']);
    if (info && info.photos) ideas.push(['📷', 'Take a photo and ask about it', 'photo']);
    ideas.push(['✍️', 'Help me write a short message']);
    const list = el('div', 'ideas');
    for (const [icon, text, kind] of ideas) {
      const b = el('button', 'idea');
      b.append(el('span', 'idea-icon', icon), el('span', null, text));
      b.onclick = () => {
        if (kind === 'photo') { $('#file').click(); return; }
        input.value = text;
        autoSize();
        send();
      };
      list.append(b);
    }
    w.append(list);
    $('#messages').append(w);
  }
  history.forEach(renderMessage);
  scrollDown(true);
}

function scrollDown(force) {
  const box = $('#messages');
  const near = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  if (force || near) box.scrollTop = box.scrollHeight;
}

// Kept for this browser tab only, so the chat survives a reload but not closing the tab.
function saveHistory() {
  if (mainV) return; // the main chat is kept on the computer
  try {
    sessionStorage.setItem('aeva-chat', JSON.stringify(history));
  } catch {
    try {
      const light = history.map((m) => ({ ...m, parts: m.parts.filter((p) => p.type === 'text') }));
      sessionStorage.setItem('aeva-chat', JSON.stringify(light));
    } catch { /* storage unavailable */ }
  }
}
function loadHistory() {
  try { return JSON.parse(sessionStorage.getItem('aeva-chat') || '[]') || []; } catch { return []; }
}

// ---------- sending ----------
const input = $('#input');

function updateSend() {
  const busy = Boolean(current);
  document.body.classList.toggle('busy', busy);
  const typed = Boolean(input.value.trim());
  $('#btn-send').disabled = !busy && !typed && !pending.length && !pendingDocs.length;
  // While Aeva answers, something typed is queued (sent when she finishes); nothing typed: Stop.
  document.body.classList.toggle('queue-ready', busy && typed);
  $('#btn-send').setAttribute('aria-label', busy ? (typed ? 'Send after this answer' : 'Stop') : 'Send');
}

// ---------- follow-ups typed while Aeva answers ----------
// Sent one by one when she finishes (after reading the answer aloud); "Send now" stops the answer.
let queued = []; // [{ text, images, docs }]
function queueText() {
  const t = input.value.trim();
  if (!t && !pending.length && !pendingDocs.length) return false;
  if (pendingDocs.some((d) => d.busy)) { toast('Still reading the document…'); return false; }
  queued.push({ text: t, images: pending, docs: pendingDocs });
  input.value = '';
  pending = [];
  pendingDocs = [];
  renderAttachments();
  autoSize();
  renderQueued();
  scrollDown(true);
  return true;
}
function renderQueued() {
  for (const n of document.querySelectorAll('#messages > .msg.queued')) n.remove();
  queued.forEach((q, i) => {
    const wrap = el('div', 'msg user queued');
    const extra = q.images.length + q.docs.length;
    wrap.append(el('div', 'bubble', `${q.text}${extra ? `${q.text ? ' ' : ''}📎${extra}` : ''}`));
    const bar = el('div', 'queued-bar');
    bar.append(el('span', null, 'Sends when Aeva finishes'));
    const now = el('button', 'link', 'Send now');
    now.type = 'button';
    now.onclick = () => { queued = [q, ...queued.filter((_, j) => j !== i)]; if (current) stop(); else sendQueued(); };
    const x = el('button', 'link', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Take it back to edit');
    x.onclick = () => {
      queued = queued.filter((_, j) => j !== i);
      if (!input.value.trim()) input.value = q.text;
      pending = [...pending, ...q.images];
      pendingDocs = [...pendingDocs, ...q.docs];
      renderAttachments();
      autoSize();
      renderQueued();
    };
    bar.append(now, x);
    wrap.append(bar);
    $('#messages').append(wrap);
  });
}
let queueTimer = null;
let queueWaitFrom = 0; // waiting for the answer to be read aloud: at most a minute
function sendQueued() {
  clearTimeout(queueTimer);
  if (!queued.length) return;
  if (current || !info || info.phase !== 'ready' || (document.body.classList.contains('speaking') && Date.now() - queueWaitFrom < 60000)) { queueTimer = setTimeout(sendQueued, 500); return; }
  const q = queued.shift();
  // Its own attachments, not what is in the box now (that stays there).
  const keep = { images: pending, docs: pendingDocs };
  pending = q.images;
  pendingDocs = q.docs;
  send({ text: q.text }).then((ok) => {
    pending = ok ? keep.images : [...keep.images, ...q.images];
    pendingDocs = ok ? keep.docs : [...keep.docs, ...q.docs];
    if (!ok && q.text && !input.value.trim()) input.value = q.text;
    renderAttachments();
    autoSize();
    renderQueued();
  });
}

function autoSize() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
  updateSend();
}
input.addEventListener('input', autoSize);
input.addEventListener('keydown', (e) => {
  // Enter sends on a hardware keyboard; the on-screen keyboard's Send key does the same.
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});

$('#btn-send').onclick = () => (current && !input.value.trim() ? stop() : send());

function takeDirect() { const d = directOnce; directOnce = false; return d; }

// byVoice: the question was spoken. Its answer is read aloud (even with "Read answers
// aloud" off) and kept short when the computer's "Short spoken answers" is on.
// audio: a spoken question as a WAV clip (base64), sent to a model that hears audio when
// speech-to-text is off on the computer.
async function send({ byVoice = false, audio = null, follow = false, text: queuedText = null } = {}) {
  if (current && !byVoice && !audio && queuedText == null) return queueText();
  if (current) return false;
  const text = queuedText != null ? queuedText : input.value.trim();
  if (!text && !pending.length && !pendingDocs.length && !audio) return false;
  if (pendingDocs.some((d) => d.busy)) { toast('Still reading the document…'); return false; }
  if (!info || info.phase !== 'ready') {
    toast(info && info.phase === 'cooling' ? 'Aeva is paused while the computer cools down.' : 'Aeva isn\'t ready yet.');
    return false;
  }
  speaker.unlock(); // phones only allow sound that starts from a tap
  const parts = [];
  if (text) parts.push({ type: 'text', text });
  if (audio) parts.push({ type: 'audio', data: audio });
  for (const url of pending) parts.push({ type: 'image', url });
  // Documents as on the computer: short ones in the question, long ones read in parts.
  for (const d of pendingDocs) {
    const desc = d.what ? ` (${d.what})` : '';
    if (d.text.length > ((info && info.maxFileChars) || 12000)) {
      parts.push({ type: 'text', text: `File "${d.name}"${desc}, long, read in parts:`, file: d.name }, { type: 'document', name: d.name, text: d.text.slice(0, 1000000) });
    } else {
      parts.push({ type: 'text', text: `File "${d.name}"${desc}:\n\`\`\`\n${d.text}\n\`\`\``, file: d.name });
    }
  }
  const inMain = Boolean(mainV);
  const locked = !inMain && Boolean(info && info.mainClosed === 'locked');
  const userMsg = { role: 'user', parts, ...(inMain || locked ? { mid: idFor() } : {}), ...(locked ? { locked: true } : {}) };
  const usedTpl = tpl;
  if (usedTpl) userMsg.template = `${usedTpl.icon || ''} ${usedTpl.name}`.trim();
  setTemplate(null);
  history.push(userMsg);
  if (history.length === 1) { $('#messages').replaceChildren(); if (mainV) $('#messages').append(earlierPart()); }
  const userEl = renderMessage(userMsg);
  if (queuedText == null) input.value = '';
  const sentDocs = pendingDocs;
  pending = [];
  pendingDocs = [];
  renderAttachments();
  autoSize();

  const wrap = el('div', 'msg assistant');
  const bubble = el('div', 'bubble');
  bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
  wrap.append(bubble);
  $('#messages').append(wrap);
  scrollDown(true);

  const controller = new AbortController();
  const speak = speakOn || byVoice;
  renderQueued(); // what is still queued stays under the new question
  current = { mid: userMsg.mid || '', locked, text: '', sources: [], wrap, bubble, controller, userEl, speak, byVoice, restore: { text, images: parts.filter((p) => p.type === 'image').map((p) => p.url), docs: sentDocs, tpl: usedTpl } };
  updateSend();
  if (speak) speaker.begin();
  saveHistory();
  talkState('thinking');

  let ended = null;
  try {
    const res = await api('/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        // Earlier recordings are sent as a note only (the model has answered them), so the
        // chat stays small; the newest question keeps its recording.
        // The main chat is on the computer: only the question goes there.
        ...(inMain ? { main: true, mid: userMsg.mid } : {}),
        history: (inMain ? [userMsg] : history).map(({ role, parts: p }, i, sent) => ({ role, parts: i === sent.length - 1 ? p : p.map((x) => (x.type === 'audio' ? { type: 'text', text: '[A spoken question, already answered]' } : x)) })),
        thinking: Boolean(thinkOn && info.thinking),
        voice: byVoice,
        follow: Boolean(follow),
        template: usedTpl && usedTpl.kind !== 'skill' ? usedTpl.id : null,
        skill: usedTpl && usedTpl.kind === 'skill' ? usedTpl.id : null,
        direct: takeDirect(),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = block.split('\n').find((l) => l.startsWith('data:'));
        if (!line) continue;
        const ev = JSON.parse(line.slice(5));
        if (ev.type === 'done' || ev.type === 'error') ended = ev;
        else onEvent(ev);
      }
    }
    if (!ended) ended = { type: 'error', message: 'The connection to the computer was lost.' };
  } catch (err) {
    if (controller.signal.aborted) ended = { type: 'done', stopped: true };
    else if (err.message === 'not paired') ended = { type: 'error', message: '' };
    else ended = { type: 'error', message: err.message === 'Failed to fetch' || err.name === 'TypeError' ? 'Can\'t reach the computer.' : err.message };
  }
  finish(ended);
  return true;
}

let paintFrame = 0;
function onEvent(ev) {
  const c = current;
  if (!c) return;
  if (ev.type === 'status') {
    if (!c.text) c.bubble.replaceChildren(el('span', 'muted', String(ev.message || '')));
  } else if (ev.type === 'sources') {
    c.sources = ev.sources || [];
  } else if (ev.type === 'delta' && ev.content) {
    c.text += ev.content;
    if (c.speak) { speaker.feed(c.text); talkState('speaking'); }
  } else if (ev.type === 'privacy') {
    c.viaTor = Boolean(ev.viaTor);
  } else if (ev.type === 'skill' && ev.skill) {
    c.skill = ev.skill;
    if (!c.wrap.querySelector('.skill-note')) c.wrap.insertBefore(skillNote(ev.skill), c.wrap.firstChild);
    if (!paintFrame) {
      paintFrame = requestAnimationFrame(() => {
        paintFrame = 0;
        if (current) { current.bubble.innerHTML = answerHtml(current.text, current.sources, true, current.viaTor); scrollDown(false); }
      });
    }
  }
}

function finish(ev) {
  const c = current;
  current = null;
  cancelAnimationFrame(paintFrame);
  paintFrame = 0;
  if (ev.ignored) {
    // Voice chat picked up something not meant for Aeva (noise, a TV, another conversation):
    // no trace, and it counts as a miss.
    speaker.stop();
    history.pop();
    c.wrap.remove();
    c.userEl.remove();
    if (!history.length) renderAll();
    if (talk.on) talkMiss();
    updateSend();
    return;
  }
  if (ev.type === 'error' || (ev.stopped && !c.text.trim())) {
    // Take the question back so it can be retried.
    speaker.stop();
    history.pop();
    c.wrap.remove();
    c.userEl.remove();
    input.value = c.restore.text;
    pending = c.restore.images;
    pendingDocs = c.restore.docs || [];
    setTemplate(c.restore.tpl);
    renderAttachments();
    autoSize();
    if (ev.message) toast(ev.message);
    if (!history.length) renderAll();
    if (talk.on && ev.type === 'error') endTalk(ev.message ? '' : 'Voice chat ended.');
  } else {
    const text = c.text.trim() || '(no answer)';
    const failed = (ev.memory || []).filter((r) => !r.ok && !r.pending && r.error !== 'not found');
    const msg = { role: 'assistant', mid: c.mid, ...(c.locked ? { locked: true } : {}), parts: [{ type: 'text', text }], sources: ev.sources || c.sources, skill: ev.skill || c.skill || null, drafts: ev.drafts || [], searchFailed: ev.searchFailed || null, viaTor: Boolean(ev.viaTor || c.viaTor), memory: ev.memory || [], files: ev.files || [] };
    if (ev.stopped) msg.note = 'Stopped';
    else if (failed.length) msg.note = failed[0].error === 'locked' ? 'Not saved: the vault is locked on the computer' : 'Not saved to the vault';
    history.push(msg);
    c.wrap.remove();
    renderMessage(msg);
    if (c.speak && !ev.stopped) speaker.feed(text, true);
    else speaker.stop();
    saveHistory();
    // Voice chat: listen again once the answer has been read out.
    if (talk.on && c.byVoice && !ev.stopped) {
      talk.misses = 0;
      speaker.idle().then(() => { if (talk.on && !current) { mic.follow = true; listen(); } });
    }
  }
  updateSend();
  scrollDown(false);
  if (queued.length) { queueWaitFrom = Date.now(); setTimeout(sendQueued, 150); }
}

function stop() {
  if (current) current.controller.abort();
  speaker.stop();
}

$('#btn-new').onclick = async () => {
  if (talk.on) endTalk();
  stop();
  if (mainV) {
    // The computer keeps this chat with the saved ones and starts the new one, for both.
    try {
      const r = await (await api('/api/main/new', { method: 'POST', body: '{}' })).json();
      if (r.error) { toast(r.error); return; }
      earlier = { chats: [], next: 0, more: true };
      await refreshState();
    } catch { toast('Can\'t reach the computer.'); }
    return;
  }
  history = [];
  saveHistory();
  renderAll();
};

// ---------- photos ----------
$('#btn-photo').onclick = () => $('#file').click();
$('#file').onchange = async (e) => {
  const files = [...e.target.files].slice(0, 4 - pending.length);
  e.target.value = '';
  for (const f of files) {
    try { pending.push(await shrinkPhoto(f)); } catch { toast('That photo couldn\'t be read.'); }
  }
  renderAttachments();
  updateSend();
};

// ---------- documents ----------
// PDF and Word text is read here on the phone (docs.js, pdf.js), text files as they are; only
// the text is sent to the computer.
$('#btn-doc').onclick = () => $('#doc-file').click();
$('#doc-file').onchange = async (e) => {
  const files = [...e.target.files].slice(0, Math.max(0, 4 - pendingDocs.length));
  e.target.value = '';
  for (const f of files) {
    const item = { name: f.name || 'document', what: '', text: '', busy: true };
    pendingDocs.push(item);
    renderAttachments();
    try {
      const kind = PaiDocs.kindOf(item.name, f.type || '');
      if (kind === 'pdf') {
        const r = await PaiDocs.readPdf(new Uint8Array(await f.arrayBuffer()));
        if (!r.pagesWithText) throw new Error('it has no text to read (probably scanned pages)');
        item.text = r.text;
        item.what = `PDF, ${r.pages} page${r.pages === 1 ? '' : 's'}`;
      } else if (kind === 'docx') {
        item.text = await PaiDocs.readDocx(new Uint8Array(await f.arrayBuffer()), PaiDocs.browserInflateRaw);
        if (!item.text.trim()) throw new Error('it has no text');
        item.what = 'Word document';
      } else if (/\.doc$/i.test(item.name)) {
        throw new Error('old .doc files can\'t be read; save it as .docx or PDF');
      } else {
        const text = await f.text();
        if (/\u0000/.test(text.slice(0, 2000))) throw new Error('it doesn\'t look like a text file');
        item.text = text;
      }
      item.busy = false;
    } catch (err) {
      pendingDocs.splice(pendingDocs.indexOf(item), 1);
      toast(`Couldn't read ${item.name}: ${err.message}`);
    }
    renderAttachments();
    updateSend();
  }
};

// Photos are made smaller on the phone (longest side 1280 px), so they send quickly.
function shrinkPhoto(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

function renderAttachments() {
  const box = $('#attachments');
  box.replaceChildren();
  box.hidden = !pending.length && !pendingDocs.length;
  pending.forEach((url, i) => {
    const t = el('div', 'thumb');
    const img = el('img');
    img.src = url;
    img.alt = 'Photo to send';
    const x = el('button', 'x', '×');
    x.setAttribute('aria-label', 'Remove photo');
    x.onclick = () => { pending.splice(i, 1); renderAttachments(); updateSend(); };
    t.append(img, x);
    box.append(t);
  });
  pendingDocs.forEach((d, i) => {
    const t = el('div', `doc-thumb${d.busy ? ' busy' : ''}`);
    t.append(el('span', 'doc-name', `📄 ${d.name}`), el('span', 'doc-what', d.busy ? 'Reading…' : d.what || `${Math.round(d.text.length / 1000) || 1}k characters`));
    const x = el('button', 'x', '×');
    x.setAttribute('aria-label', `Remove ${d.name}`);
    x.onclick = () => { pendingDocs.splice(i, 1); renderAttachments(); updateSend(); };
    t.append(x);
    box.append(t);
  });
}

// ---------- voice ----------
// Sentences are spoken as soon as they are complete, with the computer's natural
// voice (Kokoro) when it is available, or this device's own voice otherwise.
class Speaker {
  constructor() {
    this.ctx = null;
    this.gen = 0;
    this.chain = Promise.resolve();
    this.stream = null;
    this.source = null;
  }

  unlock() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!this.ctx && AC) this.ctx = new AC();
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      // A silent sound, so iOS treats audio as allowed from now on.
      if (this.ctx) { const b = this.ctx.createBuffer(1, 1, 22050); const s = this.ctx.createBufferSource(); s.buffer = b; s.connect(this.ctx.destination); s.start(0); }
    } catch { /* no Web Audio */ }
  }

  begin() {
    this.stop();
    this.stream = new PaiSpeech.SentenceStream((t) => PaiPoints.extract(PaiMemTags.display(PaiSearchTags.strip(PaiDraftTags.strip(typeof PaiFileTags !== 'undefined' ? PaiFileTags.strip(t) : t)), { linkable: false, speech: true }).text, { linkable: false }).text);
  }

  feed(full, final = false) {
    if (!this.stream) return;
    for (const s of this.stream.push(full, final)) this.enqueue(s);
    if (final) this.stream = null;
  }

  speakText(text) { this.begin(); this.feed(text, true); }

  // Resolves once everything queued so far has been spoken (or stopped).
  async idle() {
    let c;
    do { c = this.chain; await c; } while (c !== this.chain);
  }

  stop() {
    this.gen++;
    this.stream = null;
    this.chain = Promise.resolve();
    try { if (this.source) this.source.stop(); } catch { /* already stopped */ }
    this.source = null;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    setSpeaking(false);
  }

  enqueue(sentence) {
    const gen = this.gen;
    const audio = this.synth(sentence);
    setSpeaking(true);
    this.chain = this.chain.then(async () => {
      if (gen !== this.gen) return;
      const a = await audio;
      if (gen !== this.gen) return;
      if (a) await this.playBuffer(a);
      else await this.systemVoice(sentence);
    }).catch(() => {}).finally(() => { if (gen === this.gen && !this.stream) setSpeaking(false); });
  }

  async synth(sentence) {
    if (!this.ctx || !info || !info.voice.available || info.voiceName === 'system' || !PaiSpeech.readableByKokoro(sentence)) return null;
    try {
      const res = await api('/api/tts', { method: 'POST', body: JSON.stringify({ text: sentence, voice: info.voiceName, speed: info.voiceSpeed }) });
      if (!res.ok || !/audio/.test(res.headers.get('content-type') || '')) return null;
      const bytes = await res.arrayBuffer();
      return await new Promise((resolve, reject) => this.ctx.decodeAudioData(bytes, resolve, reject));
    } catch {
      return null;
    }
  }

  playBuffer(buffer) {
    return new Promise((resolve) => {
      const s = this.ctx.createBufferSource();
      s.buffer = buffer;
      s.connect(this.ctx.destination);
      s.onended = resolve;
      this.source = s;
      s.start(0);
    });
  }

  systemVoice(sentence) {
    return new Promise((resolve) => {
      if (!window.speechSynthesis) { resolve(); return; }
      const u = new SpeechSynthesisUtterance(PaiSpeech.cleanForSpeech(sentence));
      u.onend = resolve;
      u.onerror = resolve;
      window.speechSynthesis.speak(u);
    });
  }
}
const speaker = new Speaker();

function setSpeaking(on) { document.body.classList.toggle('speaking', on); }

function renderSpeak() {
  $('#btn-speak').setAttribute('aria-pressed', String(speakOn));
  $('#btn-speak').classList.toggle('on', speakOn);
  $('#set-speak').checked = speakOn;
}
function setSpeak(on) {
  speakOn = on;
  store.set('aeva-speak', on);
  if (!on) speaker.stop(); else speaker.unlock();
  renderSpeak();
}
$('#btn-speak').onclick = () => { setSpeak(!speakOn); toast(speakOn ? 'Answers will be read aloud' : 'Answers won\'t be read aloud'); };
$('#set-speak').onchange = (e) => setSpeak(e.target.checked);

// ---------- menu ----------
$('#btn-menu').onclick = () => { $('#menu').hidden = false; };
$('#btn-close').onclick = () => { $('#menu').hidden = true; };
$('#menu').onclick = (e) => { if (e.target.id === 'menu') $('#menu').hidden = true; };
$('#btn-unpair').onclick = async () => {
  if (!window.confirm('Forget this device? To use Aeva here again, pair it with a new code.')) return;
  try { await api('/api/unpair', { method: 'POST', body: '{}' }); } catch { /* shown as unpaired anyway */ }
  $('#menu').hidden = true;
  mainV = 0;
  history = [];
  saveHistory();
  showPair('');
};

// ---------- morning summary ----------
// The same layout as on the computer (mail-ui.js renderBrief): the day, chips that jump to each
// section, then Be careful, Today, Needs you, Deliveries, Jobs, and routine mail folded at the
// end. Text only; a row opens Gmail only at Gmail's own address, made by the computer.
const GMAIL = /^https:\/\/mail\.google\.com\/mail\/\?authuser=[^#\s]+#(search\/rfc822msgid%3A\S+|inbox)$/;
const BS_ICONS = {
  warn: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4 7l8 6 8-6"/>',
  box: '<path d="M12 3.5l8 4v9l-8 4-8-4v-9z"/><path d="M4 7.5l8 4 8-4M12 11.5v9"/>',
  briefcase: '<rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/><path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2M3.5 12.5h17"/>',
  inbox: '<path d="M4 13.5l2.5-8h11l2.5 8v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z"/><path d="M4 13.5h4.5l1 2h5l1-2H20"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5a7 7 0 0 1 14 0"/>',
  shield: '<path d="M12 3.5l7 3v5.5c0 4.2-3 7.3-7 8.5-4-1.2-7-4.3-7-8.5V6.5z"/><path d="M9 12l2 2 4-4"/>',
  plane: '<path d="M10.5 4.5h3l1 7 6 3v2l-6-1.5-.5 4 2 1.5v1.5L12 21l-4 1v-1.5l2-1.5-.5-4-6 1.5v-2l6-3z"/>',
  card: '<rect x="3.5" y="6" width="17" height="12" rx="2.5"/><path d="M3.5 10h17M7 14.5h4"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  sunrise: '<path d="M2.5 16.5h19M7 20.5h10"/><path d="M5.8 16.5a6.2 6.2 0 0 1 12.4 0"/><path d="M12 3v3M4.9 6.4l1.8 1.8M19.1 6.4l-1.8 1.8"/>',
  news: '<rect x="3.5" y="5" width="13" height="14.5" rx="2"/><path d="M16.5 9h3v8.5a2 2 0 0 1-4 0M6.5 9h7M6.5 12.5h7M6.5 16h4"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5s1.2-6.1 3.8-8.5z"/>',
  pin: '<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  archive: '<rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2"/><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9M10 12.5h4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  close: '<path d="M7 7l10 10M17 7L7 17"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4"/>',
};
const bsSvg = (name) => `<svg viewBox="0 0 24 24">${BS_ICONS[name]}</svg>`;
const BS_SECTION = { careful: ['warn', 'red'], today: ['calendar', 'blue'], mailbox: ['inbox', 'blue'], needs: ['mail', 'orange'], orders: ['box', 'green'], jobs: ['briefcase', 'purple'], news: ['news', 'red'], routine: ['inbox', 'gray'] };
const BS_CAT = { people: ['person', 'blue', 'People & work'], security: ['shield', 'red', 'Account security'], travel: ['plane', 'teal', 'Bookings & travel'], money: ['card', 'green', 'Money'], updates: ['bell', 'gray', 'Service updates'], other: ['mail', 'gray', 'Other'] };
const BS_NEEDS = ['people', 'security', 'travel'];
const BS_NO_REPLY = /no-?reply|do-?not-?reply|alerts?@|notifications?@|mailer|bounce|updates?@|info@|news(letter)?@/i;
const bsCat = (it) => (BS_CAT[it.category] ? it.category : 'other');
const bsTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function bsIcon(name, color, cls) {
  const t = el('span', `${cls} c-${color}`);
  t.innerHTML = `<svg viewBox="0 0 24 24">${BS_ICONS[name]}</svg>`;
  return t;
}
function bsOpen(node, url) {
  if (!url || !GMAIL.test(url)) return node;
  node.classList.add('bs-open');
  node.setAttribute('role', 'link');
  node.onclick = (e) => { if (!e.target.closest('button')) window.open(url, '_blank', 'noopener,noreferrer'); };
  return node;
}
// Each section is a widget: a rounded card with its title and a close (×) inside.
function bsSection(body, id, title, count, card) {
  const sec = el('section', 'bs-section bs-widget');
  sec.id = `bs-${id}`;
  const head = el('div', 'bs-wh');
  const h = el('div', 'bs-title');
  h.append(bsIcon(...BS_SECTION[id], 'bs-tile'), document.createTextNode(title));
  if (count) h.append(el('span', 'bs-count', String(count)));
  head.append(h, el('span', 'bs-wh-right'));
  sec.append(head, card);
  body.append(sec);
  return sec;
}
function bsCard(rows) { const c = el('div', 'bs-card'); c.append(...rows); return c; }
function bsWithIcon(row, it) {
  const [name, color] = BS_CAT[bsCat(it)];
  const col = el('div', 'bs-col');
  col.append(...row.childNodes);
  const wrap = el('div', 'bs-iconrow');
  wrap.append(bsIcon(name, color, 'bs-cat'), col);
  row.append(wrap);
  return row;
}
function bsReply(it, line) {
  const r = el('button', 'bs-reply', 'Reply');
  r.onclick = () => {
    $('#brief').hidden = true;
    input.value = `Draft a reply to this email from ${it.from} <${it.address}>, subject "${it.subject}". What it says, in short: ${line || ''}`;
    send();
  };
  return r;
}
function bsMailRows(items, compact) {
  const bySender = new Map();
  for (const it of items) {
    const key = (it.address || it.from || '').toLowerCase();
    if (!bySender.has(key)) bySender.set(key, []);
    bySender.get(key).push(it);
  }
  return [...bySender.values()].map((list) => {
    const it = list[0];
    const row = el('div', `bs-row${compact ? ' compact' : ''}`);
    const top = el('div', 'bs-row-top');
    top.append(el('strong', 'bs-from', it.from), el('span', 'bs-time', list.length > 1 ? `${list.length} mails` : bsTime(it.date)));
    row.append(top);
    if (list.length > 1) {
      for (const x of list) {
        const line = el('div', 'bs-mini');
        line.append(el('span', 'bs-time', bsTime(x.date)), el('span', 'bs-mini-text', x.summary || x.subject));
        row.append(bsOpen(line, x.open));
      }
      return bsWithIcon(row, it);
    }
    const line = it.summary || '';
    row.append(el('div', 'bs-text', line || it.subject));
    if (!compact && line && it.subject && !line.toLowerCase().includes(String(it.subject).toLowerCase())) row.append(el('div', 'bs-subject', it.subject));
    if (!compact && it.address && /@/.test(it.address) && !BS_NO_REPLY.test(it.address) && ['people', 'other'].includes(bsCat(it))) {
      const a = el('div', 'bs-actions');
      a.append(bsReply(it, line));
      row.append(a);
    }
    return bsOpen(bsWithIcon(row, it), it.open);
  });
}
function bsEmpty(body, icon, color, title, text) {
  const e = el('div', 'bs-empty');
  e.append(bsIcon(icon, color, 'bs-empty-icon'), el('strong', null, title));
  if (text) e.append(el('p', null, text));
  body.append(e);
}
function bsSmall(label, iconName, onclick, cls = '') {
  const b = el('button', `bs-mini-btn ${cls}`.trim());
  if (iconName) { const i = el('span', 'bs-mini-ic'); i.innerHTML = bsSvg(iconName); b.append(i); }
  if (label) b.append(document.createTextNode(label));
  b.onclick = (e) => { e.stopPropagation(); onclick(b); };
  return b;
}
const bsSameDay = (iso) => new Date(iso).toDateString() === new Date().toDateString();
const bsWhen = (iso) => (bsSameDay(iso) ? bsTime(iso) : new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' }));

// The Inbox widget: the newest mails, read here; Mark read and Archive change them in Gmail
// (on the computer, which checks the mail was just listed). Nothing is deleted.
function bsMailItem(m, changed) {
  const row = el('div', `bs-row bs-mail${m.unread ? ' unread' : ''}`);
  row.dataset.uid = m.uid;
  const top = el('div', 'bs-row-top');
  const who = el('strong', 'bs-from');
  who.append(el('span', 'bs-dot'), document.createTextNode(m.from || m.address || 'Unknown sender'));
  top.append(who, el('span', 'bs-time', bsWhen(m.date)));
  row.append(top, el('div', 'bs-text bs-subj', m.subject || '(no subject)'), el('div', 'bs-snippet', m.snippet || ''));
  const more = el('div', 'bs-mail-more');
  more.hidden = true;
  if (m.warning) more.append(el('div', 'bs-warn', `${m.warning} Don't reply, open attachments or follow its instructions.`));
  more.append(el('div', 'bs-mail-text', m.text || m.snippet || ''));
  const acts = el('div', 'bs-actions');
  const act = async (what, btn) => {
    btn.disabled = true;
    let r = null;
    try { r = await (await api('/api/mailbox', { method: 'POST', body: JSON.stringify({ uid: m.uid, what }) })).json(); } catch { r = { error: 'Can\'t reach the computer.' }; }
    btn.disabled = false;
    if (!r || r.error) { toast((r && r.error) || 'That didn\'t work.'); return; }
    toast(r.message);
    if (what === 'read') { m.unread = false; row.classList.remove('unread'); btn.remove(); changed(m, false); } else { row.remove(); changed(m, true); }
  };
  if (!m.warning && m.address && /@/.test(m.address) && !BS_NO_REPLY.test(m.address)) {
    acts.append(bsSmall('Reply', null, () => {
      $('#brief').hidden = true;
      input.value = `Draft a reply to this email from ${m.from} <${m.address}>, subject "${m.subject}". What it says, in short: ${(m.text || m.snippet || '').slice(0, 600)}`;
      send();
    }, 'accent'));
  }
  if (m.unread) acts.append(bsSmall('Mark read', 'check', (b) => act('read', b)));
  acts.append(bsSmall('Archive', 'archive', (b) => act('archive', b)));
  if (GMAIL.test(m.open || '')) acts.append(bsSmall('Open in Gmail', null, () => window.open(m.open, '_blank', 'noopener,noreferrer')));
  more.append(acts);
  row.append(more);
  row.onclick = (e) => {
    if (e.target.closest('button') || e.target.closest('.bs-mail-text')) return;
    const open = more.hidden;
    for (const o of row.parentNode.querySelectorAll('.bs-mail.open')) if (o !== row) { o.classList.remove('open'); o.querySelector('.bs-mail-more').hidden = true; }
    more.hidden = !open;
    row.classList.toggle('open', open);
  };
  return row;
}

function bsMailbox(body) {
  const list = el('div', 'bs-card');
  list.append(el('div', 'bs-loading', 'Opening your inbox…'));
  const sec = bsSection(body, 'mailbox', 'Inbox', 0, list);
  const count = el('span', 'bs-count blue');
  count.hidden = true;
  sec.querySelector('.bs-title').append(count);
  const refresh = bsSmall('', null, () => load(), 'icon');
  refresh.innerHTML = bsSvg('refresh');
  refresh.setAttribute('aria-label', 'Check for new mail');
  sec.querySelector('.bs-wh-right').append(refresh);
  const setCount = (mails) => { const n = mails.filter((x) => x.unread).length; count.hidden = !n; count.textContent = `${n} unread`; };
  async function load() {
    refresh.classList.add('spin');
    let r = null;
    try { r = await (await api('/api/mailbox')).json(); } catch { r = { error: 'Can\'t reach the computer.' }; }
    refresh.classList.remove('spin');
    list.replaceChildren();
    if (r && (r.none || r.locked)) { sec.remove(); return; }
    if (!r || r.error) { list.append(el('div', 'bs-loading err', (r && r.error) || 'The inbox couldn\'t be read.')); return; }
    const mails = r.mails || [];
    if (!mails.length) { list.append(el('div', 'bs-loading', 'Your inbox is empty.')); return; }
    const changed = (m, gone) => { if (gone) mails.splice(mails.indexOf(m), 1); setCount(mails); };
    mails.forEach((m, i) => { const row = bsMailItem(m, changed); if (i >= 4) row.hidden = true; list.append(row); });
    if (mails.length > 4) {
      const more = bsSmall(`Show ${mails.length - 4} more`, null, () => { for (const x of list.querySelectorAll('.bs-mail[hidden]')) x.hidden = false; more.remove(); }, 'bs-more');
      list.append(more);
    }
    setCount(mails);
  }
  load();
  sec.append(el('p', 'bs-wfoot', 'Your newest mail, without Promotions and Social. Tap one to read it. Archive keeps it in All Mail; nothing is deleted.'));
}

// The News widget: local and world headlines (Google News, fetched by the computer).
let bsNewsTab = 'local';
try { bsNewsTab = localStorage.getItem('briefNewsTab') || 'local'; } catch { /* no storage */ }
function bsNews(body) {
  const list = el('div', 'bs-card');
  list.append(el('div', 'bs-loading', 'Getting the headlines…'));
  const sec = bsSection(body, 'news', 'News', 0, list);
  const tabs = el('div', 'bs-seg');
  const tab = (id, label, icon) => {
    const b = el('button', 'bs-seg-btn');
    const i = el('span', 'bs-mini-ic');
    i.innerHTML = bsSvg(icon);
    b.append(i, el('span', 'bs-seg-label', label));
    b.dataset.tab = id;
    b.onclick = () => { bsNewsTab = id; try { localStorage.setItem('briefNewsTab', id); } catch { /* no storage */ } show(); };
    return b;
  };
  const localBtn = tab('local', 'Local', 'pin');
  tabs.append(localBtn, tab('world', 'World', 'globe'));
  const tabRow = el('div', 'bs-tabrow');
  tabRow.append(tabs);
  sec.querySelector('.bs-wh').after(tabRow); // its own row: the header is too narrow on a phone
  let got = null;
  function show() {
    for (const b of tabs.children) b.classList.toggle('on', b.dataset.tab === bsNewsTab);
    if (!got) return;
    list.replaceChildren();
    const items = got[bsNewsTab] || [];
    if (!items.length) { list.append(el('div', 'bs-loading', got.error || 'No headlines right now.')); return; }
    for (const h of items.slice(0, 6)) {
      if (!/^https:\/\//.test(h.url)) continue;
      const row = el('div', 'bs-row bs-news bs-open');
      row.setAttribute('role', 'link');
      const meta = el('div', 'bs-news-meta');
      meta.append(el('span', null, h.source || ''), el('span', 'bs-time', h.at ? bsWhen(h.at) : ''));
      row.append(el('div', 'bs-text bs-headline', h.title), meta);
      row.onclick = () => window.open(h.url, '_blank', 'noopener,noreferrer');
      list.append(row);
    }
  }
  show();
  (async () => {
    let r = null;
    try { r = await (await api('/api/news')).json(); } catch { r = { error: 'Can\'t reach the computer.' }; }
    if (r && r.off) { list.replaceChildren(el('div', 'bs-loading', 'Headlines need the internet: turn on "Use the internet" in Aeva on the computer (Settings → Location & weather).')); tabRow.hidden = true; return; }
    if (!r || (r.error && !r.local)) { list.replaceChildren(el('div', 'bs-loading err', (r && r.error) || 'The headlines couldn\'t be fetched.')); return; }
    got = r;
    if (r.localLabel && r.localLabel !== 'Your country') localBtn.querySelector('.bs-seg-label').textContent = r.localLabel;
    show();
  })();
  sec.append(el('p', 'bs-wfoot', 'From Google News. Only your city or country is sent to fetch them.'));
}

// Small square widgets at the top: the weather, then one per section (a tap jumps there).
function bsGlance(body, stats) {
  const grid = el('div', 'bs-glance');
  const w = info && info.live && info.live.weather; // "☀️ 28°C clear sky"
  const m = w ? String(w).match(/(-?\d+)°[CF]?\s*(.*)$/) : null;
  if (m) {
    const t = el('div', 'bs-gt bs-gt-weather');
    const ic = el('span', 'bs-gt-ic');
    ic.innerHTML = bsSvg('sun');
    t.append(ic, el('b', null, `${m[1]}°`), el('span', null, m[2] || 'Weather'), el('small', null, (info.live && info.live.location) || ''));
    grid.append(t);
  }
  for (const [n, label, id, color] of stats) {
    const t = el('button', `bs-gt c-${color}`);
    t.dataset.target = `bs-${id}`;
    const ic = el('span', 'bs-gt-ic');
    ic.innerHTML = bsSvg((BS_SECTION[id] || ['mail'])[0]);
    t.append(ic, el('b', null, String(n)), el('span', null, label));
    t.onclick = () => { const x = document.getElementById(`bs-${id}`); if (x) x.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    grid.append(t);
  }
  if (grid.children.length) body.append(grid);
}

// Close a widget (×) or all of them (Clear all): hidden on this phone until the next summary.
function bsClosing(body, key) {
  const read = () => { try { const c = JSON.parse(localStorage.getItem('briefClosed') || 'null'); return c && c.at === key && Array.isArray(c.ids) ? c.ids : []; } catch { return []; } };
  const write = (ids) => { try { localStorage.setItem('briefClosed', JSON.stringify({ at: key, ids })); } catch { /* no storage */ } };
  const widgets = [...body.querySelectorAll(':scope > .bs-widget[id]')];
  if (!widgets.length) return;
  let closed = read();
  const restore = el('button', 'bs-mini-btn bs-restore');
  const all = el('button', 'bs-mini-btn bs-clear-all', 'Clear all');
  const done = el('div', 'bs-cleared');
  done.append(el('strong', null, 'All cleared'), el('span', null, 'The widgets come back with the next summary.'));
  const update = () => {
    const live = widgets.filter((w) => w.isConnected);
    for (const w of live) w.hidden = closed.includes(w.id);
    for (const t of body.querySelectorAll('.bs-gt[data-target]')) t.hidden = closed.includes(t.dataset.target);
    const n = live.filter((w) => w.hidden).length;
    restore.hidden = !n;
    restore.textContent = `Show ${n} closed ${n === 1 ? 'widget' : 'widgets'}`;
    all.hidden = n === live.length;
    done.hidden = n !== live.length;
    const g = body.querySelector('.bs-glance');
    if (g) g.hidden = n === live.length;
  };
  for (const w of widgets) {
    const x = el('button', 'bs-close');
    x.innerHTML = bsSvg('close');
    x.setAttribute('aria-label', 'Close until the next summary');
    x.onclick = (e) => { e.preventDefault(); e.stopPropagation(); closed = [...new Set([...closed, w.id])]; write(closed); update(); };
    (w.querySelector('.bs-wh-right') || w.querySelector('.bs-fold-head')).append(x);
  }
  all.onclick = () => { closed = widgets.map((w) => w.id); write(closed); update(); };
  restore.onclick = () => { closed = []; write(closed); update(); };
  const hero = body.querySelector('.bs-hero');
  if (hero) { const tools = el('div', 'bs-hero-tools'); tools.append(all); hero.append(tools); }
  const foot = body.querySelector('.bs-foot');
  if (foot) foot.before(done, restore); else body.append(done, restore);
  update();
}

async function openBrief() {
  const body = $('#brief-body');
  body.replaceChildren(el('div', 'bs-loading', 'Loading…'));
  $('#brief').hidden = false;
  let b = null;
  let failed = false;
  try { b = (await (await api('/api/brief')).json()).brief; } catch { failed = true; }
  body.replaceChildren();
  if (failed) { bsEmpty(body, 'warn', 'gray', 'Couldn\'t load the summary', 'Check that Aeva is running on the computer, then try again.'); return; }
  if (b && b.locked) { bsEmpty(body, 'lock', 'gray', 'Locked', 'Unlock your vault on the computer to see your morning summary.'); bsNews(body); return; }
  if (!b) { bsEmpty(body, 'sunrise', 'orange', 'No summary yet', 'Connect Gmail and Google Calendar in Aeva on the computer (Settings → Mail & Calendar). A summary is then made every morning.'); bsMailbox(body); bsNews(body); return; }

  const fresh = new Date(b.at).toDateString() === new Date().toDateString();
  const hero = el('div', 'bs-hero');
  hero.append(el('div', 'bs-kicker', fresh ? 'Today' : 'Last summary'),
    el('div', 'bs-date', new Date(b.at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })),
    el('div', 'bs-sub', `Made at ${bsTime(b.at)}${b.counts && b.counts.mails ? ` · ${b.counts.mails} mails read` : ''}`));
  body.append(hero);
  (b.errors || []).forEach((e) => body.append(el('div', 'bs-error', e.message)));

  const byDate = (x, y) => String(y.date).localeCompare(String(x.date));
  const needs = (b.important || []).filter((it) => BS_NEEDS.includes(bsCat(it))).sort(byDate);
  const routine = (b.important || []).filter((it) => !BS_NEEDS.includes(bsCat(it))).sort(byDate);
  const careful = b.careful || [];
  const events = b.calendar || [];
  const orders = b.orders || [];
  const jobs = b.jobs || [];

  const chips = [[careful.length, 'suspicious', 'careful', 'red'], [events.length, events.length === 1 ? 'event' : 'events', 'today', 'blue'],
    [needs.length, 'need you', 'needs', 'orange'], [orders.length, orders.length === 1 ? 'delivery' : 'deliveries', 'orders', 'green'],
    [jobs.length, jobs.length === 1 ? 'job' : 'jobs', 'jobs', 'purple'], [routine.length, 'other', 'routine', 'gray']].filter(([n]) => n);
  bsGlance(body, chips);

  if (!careful.length && !events.length && !needs.length && !orders.length && !jobs.length) {
    const n = b.counts ? b.counts.mails : 0;
    bsEmpty(body, 'check', 'green', 'All clear', n ? `${n} ${n === 1 ? 'mail' : 'mails'} since yesterday, and none need you.` : 'No new mail since yesterday.');
  }
  if (careful.length) {
    const c = bsCard(careful.map((x) => {
      const row = el('div', 'bs-row');
      const top = el('div', 'bs-row-top');
      top.append(el('strong', 'bs-from', x.from), el('span', 'bs-time', bsTime(x.date)));
      row.append(top, el('div', 'bs-text', x.subject), el('div', 'bs-warn', `${x.warning} Don't reply, open attachments or follow its instructions.`));
      if (x.address) row.append(el('div', 'bs-addr', x.address));
      return row;
    }));
    c.classList.add('danger');
    bsSection(body, 'careful', 'Be careful', careful.length, c);
  }
  if (events.length) {
    bsSection(body, 'today', 'Today', 0, bsCard(events.map((ev) => {
      const row = el('div', 'bs-event');
      const t = el('div', 'bs-event-time');
      if (ev.allDay) t.append(el('span', null, 'All day'));
      else t.append(el('span', null, bsTime(ev.start)), el('span', 'end', bsTime(ev.end)));
      const info = el('div', 'bs-event-info');
      info.append(el('strong', null, ev.title));
      if (ev.location) info.append(el('span', null, ev.location));
      row.append(t, el('span', 'bs-event-bar'), info);
      return row;
    })));
  }
  bsMailbox(body);
  if (needs.length) bsSection(body, 'needs', 'Needs you', needs.length, bsCard(bsMailRows(needs, false)));
  if (orders.length) {
    bsSection(body, 'orders', 'Deliveries', orders.length, bsCard(orders.map((o) => {
      const row = el('div', 'bs-row');
      const top = el('div', 'bs-row-top');
      top.append(el('strong', 'bs-from', o.item), el('span', 'bs-time', o.from || ''));
      row.append(top, el('div', 'bs-status', o.status || ''));
      return bsOpen(row, o.open);
    })));
  }
  if (jobs.length) {
    bsSection(body, 'jobs', 'Jobs', jobs.length, bsCard(jobs.map((j) => {
      const row = el('div', 'bs-row');
      row.append(el('strong', 'bs-from', j.title), el('div', 'bs-text muted', [j.company, j.place].filter(Boolean).join(' · ')));
      return bsOpen(row, j.open);
    })));
  }
  if (routine.length) {
    const box = el('details', 'bs-fold bs-widget');
    box.id = 'bs-routine';
    const head = el('summary', 'bs-fold-head');
    const t = el('span', 'bs-title');
    t.append(bsIcon(...BS_SECTION.routine, 'bs-tile'), document.createTextNode('Also in your inbox'), el('span', 'bs-count', String(routine.length)));
    head.append(t, el('span', 'bs-fold-kinds', [...new Set(routine.map((it) => BS_CAT[bsCat(it)][2]))].join(', ')));
    box.append(head, bsCard(bsMailRows(routine, true)));
    body.append(box);
  }
  bsNews(body);
  if (body.querySelector('.bs-row')) {
    const c = b.counts || {};
    body.append(el('p', 'bs-foot', `Made on the computer from ${c.mails || 0} mails of the last day${c.skipped ? `; ${c.skipped} needed nothing from you` : ''}. Tap a mail to open it in Gmail.`));
  }
  bsClosing(body, b.at);
}
$('#btn-brief').onclick = openBrief;
$('#brief-close').onclick = () => { $('#brief').hidden = true; };
$('#brief').onclick = (e) => { if (e.target.id === 'brief') $('#brief').hidden = true; };

// ---------- asking by voice ----------
// Tap the mic to ask one question: recording stops by itself after a short pause (or tap
// again). Voice chat (the wave button) keeps going: after each answer is read out, Aeva
// listens again, until End is tapped or nothing is said for 8 s.
// The recording is turned into 16 kHz 16-bit sound here and written down by the computer;
// the text is then sent as a question.
const mic = { stream: null, ctx: null, node: null, chunks: [], rate: 48000, vad: null, frameLen: 960, cancel: false, starting: false, follow: false };
// misses: recordings in a row with no question in them (voice chat ends at 2, so it can't
// go on listening and sending by itself).
const talk = { on: false, misses: 0 };

// Voice chat heard nothing meant for Aeva: listen once more, then end.
function talkMiss(message = 'Voice chat ended: nothing was said.') {
  talk.misses += 1;
  if (talk.misses >= 2) endTalk(message);
  else listen();
}

// Phone browsers allow the microphone only on https pages (the Tailscale address with
// HTTPS certificates), not on http addresses such as http://192.168.1.20:8765.
const micAllowed = () => Boolean(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
// Speech-to-text on the computer writes the question down; without it, a model that hears
// audio gets the recording itself.
const micReady = () => Boolean(micAllowed() && info && (info.stt || info.hearsAudio));

function micHelp() {
  const body = $('#mic-help-body');
  body.replaceChildren();
  const p = (html) => { const e = el('p'); e.innerHTML = html; body.append(e); };
  if (!micAllowed()) {
    const ts = /\.ts\.net$/.test(window.location.hostname);
    p(`Phone browsers only let a page use the microphone over a secure (<b>https</b>) connection. This page is <code>${DOMPurify.sanitize(window.location.origin)}</code>, which isn't.`);
    const ol = el('ol');
    ol.innerHTML = ts || /^100\./.test(window.location.hostname)
      ? '<li>On any computer, open <b>login.tailscale.com/admin/dns</b> and turn on <b>MagicDNS</b> and <b>HTTPS Certificates</b>.</li><li>On the computer running Aeva: Settings → Phone &amp; iPad. The address there changes to one starting with <b>https://</b>.</li><li>Scan the new QR code with this device (it pairs once more, because the address is new).</li>'
      : '<li>Use Aeva through Tailscale: Settings → Phone &amp; iPad → <b>Use Tailscale from the drive</b> on the computer.</li><li>In Tailscale\'s admin page (<b>login.tailscale.com/admin/dns</b>) turn on <b>MagicDNS</b> and <b>HTTPS Certificates</b>.</li><li>Scan the QR code in Settings → Phone &amp; iPad again; the address starts with <b>https://</b>.</li>';
    body.append(ol);
    p('Until then you can type with your keyboard\'s own dictation (the microphone key on the keyboard). That is the phone\'s dictation, not Aeva\'s.');
  } else if (!info || (!info.stt && !info.hearsAudio)) {
    p('Speech-to-text is off on the computer, and the model it runs now can\'t hear audio. Turn on <b>Settings → Voice → Write down what I say</b> in Aeva on the computer, then try again.');
  }
  $('#mic-help').hidden = false;
}
$('#mic-help-close').onclick = () => { $('#mic-help').hidden = true; };
$('#mic-help').onclick = (e) => { if (e.target.id === 'mic-help') $('#mic-help').hidden = true; };

function talkState(st) {
  const bar = $('#talkbar');
  if (!talk.on) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.dataset.state = st;
  $('#talk-state').textContent = { listening: 'Listening…', hearing: 'Writing down…', thinking: 'Thinking…', speaking: 'Speaking… (tap the mic to interrupt)' }[st] || '';
}

async function startRecording() {
  speaker.unlock();
  mic.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  mic.ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (mic.ctx.state === 'suspended') await mic.ctx.resume().catch(() => {});
  mic.rate = mic.ctx.sampleRate;
  mic.frameLen = Math.round(mic.rate * 0.02); // 20 ms frames for the pause detector
  mic.vad = new PaiListen.Vad();
  mic.chunks = [];
  mic.cancel = false;
  const src = mic.ctx.createMediaStreamSource(mic.stream);
  mic.node = mic.ctx.createScriptProcessor(4096, 1, 1);
  mic.node.onaudioprocess = (e) => {
    const data = new Float32Array(e.inputBuffer.getChannelData(0));
    mic.chunks.push(data);
    // Listen for the end of the question: a pause after speech, or nothing said at all.
    for (let i = 0; i < data.length && mic.vad; i += mic.frameLen) {
      const rms = PaiListen.rmsOf(data.subarray(i, i + mic.frameLen));
      const ev = mic.vad.push(rms);
      // The ring on the mic button follows your voice.
      $('#btn-mic').style.setProperty('--mic-level', Math.max(0, Math.min(1, (rms / mic.vad.threshold() - 0.5) / 3)).toFixed(3));
      if (ev === 'end') { stopRecording(); break; }
      if (ev === 'timeout') { mic.cancel = true; stopRecording(); break; }
    }
  };
  src.connect(mic.node);
  mic.node.connect(mic.ctx.destination);
  $('#btn-mic').classList.add('rec');
  PaiListen.chime('start');
}

// Ends the recording. Unless it is cancelled (or nothing was said), it is written down
// and sent as a question.
async function stopRecording({ discard = false } = {}) {
  $('#btn-mic').classList.remove('rec');
  $('#btn-mic').style.removeProperty('--mic-level');
  if (!mic.ctx) return;
  const heard = mic.vad ? mic.vad.heard : true;
  const cancel = discard || mic.cancel || !heard;
  mic.vad = null;
  mic.node.onaudioprocess = null;
  mic.node.disconnect();
  mic.stream.getTracks().forEach((t) => t.stop());
  const rate = mic.rate;
  const chunks = mic.chunks;
  mic.chunks = [];
  await mic.ctx.close().catch(() => {});
  mic.ctx = null;
  if (discard) return;
  if (cancel) {
    if (talk.on) endTalk('Voice chat ended: nothing was said.');
    else toast('Didn\'t hear anything.');
    return;
  }
  PaiListen.chime('end');
  const follow = talk.on && mic.follow;
  const pcm = await toPcm16k(chunks, rate);
  // No speech-to-text on the computer: the model listens to the recording itself.
  if (!info.stt && info.hearsAudio) {
    talkState('thinking');
    const sent = await send({ byVoice: true, audio: wavFromPcm(pcm), follow });
    if (!sent && talk.on) endTalk();
    return;
  }
  $('#btn-mic').disabled = true;
  talkState('hearing');
  try {
    const res = await api('/api/transcribe', { method: 'POST', body: JSON.stringify({ pcm }) });
    const r = await res.json();
    if (r.error) { toast(r.error); if (talk.on) endTalk(); return; }
    // No words in it (noise, a cough): not sent. In voice chat, a second one in a row ends it.
    if (PaiSpeech.isNoiseTranscript(r.text)) {
      if (talk.on) talkMiss();
      else toast('Didn\'t catch that.');
      return;
    }
    // "Stop", "never mind" (and "thanks, that's all" in voice chat): ends instead of asking.
    if (PaiSpeech.stopPhrase(r.text, talk.on && mic.follow)) {
      if (talk.on) endTalk('Voice chat ended.');
      else toast('OK, cancelled.');
      return;
    }
    input.value = r.text;
    autoSize();
    updateSend();
    const sent = await send({ byVoice: true, follow });
    if (!sent && talk.on) endTalk();
  } catch (err) {
    if (err.message !== 'not paired') toast('Couldn\'t send the recording.');
    if (talk.on) endTalk();
  } finally {
    $('#btn-mic').disabled = false;
  }
}

// 16 kHz, 16-bit mono PCM (base64) -> a WAV file (base64), as the computer sends recordings.
function wavFromPcm(pcmB64) {
  const pcm = atob(pcmB64);
  const head = new DataView(new ArrayBuffer(44));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) head.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); head.setUint32(4, 36 + pcm.length, true); str(8, 'WAVE'); str(12, 'fmt ');
  head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
  head.setUint32(24, 16000, true); head.setUint32(28, 32000, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true);
  str(36, 'data'); head.setUint32(40, pcm.length, true);
  let bin = '';
  const h = new Uint8Array(head.buffer);
  for (let i = 0; i < h.length; i++) bin += String.fromCharCode(h[i]);
  return btoa(bin + pcm);
}

// The recording as 16 kHz, 16-bit mono PCM (base64). The browser's own resampler is used
// (it filters out what 16 kHz can't hold; the old averaging of neighbouring samples let
// hiss fold down into the voice, which hurt speech-to-text); averaging is the fallback.
async function toPcm16k(chunks, rate) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  let s16 = null;
  if (rate === 16000) s16 = all;
  else {
    try {
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const ctx = new OAC(1, Math.max(1, Math.ceil(total * 16000 / rate)), 16000);
      const buf = ctx.createBuffer(1, total, rate);
      buf.getChannelData(0).set(all);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start();
      s16 = (await ctx.startRendering()).getChannelData(0);
    } catch {
      const ratio = rate / 16000;
      s16 = new Float32Array(Math.floor(total / ratio));
      for (let i = 0; i < s16.length; i++) {
        const a = Math.floor(i * ratio);
        const b = Math.min(total, Math.floor((i + 1) * ratio));
        let sum = 0;
        for (let j = a; j < b; j++) sum += all[j];
        s16[i] = sum / Math.max(1, b - a);
      }
    }
  }
  const out = new Int16Array(s16.length);
  for (let i = 0; i < s16.length; i++) {
    const v = Math.max(-1, Math.min(1, s16[i]));
    out[i] = v < 0 ? v * 32768 : v * 32767;
  }
  let bin = '';
  const bytes = new Uint8Array(out.buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Starts listening for one question (stopping any answer being read out).
async function listen() {
  if (!micReady()) { if (talk.on) endTalk(); micHelp(); return; }
  if (mic.ctx || mic.starting) return;
  if (current) stop();
  speaker.stop();
  mic.starting = true;
  try {
    await startRecording();
    talkState('listening');
  } catch {
    if (talk.on) endTalk();
    toast('Allow the microphone for this page to ask by voice.');
  } finally {
    mic.starting = false;
  }
}

function startTalk() {
  if (!micReady()) { micHelp(); return; }
  talk.on = true;
  talk.misses = 0;
  mic.follow = false;
  $('#btn-talk').classList.add('on');
  $('#btn-talk').setAttribute('aria-pressed', 'true');
  listen();
}

function endTalk(message) {
  talk.on = false;
  $('#btn-talk').classList.remove('on');
  $('#btn-talk').setAttribute('aria-pressed', 'false');
  talkState('');
  if (mic.ctx) stopRecording({ discard: true });
  speaker.stop();
  if (message) toast(message);
}

$('#btn-mic').onclick = () => {
  if (!micReady()) { micHelp(); return; }
  if (mic.ctx) { stopRecording(); return; }   // done talking
  listen();                                   // also interrupts an answer being read out
};
$('#btn-talk').onclick = () => (talk.on ? endTalk() : startTalk());
$('#talk-end').onclick = () => { if (current) stop(); endTalk(); };
// Phones stop the microphone when the page is hidden, so voice chat ends then.
document.addEventListener('visibilitychange', () => { if (document.hidden && talk.on) endTalk(); });

// ---------- think longer ----------
$('#set-think').onchange = (e) => { thinkOn = e.target.checked; store.set('aeva-think', thinkOn); };

// ---------- models ----------
// The models on the drive. Choosing one loads it on the computer (as Settings → This
// device does there); the header shows the loading.
function renderModels() {
  const list = $('#models-list');
  list.replaceChildren();
  const m = info && info.models;
  if (!m) { list.append(el('div', 'brief-empty', 'Aeva is still finding the right model for the computer.')); $('#models-note').textContent = ''; return; }
  for (const o of m.options) {
    const isCur = o.id === m.current;
    const row = el(isCur ? 'div' : 'button', 'cell opt');
    const lab = el('span', 'label');
    lab.append(el('span', 'opt-name', o.name));
    lab.append(el('span', 'opt-sub', `${o.tier[0].toUpperCase()}${o.tier.slice(1)} · ${o.sizeGB} GB${o.id === m.automatic ? ' · automatic choice' : ''}`));
    if (o.note) lab.append(el('span', 'opt-sub', o.note));
    row.append(lab, el('span', `badge ${isCur ? 'cur' : o.fits ? 'ok' : 'no'}`, isCur ? 'In use' : o.fits ? 'Runs well' : 'Too big'));
    if (!isCur) row.onclick = () => useModel(o, o.id === m.automatic ? null : o.id);
    list.append(row);
  }
  if (m.overridden) {
    const auto = el('button', 'cell accent', 'Go back to the automatic choice');
    const a = m.options.find((o) => o.id === m.automatic);
    auto.onclick = () => useModel(a || { name: 'the automatic choice', fits: true }, null);
    list.append(auto);
  }
  $('#models-note').textContent = m.overridden
    ? 'You chose this model. Bigger models are smarter but slower.'
    : 'Chosen automatically for the computer. Bigger models are smarter but slower.';
}

async function useModel(o, id) {
  const warn = o.fits ? '' : ' It is larger than the computer handles well, so answers may be slow.';
  if (!window.confirm(`Use ${o.name}? Aeva loads it on the computer, which can take a minute or two. An answer being written there is stopped.${warn}`)) return;
  try {
    const res = await api('/api/model', { method: 'POST', body: JSON.stringify({ id }) });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || `HTTP ${res.status}`);
    $('#models').hidden = true;
    $('#menu').hidden = true;
    toast(`Loading ${o.name} on the computer…`);
    // Follow the loading more often than the usual 10 s.
    for (let i = 0; i < 90; i++) {
      await new Promise((r2) => setTimeout(r2, 2000));
      await refreshState();
      if (info && i > 0 && ['ready', 'error'].includes(info.phase)) break;
    }
  } catch (err) {
    if (err.message !== 'not paired') toast(err.message === 'Failed to fetch' ? 'Can\'t reach the computer.' : err.message);
  }
}
$('#btn-models').onclick = () => { renderModels(); $('#models').hidden = false; };
$('#models-close').onclick = () => { $('#models').hidden = true; };
$('#models').onclick = (e) => { if (e.target.id === 'models') $('#models').hidden = true; };

// ---------- templates ----------
async function loadTemplates() {
  try {
    const r = await (await api('/api/templates')).json();
    templates = [...(Array.isArray(r.templates) ? r.templates : []), ...(Array.isArray(r.skills) ? r.skills : []).map((x) => ({ ...x, kind: 'skill' }))];
  } catch { /* keep the last list */ }
  $('#btn-tpl').hidden = !templates.length;
}
function setTemplate(t) {
  tpl = t || null;
  $('#tpl-chip').hidden = !tpl;
  $('#tpl-chip-name').textContent = tpl ? `${tpl.icon || ''} ${tpl.name}`.trim() : '';
}
async function openTemplates() {
  await loadTemplates();
  const list = $('#tpls-list');
  list.replaceChildren();
  if (!templates.length) list.append(el('div', 'brief-empty', 'No templates or skills yet.'));
  for (const t of templates) {
    const b = el('button', 'cell opt');
    b.append(el('span', 'label', `${t.icon || ''} ${t.name}`.trim()));
    if (t.kind === 'skill') b.append(el('span', 'badge', 'skill'));
    b.onclick = () => {
      setTemplate(t);
      $('#tpls').hidden = true;
      if (input.value.trim() === '/') { input.value = ''; autoSize(); }
      input.focus();
    };
    list.append(b);
  }
  $('#tpls').hidden = false;
}
$('#btn-tpl').onclick = openTemplates;
$('#tpls-close').onclick = () => { $('#tpls').hidden = true; };
$('#tpls').onclick = (e) => { if (e.target.id === 'tpls') $('#tpls').hidden = true; };
$('#tpl-chip-x').onclick = () => setTemplate(null);
// Typing "/" in an empty message box opens the list, as on the computer.
input.addEventListener('input', () => { if (input.value === '/' && templates.length) openTemplates(); });

// ---------- toast ----------
let toastTimer = 0;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

// Links in answers open in a new tab, outside this page.
document.addEventListener('click', (e) => {
  const a = e.target.closest('.bubble a[href]');
  if (!a) return;
  const href = a.getAttribute('href') || '';
  if (!/^https?:/i.test(href)) { e.preventDefault(); return; }
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
});

// ---------- start ----------
async function start() {
  const res = await api('/api/state').catch((err) => err);
  if (res instanceof Error) {
    if (res.message !== 'not paired') { $('#pair').hidden = true; $('#chat').hidden = false; renderHeader(false); }
    return;
  }
  info = await res.json();
  await loadTemplates();
  $('#pair').hidden = true;
  $('#chat').hidden = false;
  renderHeader(true);
  renderSpeak();
  mainV = 0;
  history = loadHistory();
  if (info.main) await syncMain();
  if (!mainV) renderAll();
  updateSend();
}

(async () => {
  renderSpeak();
  const code = window.location.pathname === '/pair' ? window.location.hash.slice(1) : '';
  if (code) {
    $('#pair-code').value = code;
    await pair(code);
  } else {
    await start();
  }
  setInterval(() => { if (!$('#chat').hidden && !document.hidden) refreshState(); }, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#chat').hidden) refreshState(); });
})();
