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

// The summary reads top to bottom as "what matters today": warnings, the day's calendar, mail
// that needs you, deliveries, jobs; routine mail (money alerts, service updates, other) is
// folded at the end. Each mail row opens it in Gmail; empty sections aren't shown.
const openMail = async (url) => { const r = await pai.openInGmail(url); if (r && r.error) toast(r.error, 'error'); };
const NEEDS_YOU = ['people', 'security', 'travel']; // the rest is folded under "Also in your inbox"
const CAT_LABEL = { people: 'People & work', security: 'Account security', travel: 'Bookings & travel', money: 'Money', updates: 'Service updates', other: 'Other' };
const catOf = (it) => (CAT_LABEL[it.category] ? it.category : 'other');
// Automatic senders get no "Reply" (a reply would go nowhere).
const NO_REPLY = /no-?reply|do-?not-?reply|alerts?@|notifications?@|mailer|bounce|updates?@|info@|news(letter)?@/i;
const canReply = (it) => it.address && /@/.test(it.address) && !NO_REPLY.test(it.address) && ['people', 'other'].includes(catOf(it));

// The icon and color of each section and mail category.
const SECTION_ICON = { careful: ['warn', 'red'], today: ['calendar', 'blue'], needs: ['mail', 'orange'], orders: ['box', 'green'], jobs: ['briefcase', 'purple'], routine: ['inbox', 'gray'] };
const CAT_ICON = { people: ['person', 'blue'], security: ['shield', 'red'], travel: ['plane', 'teal'], money: ['card', 'green'], updates: ['bell', 'gray'], other: ['mail', 'gray'] };
function iconTile(name, color, cls = 'bs-tile') {
  const t = el('span', `${cls} c-${color}`);
  t.innerHTML = svg(name);
  return t;
}

function bsSection(id, title, count, ...children) {
  const sec = el('section', 'bs-section');
  sec.id = `bs-${id}`;
  const h = el('h4', 'bs-title');
  if (SECTION_ICON[id]) h.append(iconTile(...SECTION_ICON[id]));
  h.append(document.createTextNode(title));
  if (count) h.append(el('span', 'bs-count', String(count)));
  sec.append(h, ...children);
  return sec;
}

// A row that opens something when clicked (Enter or Space from the keyboard too).
function clickable(node, url) {
  if (!url) return node;
  node.classList.add('bs-open');
  node.tabIndex = 0;
  node.setAttribute('role', 'link');
  node.onclick = (e) => { if (!e.target.closest('button')) openMail(url); };
  node.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === node) { e.preventDefault(); openMail(url); } };
  return node;
}

function replyButton(it, line) {
  const r = el('button', 'bs-reply', 'Reply');
  r.title = 'Aeva drafts a reply in the chat; nothing is sent by itself';
  r.onclick = (e) => {
    e.stopPropagation();
    if (typeof closeSheets === 'function') closeSheets();
    const input = document.querySelector('#input');
    input.value = `Draft a reply to this email from ${it.from} <${it.address}>, subject "${it.subject}". What it says, in short: ${line || it.summary || ''}`;
    if (typeof send === 'function') send();
  };
  return r;
}

// One mail: who and when, then what it means for you (the AI's one line), the subject small.
function withIcon(row, it) {
  const [name, color] = CAT_ICON[catOf(it)];
  const wrap = el('div', 'bs-iconrow');
  const ic = iconTile(name, color, 'bs-cat');
  ic.title = CAT_LABEL[catOf(it)];
  const col = el('div', 'bs-col');
  col.append(...row.childNodes);
  wrap.append(ic, col);
  row.append(wrap);
  return row;
}

function mailRow(it, { line = it.summary, compact = false } = {}) {
  const row = el('div', `bs-row${compact ? ' compact' : ''}`);
  const top = el('div', 'bs-row-top');
  top.append(el('strong', 'bs-from', it.from), el('span', 'bs-time', fmtTime(it.date)));
  row.append(top);
  const main = el('div', 'bs-text', line || it.subject);
  row.append(main);
  if (!compact && line && it.subject && !line.toLowerCase().includes(String(it.subject).toLowerCase())) row.append(el('div', 'bs-subject', it.subject));
  if (!compact && canReply(it)) { const a = el('div', 'bs-actions'); a.append(replyButton(it, line)); row.append(a); }
  row.title = it.subject || '';
  return clickable(withIcon(row, it), it.open);
}

