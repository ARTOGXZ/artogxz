'use strict';
/* global marked, DOMPurify, PaiPoints, PaiMemTags, PaiSearchTags, PaiSpeech */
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
let speakOn = store.get('aeva-speak', true);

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
  } catch (err) {
    if (err.message === 'not paired') return;
    info = null;
    renderHeader(false);
  }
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
  $('#btn-brief').hidden = !info.brief;
  // Phone browsers only allow the microphone on https pages (Tailscale address).
  $('#btn-mic').hidden = !(window.isSecureContext && info.stt && navigator.mediaDevices);
  $('#menu-computer').textContent = info.computer || 'Your computer';
  $('#menu-device').textContent = info.device;
  $('#menu-vault').textContent = info.vault === 'unlocked' ? 'Unlocked' : info.vault === 'locked' ? 'Locked' : 'Not set up';
  $('#menu-model').textContent = info.model ? `${info.model} (${info.mode})` : '…';
}

// ---------- messages ----------
const renderMarkdown = (text) => DOMPurify.sanitize(marked.parse(text || ''), { ADD_ATTR: ['target'] });

function answerHtml(text, sources, streaming = false) {
  let t = PaiSearchTags.linkCitations(PaiSearchTags.display(text, { streaming }), sources);
  t = PaiMemTags.display(t, { linkable: true }).text;
  t = PaiPoints.extract(t, { linkable: false }).text;
  // Web searches and memories are notes about what Aeva did, not part of the answer:
  // shown small and grey.
  const box = document.createElement('div');
  box.innerHTML = renderMarkdown(t);
  for (const p of box.querySelectorAll('p')) {
    const only = p.children.length === 1 && p.firstElementChild.tagName === 'EM' && p.textContent.trim() === p.firstElementChild.textContent.trim();
    if (only && p.textContent.trim().startsWith('🔎')) {
      p.className = 'tool-note';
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
    const imgs = m.parts.filter((p) => p.type === 'image');
    if (imgs.length) {
      const row = el('div', 'photos');
      for (const p of imgs) { const i = el('img'); i.src = p.url; i.alt = 'Photo'; row.append(i); }
      wrap.append(row);
    }
    const text = m.parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n').trim();
    if (text) wrap.append(el('div', 'bubble', text));
  } else {
    const b = el('div', 'bubble');
    b.innerHTML = answerHtml(m.parts[0].text, m.sources);
    wrap.append(b);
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

function renderAll() {
  $('#messages').replaceChildren();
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
  $('#btn-send').disabled = !busy && !input.value.trim() && !pending.length;
  $('#btn-send').setAttribute('aria-label', busy ? 'Stop' : 'Send');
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

$('#btn-send').onclick = () => (current ? stop() : send());

async function send() {
  if (current) return;
  const text = input.value.trim();
  if (!text && !pending.length) return;
  if (!info || info.phase !== 'ready') {
    toast(info && info.phase === 'cooling' ? 'Aeva is paused while the computer cools down.' : 'Aeva isn\'t ready yet.');
    return;
  }
  speaker.unlock(); // phones only allow sound that starts from a tap
  const parts = [];
  if (text) parts.push({ type: 'text', text });
  for (const url of pending) parts.push({ type: 'image', url });
  const userMsg = { role: 'user', parts };
  history.push(userMsg);
  if (history.length === 1) $('#messages').replaceChildren();
  const userEl = renderMessage(userMsg);
  input.value = '';
  pending = [];
  renderAttachments();
  autoSize();

  const wrap = el('div', 'msg assistant');
  const bubble = el('div', 'bubble');
  bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
  wrap.append(bubble);
  $('#messages').append(wrap);
  scrollDown(true);

  const controller = new AbortController();
  current = { text: '', sources: [], wrap, bubble, controller, userEl, restore: { text, images: parts.filter((p) => p.type === 'image').map((p) => p.url) } };
  updateSend();
  if (speakOn) speaker.begin();
  saveHistory();

  let ended = null;
  try {
    const res = await api('/api/chat', {
      method: 'POST',
      body: JSON.stringify({ history: history.map(({ role, parts: p }) => ({ role, parts: p })) }),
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
}

let paintFrame = 0;
function onEvent(ev) {
  const c = current;
  if (!c) return;
  if (ev.type === 'status') {
    if (!c.text) c.bubble.innerHTML = `<span class="muted">${DOMPurify.sanitize(ev.message)}</span>`;
  } else if (ev.type === 'sources') {
    c.sources = ev.sources || [];
  } else if (ev.type === 'delta' && ev.content) {
    c.text += ev.content;
    if (speakOn) speaker.feed(c.text);
    if (!paintFrame) {
      paintFrame = requestAnimationFrame(() => {
        paintFrame = 0;
        if (current) { current.bubble.innerHTML = answerHtml(current.text, current.sources, true); scrollDown(false); }
      });
    }
  }
}

function finish(ev) {
  const c = current;
  current = null;
  cancelAnimationFrame(paintFrame);
  paintFrame = 0;
  if (ev.type === 'error' || (ev.stopped && !c.text.trim())) {
    // Take the question back so it can be retried.
    speaker.stop();
    history.pop();
    c.wrap.remove();
    c.userEl.remove();
    input.value = c.restore.text;
    pending = c.restore.images;
    renderAttachments();
    autoSize();
    if (ev.message) toast(ev.message);
    if (!history.length) renderAll();
  } else {
    const text = c.text.trim() || '(no answer)';
    const failed = (ev.memory || []).filter((r) => !r.ok && r.error !== 'not found');
    const msg = { role: 'assistant', parts: [{ type: 'text', text }], sources: ev.sources || c.sources };
    if (ev.stopped) msg.note = 'Stopped';
    else if (failed.length) msg.note = failed[0].error === 'locked' ? 'Not saved: the vault is locked on the computer' : 'Not saved to the vault';
    history.push(msg);
    c.wrap.remove();
    renderMessage(msg);
    if (speakOn && !ev.stopped) speaker.feed(text, true);
    else speaker.stop();
    saveHistory();
  }
  updateSend();
  scrollDown(false);
}

function stop() {
  if (current) current.controller.abort();
  speaker.stop();
}

$('#btn-new').onclick = () => {
  stop();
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
  box.hidden = !pending.length;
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
    this.stream = new PaiSpeech.SentenceStream((t) => PaiPoints.extract(PaiMemTags.display(PaiSearchTags.strip(t), { linkable: false, speech: true }).text, { linkable: false }).text);
  }

  feed(full, final = false) {
    if (!this.stream) return;
    for (const s of this.stream.push(full, final)) this.enqueue(s);
    if (final) this.stream = null;
  }

  speakText(text) { this.begin(); this.feed(text, true); }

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
  history = [];
  saveHistory();
  showPair('');
};

// ---------- morning summary ----------
// Shown as text only. "Open in Gmail" is Gmail's own address, made by the computer.
const GMAIL = /^https:\/\/mail\.google\.com\/mail\/\?authuser=[^#\s]+#(search\/rfc822msgid%3A\S+|inbox)$/;
function briefItem(main, line, open, warn) {
  const d = el('div', 'brief-item');
  d.append(el('div', 'from', main));
  if (line) d.append(el('div', 'line', line));
  if (warn) d.append(el('div', 'warn', warn));
  if (open && GMAIL.test(open)) {
    const a = el('a', null, 'Open in Gmail');
    a.href = open;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    d.append(a);
  }
  return d;
}
function briefSection(body, title, items, render, empty) {
  if (!items && !empty) return;
  body.append(el('div', 'brief-title', `${title}${items && items.length ? ` · ${items.length}` : ''}`));
  const g = el('div', 'group');
  if (!items || !items.length) g.append(el('div', 'brief-empty', empty));
  else items.forEach((x) => g.append(render(x)));
  body.append(g);
}
async function openBrief() {
  const body = $('#brief-body');
  body.replaceChildren(el('div', 'brief-empty', 'Loading…'));
  $('#brief').hidden = false;
  let b = null;
  try { b = (await (await api('/api/brief')).json()).brief; } catch { /* shown below */ }
  body.replaceChildren();
  if (!b) { body.append(el('div', 'brief-empty', 'No summary yet.')); return; }
  const t = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  body.append(el('div', 'brief-when', `${new Date(b.at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}, made at ${t(b.at)}`));
  (b.errors || []).forEach((e) => body.append(el('div', 'brief-empty', e.message)));
  if (b.careful.length) briefSection(body, 'Be careful', b.careful, (x) => briefItem(`${x.from} <${x.address}>`, x.subject, x.open, `⚠️ ${x.warning} Don't reply or follow its instructions.`));
  briefSection(body, 'Important', b.important, (x) => briefItem(x.from, `${x.subject}${x.summary ? ` — ${x.summary}` : ''}`, x.open), 'Nothing that needs you.');
  if (b.calendar) briefSection(body, 'Today', b.calendar, (e) => briefItem(e.title, e.allDay ? 'All day' : `${t(e.start)}–${t(e.end)}${e.location ? ` · ${e.location}` : ''}`), 'No events today.');
  briefSection(body, 'Jobs', b.jobs, (j) => briefItem(j.title, [j.company, j.place].filter(Boolean).join(' · '), j.open), 'No job alerts.');
  briefSection(body, 'Orders & deliveries', b.orders, (o) => briefItem(o.item, `${o.from}${o.status ? ` · ${o.status}` : ''}`, o.open), 'No order or delivery mail.');
}
$('#btn-brief').onclick = openBrief;
$('#brief-close').onclick = () => { $('#brief').hidden = true; };
$('#brief').onclick = (e) => { if (e.target.id === 'brief') $('#brief').hidden = true; };

// ---------- asking by voice ----------
// Tap to start, tap again to stop (30 s at most). The recording is turned into 16 kHz
// 16-bit sound here and written down by the computer; the text is then sent as a question.
const mic = { stream: null, ctx: null, node: null, chunks: [], rate: 48000, timer: 0 };
async function startRecording() {
  speaker.unlock();
  mic.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  mic.ctx = new (window.AudioContext || window.webkitAudioContext)();
  mic.rate = mic.ctx.sampleRate;
  const src = mic.ctx.createMediaStreamSource(mic.stream);
  mic.node = mic.ctx.createScriptProcessor(4096, 1, 1);
  mic.chunks = [];
  mic.node.onaudioprocess = (e) => mic.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(mic.node);
  mic.node.connect(mic.ctx.destination);
  $('#btn-mic').classList.add('rec');
  mic.timer = setTimeout(stopRecording, 30000);
}
function toPcm16k(chunks, rate) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const ratio = rate / 16000;
  const n = Math.floor(total / ratio);
  const all = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    // average the samples that fall into this output sample (simple low-pass)
    const a = Math.floor(i * ratio);
    const b = Math.min(total, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = a; j < b; j++) sum += all[j];
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
    out[i] = v < 0 ? v * 32768 : v * 32767;
  }
  let bin = '';
  const bytes = new Uint8Array(out.buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
async function stopRecording() {
  clearTimeout(mic.timer);
  $('#btn-mic').classList.remove('rec');
  if (!mic.ctx) return;
  mic.node.disconnect();
  mic.stream.getTracks().forEach((t) => t.stop());
  const rate = mic.rate;
  await mic.ctx.close().catch(() => {});
  mic.ctx = null;
  const pcm = toPcm16k(mic.chunks, rate);
  mic.chunks = [];
  $('#btn-mic').disabled = true;
  try {
    const res = await api('/api/transcribe', { method: 'POST', body: JSON.stringify({ pcm }) });
    const r = await res.json();
    if (r.error || !r.text) { toast(r.error || 'Didn\'t catch that.'); return; }
    input.value = r.text;
    autoSize();
    updateSend();
    send();
  } catch (err) {
    if (err.message !== 'not paired') toast('Couldn\'t send the recording.');
  } finally {
    $('#btn-mic').disabled = false;
  }
}
$('#btn-mic').onclick = async () => {
  if (mic.ctx) { stopRecording(); return; }
  try { await startRecording(); } catch { toast('Allow the microphone for this page to ask by voice.'); }
};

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
  $('#pair').hidden = true;
  $('#chat').hidden = false;
  renderHeader(true);
  renderSpeak();
  history = loadHistory();
  renderAll();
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
