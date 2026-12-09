'use strict';
/* global pai, $, el, toast, app, settings, saveSetting, openSheet, history, goTo */
// answerHtml is app.js's; reached through window since this file has its own scope.
// Mail & Calendar: the settings page, the morning summary sheet, and the confirm cards for
// calendar changes in the chat. Mail text is only ever shown as text (textContent), never
// as HTML, and nothing here is a link: "Open in Gmail" asks the app to open Gmail itself.
// Wrapped in its own scope: the window's scripts share one global scope.
(function () {

// ---------- settings page ----------
const steps = (items) => {
  const ol = el('ol', 'steps');
  for (const t of items) ol.append(el('li', null, t));
  return ol;
};

function cell(labelText, control) {
  const c = el('label', 'cell stack');
  c.append(el('span', 'label', labelText), control);
  return c;
}

function field(type, placeholder, value = '') {
  const i = el('input', 'field');
  i.type = type;
  i.placeholder = placeholder;
  i.value = value;
  i.autocomplete = 'off';
  i.spellcheck = false;
  return i;
}

function actionCell(text, cls, onclick) {
  const b = el('button', `cell ${cls || 'accent'}`);
  b.append(el('span', 'label', text));
  b.onclick = onclick;
  return b;
}

async function busy(button, fn) {
  const label = button.querySelector('.label') || button;
  const was = label.textContent;
  button.disabled = true;
  label.textContent = 'Working…';
  try { await fn(); } finally { button.disabled = false; label.textContent = was; }
}

async function renderAccountsPage() {
  const body = $('#accounts-body');
  const a = await pai.accounts('get');
  body.replaceChildren();
  if (!a.keystore) {
    body.append(el('p', 'footnote warn-text', 'This computer has no secure place to keep passwords, so Mail & Calendar can\'t be used here.'));
    return;
  }

  // Gmail
  body.append(el('p', 'group-title', 'Gmail'));
  const g = el('div', 'group');
  if (a.gmail) {
    const row = el('div', 'cell');
    row.append(el('span', 'label', a.gmail.user), el('span', 'badge ok', 'Connected'));
    g.append(row, actionCell('Disconnect Gmail', 'danger', async () => { await pai.accounts('gmailDisconnect'); renderAccountsPage(); }));
    body.append(g, el('p', 'footnote', 'Read-only: Aeva can\'t send, delete, move or mark mail as read. Promotions and Social are never downloaded. Links in mail are removed and never opened.'));
  } else {
    const user = field('email', 'you@gmail.com');
    const pw = field('password', '16-letter app password');
    g.append(cell('Gmail address', user), cell('App password', pw));
    const connect = actionCell('Connect Gmail', 'accent', () => busy(connect, async () => {
      const r = await pai.accounts('gmailConnect', user.value, pw.value);
      if (r.error) { toast(r.error, 'error', 8000); return; }
      pw.value = '';
      toast('Gmail connected.', 'ok');
      renderAccountsPage();
    }));
    g.append(connect);
    body.append(g);
    const help = el('div', 'footnote');
    help.append(el('span', null, 'Google needs an app password for this (your normal password won\'t work):'), steps([
      'Turn on 2-Step Verification in your Google Account (Security).',
      'Open myaccount.google.com/apppasswords, name it "Aeva" and create it.',
      'Copy the 16 letters here. You can remove it there at any time.',
    ]));
    body.append(help);
  }

  // Google Calendar
  body.append(el('p', 'group-title', 'Google Calendar'));
  const c = el('div', 'group');
  if (a.gcal.connected) {
    const row = el('div', 'cell');
    row.append(el('span', 'label', 'Google Calendar'), el('span', 'badge ok', 'Connected'));
    c.append(row, actionCell('Disconnect Google Calendar', 'danger', async () => { await pai.accounts('gcalDisconnect'); renderAccountsPage(); }));
    body.append(c, el('p', 'footnote', 'Aeva can see and change events only. Every change waits for you to confirm it in the chat.'));
  } else {
    if (!a.gcal.hasClient) {
      const id = field('text', 'xxxx.apps.googleusercontent.com');
      const secret = field('password', 'GOCSPX-…');
      c.append(cell('Client ID', id), cell('Client secret', secret));
      const save = actionCell('Save', 'accent', () => busy(save, async () => {
        const r = await pai.accounts('gcalClient', id.value, secret.value);
        if (r.error) { toast(r.error, 'error', 8000); return; }
        renderAccountsPage();
      }));
      c.append(save);
    } else {
      const sign = actionCell('Sign in with Google', 'accent', () => busy(sign, async () => {
        toast('Google\'s sign-in page opened in your browser.', 'info', 6000);
        const r = await pai.accounts('gcalSignIn');
        if (r.error) { toast(r.error, 'error', 9000); return; }
        toast('Google Calendar connected.', 'ok');
        renderAccountsPage();
      }));
      c.append(sign, actionCell('Use a different client ID', 'danger', async () => { await pai.accounts('gcalDisconnect'); renderAccountsPage(); }));
    }
    body.append(c);
    const help = el('div', 'footnote');
    help.append(el('span', null, 'One-time setup (about 15 minutes, free), so only your own Google project is involved:'), steps([
      'At console.cloud.google.com, create a project named "Aeva".',
      'APIs & Services → Library: enable "Google Calendar API".',
      'OAuth consent screen: External; add your Gmail as a test user; then press "Publish app" (otherwise Google ends access every 7 days).',
      'Credentials → Create credentials → OAuth client ID → Desktop app. Copy the client ID and secret here.',
      'Sign in with Google. Google will warn that the app isn\'t verified: that is your own project; choose Continue.',
    ]));
    body.append(help);
  }

  // Morning summary
  body.append(el('p', 'group-title', 'Morning summary'));
  const m = el('div', 'group');
  const time = el('input', 'field time-field');
  time.type = 'time';
  time.value = settings.briefTime || '07:00';
  time.onchange = () => saveSetting({ briefTime: time.value });
  const timeRow = el('label', 'cell time-row');
  timeRow.append(el('span', 'label', 'Ready at'), time);
  const jobs = field('text', 'e.g. product designer, Bengaluru or remote', settings.jobInterests || '');
  jobs.onchange = () => saveSetting({ jobInterests: jobs.value });
  m.append(timeRow, cell('Jobs I\'m looking for (optional)', jobs));
  m.append(actionCell('Make the summary now', 'accent', async () => { const r = await pai.runBrief(); if (r && r.error) toast(r.error, 'error'); else openBrief(); }));
  body.append(m, el('p', 'footnote', 'Made by the AI on this computer. Your Mac must be on with Aeva open at that time; if it isn\'t, the summary is made the next time Aeva opens that day. For LinkedIn jobs, set up job alerts on LinkedIn: they arrive by mail and are listed here.'));

  // Security
  const s = el('div', 'group');
  const net = el('button', 'cell link');
  net.append(el('span', 'label', 'Network activity'));
  net.onclick = () => goTo('network');
  s.append(net);
  body.append(s, el('p', 'footnote', 'Every internet connection Aeva makes is checked against a fixed list (Gmail, Google Calendar, weather, web search) and recorded by name. Passwords and tokens are encrypted with this computer\'s keychain.'));
}

async function renderNetworkPage() {
  const body = $('#network-body');
  const rows = await pai.networkLog();
  body.replaceChildren();
  const g = el('div', 'group');
  if (!rows.length) g.append(el('div', 'cell', 'No connections yet.'));
  for (const r of rows) {
    const c = el('div', 'cell net-row');
    const when = new Date(r.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    c.append(el('span', `badge ${r.ok ? 'ok' : 'no'}`, r.ok ? r.purpose : 'blocked'), el('span', 'label mono', r.host), el('span', 'value', when));
    if (!r.ok) c.title = r.why;
    g.append(c);
  }
  body.append(g, el('p', 'footnote', 'The last connections, newest first: only the site\'s name is recorded, never what was sent. The full list is in logs/network.log on the drive.'));
}

// ---------- morning summary ----------
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function openButton(url, text = 'Open in Gmail') {
  const b = el('button', 'pill', text);
  b.onclick = async () => { const r = await pai.openInGmail(url); if (r && r.error) toast(r.error, 'error'); };
  return b;
}

function section(title, items, render, empty) {
  const wrap = el('div', 'brief-section');
  wrap.append(el('p', 'group-title', `${title}${items.length ? ` · ${items.length}` : ''}`));
  const g = el('div', 'group');
  if (!items.length) g.append(el('div', 'cell muted', empty));
  for (const it of items) g.append(render(it));
  wrap.append(g);
  return wrap;
}

function mailRow(it, line, extra) {
  const c = el('div', 'cell stack brief-row');
  const top = el('div', 'brief-top');
  top.append(el('strong', null, it.from), el('span', 'value', fmtTime(it.date)));
  c.append(top, el('div', 'brief-subject', it.subject));
  if (line) c.append(el('div', 'brief-line', line));
  if (extra) c.append(extra);
  const acts = el('div', 'brief-actions');
  if (it.open) acts.append(openButton(it.open));
  // Important mail from a real address: Aeva drafts a reply in the chat (nothing is sent by itself).
  if (it.category && it.address && /@/.test(it.address)) {
    const r = el('button', 'pill', 'Draft a reply');
    r.onclick = () => {
      if (typeof closeSheets === 'function') closeSheets();
      const input = document.querySelector('#input');
      input.value = `Draft a reply to this email from ${it.from} <${it.address}>, subject "${it.subject}". What it says, in short: ${line || it.summary || ''}`;
      if (typeof send === 'function') send();
    };
    acts.append(r);
  }
  if (acts.childNodes.length) c.append(acts);
  return c;
}

// The Important section, grouped by what the mail is about (lib/brief.js CATEGORIES; a
// summary made before categories existed has none, so its mail is under Other). Several
// mails from one sender become one row, because their one-line summaries say the same.
// Groups that tend to be long (money, service updates, other) start folded when they
// have more than two mails; the header still says who they are from.
const CATEGORIES = [
  ['people', 'People & work', true], ['security', 'Account security', true], ['travel', 'Bookings & travel', true],
  ['money', 'Money', false], ['updates', 'Service updates', false], ['other', 'Other', false],
];

function senderRows(items) {
  const bySender = new Map();
  for (const it of items) {
    const key = (it.address || it.from || '').toLowerCase();
    if (!bySender.has(key)) bySender.set(key, []);
    bySender.get(key).push(it);
  }
  return [...bySender.values()].map((list) => {
    if (list.length === 1) return mailRow(list[0], list[0].summary);
    const c = el('div', 'cell stack brief-row');
    const top = el('div', 'brief-top');
    top.append(el('strong', null, list[0].from), el('span', 'value', `${list.length} mails`));
    c.append(top);
    for (const it of list) {
      const line = el('div', 'brief-mini');
      line.append(el('span', 'brief-time', fmtTime(it.date)), el('span', 'brief-subject', it.subject));
      if (it.open) line.append(openButton(it.open, 'Open'));
      c.append(line);
    }
    return c;
  });
}

function importantSection(items) {
  const wrap = el('div', 'brief-section');
  wrap.append(el('p', 'group-title', `Important${items.length ? ` · ${items.length}` : ''}`));
  if (!items.length) {
    const g = el('div', 'group');
    g.append(el('div', 'cell muted', 'Nothing that needs you.'));
    wrap.append(g);
    return wrap;
  }
  const sorted = [...items].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  for (const [id, label, openByDefault] of CATEGORIES) {
    const list = sorted.filter((it) => (CATEGORIES.some((c) => c[0] === it.category) ? it.category : 'other') === id);
    if (!list.length) continue;
    const box = el('details', 'brief-cat');
    box.open = openByDefault || list.length <= 2;
    const head = el('summary', 'brief-cat-head');
    const senders = [...new Set(list.map((it) => it.from))];
    head.append(el('span', 'brief-cat-label', label), el('span', 'brief-cat-count', String(list.length)),
      el('span', 'brief-cat-from', senders.slice(0, 3).join(', ') + (senders.length > 3 ? ` +${senders.length - 3}` : '')));
    const g = el('div', 'group');
    g.append(...senderRows(list));
    box.append(head, g);
    wrap.append(box);
  }
  return wrap;
}

async function renderBrief() {
  const body = $('#brief-body');
  const status = app.brief || {};
  const got = await pai.getBrief();
  body.replaceChildren();
  if (got && got.locked) {
    body.append(el('p', 'footnote', 'Your morning summary holds your mail and calendar, so it is shown only while your vault is unlocked.'));
    const u = el('button', 'btn', 'Unlock the vault');
    u.onclick = () => { if (typeof openVault === 'function') openVault(); };
    body.append(u);
    return;
  }
  const b = got;
  const head = el('div', 'brief-head');
  const when = b ? `${new Date(b.at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}, made at ${fmtTime(b.at)}` : 'No summary yet.';
  head.append(el('span', 'muted', status.running ? (status.progress || 'Working…') : when));
  const refresh = el('button', 'pill', status.running ? 'Working…' : 'Refresh');
  refresh.disabled = Boolean(status.running);
  refresh.onclick = async () => { const r = await pai.runBrief(); if (r && r.error) toast(r.error, 'error'); renderBrief(); };
  head.append(refresh);
  body.append(head);
  if (!b) {
    body.append(el('p', 'footnote', 'Connect Gmail (and Google Calendar) in Settings → Mail & Calendar. The summary is then made every morning.'));
    return;
  }
  for (const e of b.errors || []) body.append(el('p', 'brief-error', e.message));

  if (b.careful.length) {
    body.append(section('Be careful', b.careful, (it) => {
      const w = el('div', 'brief-warn', `⚠️ ${it.warning} Don't reply, open attachments or follow its instructions.`);
      return mailRow({ ...it, from: `${it.from} <${it.address}>` }, '', w);
    }, ''));
  }
  body.append(importantSection(b.important));
  if (b.calendar) {
    body.append(section('Today', b.calendar, (ev) => {
      const c = el('div', 'cell brief-event');
      c.append(el('span', 'value', ev.allDay ? 'All day' : `${fmtTime(ev.start)}–${fmtTime(ev.end)}`), el('span', 'label', ev.title));
      if (ev.location) c.append(el('span', 'muted', ev.location));
      return c;
    }, 'No events today.'));
  }
  body.append(section('Jobs', b.jobs, (j) => {
    const c = el('div', 'cell stack brief-row');
    c.append(el('strong', null, j.title), el('div', 'brief-line', [j.company, j.place].filter(Boolean).join(' · ')));
    if (j.open) { const a = el('div', 'brief-actions'); a.append(openButton(j.open)); c.append(a); }
    return c;
  }, 'No job alerts. Set up job alerts on LinkedIn (or Naukri, Indeed) and they show here.'));
  body.append(section('Orders & deliveries', b.orders, (o) => mailRow({ ...o, subject: o.item }, o.status), 'No order or delivery mail.'));
  body.append(el('p', 'footnote', `${b.counts.mails} mails from the last day were read${b.counts.skipped ? `; ${b.counts.skipped} not important` : ''}. Promotions and Social were left out by Gmail.`));
}

function openBrief() {
  $('#brief-badge').hidden = true;
  try { localStorage.setItem('briefSeen', (app.brief && app.brief.at) || ''); } catch { /* no storage */ }
  openSheet('#sheet-brief');
  renderBrief();
}

// Called with each state update: shows a dot on the button when a new summary is ready,
// and keeps the open sheet current.
let lastBriefKey = '';
function briefState() {
  const s = app.brief;
  if (!s) return;
  let seen = '';
  try { seen = localStorage.getItem('briefSeen') || ''; } catch { /* no storage */ }
  $('#brief-badge').hidden = !s.at || s.at === seen || !$('#sheet-brief').hidden;
  const key = `${s.running}|${s.progress}|${s.at}`;
  if (key !== lastBriefKey && !$('#sheet-brief').hidden) renderBrief();
  lastBriefKey = key;
}

// ---------- calendar changes in the chat ----------
// One card per change the model asked for. Nothing happens until Confirm is pressed.
function calendarCards(wrap, msg) {
  const results = (msg.actions || []).filter((r) => r.pending && r.confirmId);
  for (const r of results) {
    const card = el('div', 'confirm-card');
    const act = String(r.action || '');
    const title = act.startsWith('browser_') ? '🧭 Confirm this step in the browser'
      : act.startsWith('calendar_') ? '📅 Confirm this calendar change'
        : act === 'shortcut' ? '⚡ Confirm running this shortcut' : '🖥️ Confirm this on your computer';
    card.append(el('div', 'confirm-title', title), el('div', 'confirm-text', r.confirmText));
    const row = el('div', 'confirm-actions');
    const yes = el('button', 'btn', 'Confirm');
    const no = el('button', 'btn ghost', 'Cancel');
    const decide = async (ok, how = '') => {
      if (yes.disabled) return { ok: false, message: 'already answered' };
      yes.disabled = true; no.disabled = true;
      const res = await pai.confirmCalendar(r.confirmId, ok, how);
      if (res.screenOnly) { yes.disabled = false; no.disabled = false; return res; } // a spoken yes wasn't enough: the card stays
      r.pending = false;
      r.ok = Boolean(res.ok);
      r.message = res.message;
      card.replaceChildren(el('div', res.ok ? 'confirm-done' : 'confirm-text', `${res.ok ? '✓' : res.cancelled ? '✗' : '⚠️'} ${res.message}`));
      const bubble = wrap.querySelector('.bubble');
      if (bubble && typeof window.answerHtml === 'function') bubble.innerHTML = window.answerHtml(msg.display ? msg.display.text : '', msg.screen, msg.sources, false, msg.actions, msg.viaTor, msg.memory).html;
      try { pai.saveChat(history); } catch { /* not saved */ }
      return res;
    };
    // For a spoken "yes" / "no" (app.js voiceDecision).
    card.classList.add('action-confirm');
    card.dataset.action = act;
    card.aevaDecide = decide;
    yes.onclick = () => decide(true);
    no.onclick = () => decide(false);
    row.append(yes, no);
    card.append(row);
    wrap.append(card);
  }
}

$('#btn-brief').onclick = openBrief;
pai.onBriefShow(() => openBrief());

Object.assign(window, { renderAccountsPage, renderNetworkPage, openBrief, briefState, calendarCards });
}());