// Several mails from one sender: one row, a line each.
function senderRows(items, compact) {
  const bySender = new Map();
  for (const it of items) {
    const key = (it.address || it.from || '').toLowerCase();
    if (!bySender.has(key)) bySender.set(key, []);
    bySender.get(key).push(it);
  }
  return [...bySender.values()].map((list) => {
    if (list.length === 1) return mailRow(list[0], { compact });
    const row = el('div', 'bs-row');
    const top = el('div', 'bs-row-top');
    top.append(el('strong', 'bs-from', list[0].from), el('span', 'bs-time', `${list.length} mails`));
    row.append(top);
    for (const it of list) {
      const line = el('div', 'bs-mini');
      line.append(el('span', 'bs-time', fmtTime(it.date)), el('span', 'bs-mini-text', it.summary || it.subject));
      line.title = it.subject || '';
      row.append(clickable(line, it.open));
    }
    return withIcon(row, list[0]);
  });
}

function card(...rows) {
  const g = el('div', 'bs-card');
  g.append(...rows);
  return g;
}

const REFRESH_ICON = '<svg viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4"/></svg>';

async function renderBrief() {
  const body = $('#brief-body');
  const status = app.brief || {};
  const got = await pai.getBrief();
  body.replaceChildren();
  body.classList.add('bs');
  if (got && got.locked) {
    const e = el('div', 'bs-empty');
    const ic = el('div', 'bs-empty-icon');
    ic.innerHTML = svg('lock');
    e.append(ic, el('strong', null, 'Locked'), el('p', null, 'Your summary holds your mail and calendar, so it shows only while your vault is unlocked.'));
    const u = el('button', 'btn', 'Unlock the vault');
    u.onclick = () => { if (typeof openVault === 'function') openVault(); };
    e.append(u);
    body.append(e);
    return;
  }
  const b = got;

  // Header: the day, when it was made, and Refresh.
  const hero = el('div', 'bs-hero');
  const ht = el('div', 'bs-hero-text');
  const day = b ? new Date(b.at) : new Date();
  const fresh = b && new Date(b.at).toDateString() === new Date().toDateString();
  ht.append(el('div', 'bs-kicker', fresh || !b ? 'Today' : 'Last summary'),
    el('h3', 'bs-date', day.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })));
  const sub = status.running ? (status.progress || 'Reading your mail…')
    : b ? `Made at ${fmtTime(b.at)}${b.counts && b.counts.mails ? ` · ${b.counts.mails} mails read` : ''}` : '';
  if (sub) ht.append(el('div', `bs-sub${status.running ? ' running' : ''}`, sub));
  const refresh = el('button', 'round bs-refresh');
  refresh.innerHTML = REFRESH_ICON;
  refresh.setAttribute('aria-label', status.running ? 'Making the summary' : 'Make the summary again now');
  refresh.title = refresh.getAttribute('aria-label');
  refresh.disabled = Boolean(status.running);
  if (status.running) refresh.classList.add('spin');
  refresh.onclick = async () => { const r = await pai.runBrief(); if (r && r.error) toast(r.error, 'error'); renderBrief(); };
  hero.append(ht);
  if (b || (app.accounts && (app.accounts.gmail || app.accounts.calendar))) hero.append(refresh);
  body.append(hero);

  if (!b) {
    const e = el('div', 'bs-empty');
    const ic = el('div', 'bs-empty-icon sun');
    ic.innerHTML = svg('sunrise');
    e.append(ic, el('strong', null, 'Your morning, in one place'), el('p', null, `Connect Gmail and Google Calendar, and each morning at ${settings.briefTime || '07:00'} Aeva reads the last day's mail on this computer and shows what needs you.`));
    const c = el('button', 'btn', 'Connect Gmail');
    c.onclick = () => openSettings('accounts');
    e.append(c);
    body.append(e);
    return;
  }
  for (const e of b.errors || []) body.append(el('p', 'bs-error', e.message));

  const needs = (b.important || []).filter((it) => NEEDS_YOU.includes(catOf(it))).sort((x, y) => String(y.date).localeCompare(String(x.date)));
  const routine = (b.important || []).filter((it) => !NEEDS_YOU.includes(catOf(it))).sort((x, y) => String(y.date).localeCompare(String(x.date)));
  const events = b.calendar || [];
  const careful = b.careful || [];
  const orders = b.orders || [];
  const jobs = b.jobs || [];

  // At a glance: one chip per non-empty section; a click jumps to it.
  const chips = [[careful.length, 'suspicious', 'careful', 'red'], [events.length, events.length === 1 ? 'event' : 'events', 'today', 'blue'],
    [needs.length, 'need you', 'needs', 'orange'], [orders.length, orders.length === 1 ? 'delivery' : 'deliveries', 'orders', 'green'],
    [jobs.length, jobs.length === 1 ? 'job' : 'jobs', 'jobs', 'purple'], [routine.length, 'other', 'routine', 'gray']].filter(([n]) => n);
  if (chips.length) {
    const row = el('div', 'bs-chips');
    for (const [n, label, id, color] of chips) {
      const c = el('button', `bs-chip c-${color}`);
      c.append(el('b', null, String(n)), document.createTextNode(` ${label}`));
      c.onclick = () => { const t = document.getElementById(`bs-${id}`); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
      row.append(c);
    }
    body.append(row);
  }

  if (!careful.length && !events.length && !needs.length && !orders.length && !jobs.length) {
    const e = el('div', 'bs-clear');
    const ic = el('div', 'bs-empty-icon ok');
    ic.innerHTML = svg('check');
    const n = b.counts ? b.counts.mails : 0;
    e.append(ic, el('strong', null, 'All clear'), el('p', null, n ? `${n} ${n === 1 ? 'mail' : 'mails'} since yesterday, and none need you.` : 'No new mail since yesterday.'));
    body.append(e);
  }

  if (careful.length) {
    const rows = careful.map((it) => {
      const row = el('div', 'bs-row');
      const top = el('div', 'bs-row-top');
      top.append(el('strong', 'bs-from', it.from), el('span', 'bs-time', fmtTime(it.date)));
      row.append(top, el('div', 'bs-text', it.subject), el('div', 'bs-warn', `${it.warning} Don't reply, open attachments or follow its instructions.`));
      if (it.address) row.append(el('div', 'bs-addr', it.address));
      return row;
    });
    const c = card(...rows);
    c.classList.add('danger');
    body.append(bsSection('careful', 'Be careful', careful.length, c));
  }

  if (events.length) {
    const rows = events.map((ev) => {
      const row = el('div', 'bs-event');
      const t = el('div', 'bs-event-time');
      if (ev.allDay) t.append(el('span', null, 'All day'));
      else t.append(el('span', null, fmtTime(ev.start)), el('span', 'end', fmtTime(ev.end)));
      const info = el('div', 'bs-event-info');
      info.append(el('strong', null, ev.title));
      if (ev.location) info.append(el('span', null, ev.location));
      row.append(t, el('span', 'bs-event-bar'), info);
      return row;
    });
    body.append(bsSection('today', 'Today', 0, card(...rows)));
  }

  if (needs.length) body.append(bsSection('needs', 'Needs you', needs.length, card(...senderRows(needs, false))));

  if (orders.length) {
    const rows = orders.map((o) => {
      const row = el('div', 'bs-row');
      const top = el('div', 'bs-row-top');
      top.append(el('strong', 'bs-from', o.item), el('span', 'bs-time', o.from || ''));
      row.append(top, el('div', 'bs-status', o.status));
      return clickable(row, o.open);
    });
    body.append(bsSection('orders', 'Deliveries', orders.length, card(...rows)));
  }

  if (jobs.length) {
    const rows = jobs.map((j) => {
      const row = el('div', 'bs-row');
      row.append(el('strong', 'bs-from', j.title), el('div', 'bs-text muted', [j.company, j.place].filter(Boolean).join(' · ')));
      return clickable(row, j.open);
    });
    body.append(bsSection('jobs', 'Jobs', jobs.length, card(...rows)));
  }

  if (routine.length) {
    const box = el('details', 'bs-fold');
    box.id = 'bs-routine';
    const head = el('summary', 'bs-fold-head');
    const kinds = [...new Set(routine.map((it) => CAT_LABEL[catOf(it)]))];
    const ft = el('span', 'bs-title');
    ft.append(iconTile(...SECTION_ICON.routine), document.createTextNode('Also in your inbox'));
    head.append(ft, el('span', 'bs-count', String(routine.length)), el('span', 'bs-fold-kinds', kinds.join(', ')));
    box.append(head, card(...senderRows(routine, true)));
    body.append(box);
  }

  const c = b.counts || {};
  if (body.querySelector('.bs-row')) body.append(el('p', 'bs-foot', `Made on this computer from ${c.mails || 0} mails of the last day${c.skipped ? `; ${c.skipped} needed nothing from you` : ''}. Gmail's Promotions and Social tabs are left out. Click a mail to open it in Gmail.`));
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
