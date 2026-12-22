'use strict';
/* global pai, $, el, toast, current, settings */
// The browser pane's toolbar and Settings → Browser (the pane itself is lib/browser.js).
// The page is a separate view the app places over #browser-view; this file only draws the
// frame around it and tells the app where that space is.

let browserState = { open: false };

function placeBrowserView() {
  const v = $('#browser-view');
  if (!v || !document.body.classList.contains('browser-open')) return;
  const r = v.getBoundingClientRect();
  pai.browserBounds({ x: r.left, y: r.top, width: r.width, height: r.height });
}
new ResizeObserver(placeBrowserView).observe($('#browser-view'));
window.addEventListener('resize', placeBrowserView);

function setBrowserLayout(open) {
  document.body.classList.toggle('browser-open', open);
  $('#browser-frame').hidden = !open;
  $('#browser-tab').setAttribute('aria-expanded', String(open));
  if (open) requestAnimationFrame(() => { placeBrowserView(); if (!browserState.url) $('#bw-url').focus(); });
}

function renderBrowserBar(s) {
  browserState = s;
  $('#bw-back').disabled = !s.canBack;
  $('#bw-forward').disabled = !s.canForward;
  const reload = $('#bw-reload');
  reload.title = s.loading ? 'Stop loading' : 'Reload';
  reload.setAttribute('aria-label', reload.title);
  $('#browser-bar').classList.toggle('loading', Boolean(s.loading));
  reload.classList.toggle('loading', Boolean(s.loading));
  const input = $('#bw-url');
  if (!input.dataset.editing) input.value = s.url && s.url !== 'about:blank' ? s.url : ''; // not while the user is typing an address
  const lock = $('#bw-lock');
  lock.className = s.url ? (s.secure ? 'secure' : 'insecure') : '';
  lock.title = s.url ? (s.secure ? 'Encrypted connection (https)' : 'Not secure: don\'t type passwords or card details here') : '';
  lock.textContent = s.url ? (s.secure ? '🔒' : '⚠︎') : '';
  lock.hidden = !s.url;
  lock.setAttribute('aria-label', lock.title);
  const star = $('#bw-star');
  star.textContent = s.bookmarked ? '★' : '☆';
  star.classList.toggle('on', Boolean(s.bookmarked));
  star.setAttribute('aria-pressed', String(Boolean(s.bookmarked)));
  star.title = s.bookmarked ? 'Remove this bookmark' : 'Bookmark this page';
  star.setAttribute('aria-label', star.title);
  star.disabled = !s.url || !/^https?:/.test(s.url);
  renderBookmarks(s.bookmarks || [], s.url);
  renderDownloads(s.downloads || []);
  // Desktop or phone view: the button shows what a click switches to.
  const phone = s.viewMode === 'phone';
  const vb = $('#bw-view');
  vb.classList.toggle('phone', phone);
  vb.setAttribute('aria-pressed', String(phone));
  vb.title = phone ? 'Showing the phone version. Click for the full desktop layout, fitted to the pane' : 'Showing the desktop layout, fitted to the pane. Click for the phone version';
  vb.setAttribute('aria-label', phone ? 'Show the desktop layout' : 'Show as on a phone');
  $('#bw-working').hidden = !s.working;
  if ($('#bw-working').hidden !== !s.working) requestAnimationFrame(placeBrowserView);
  requestAnimationFrame(placeBrowserView); // the working bar changes the space
  const v = $('#v-browser');
  if (v) v.textContent = s.open ? 'Open' : '';
}

// The strip (closed) and the gap between the panel and the browser (open) can be dragged.
// A click on the strip without dragging opens the browser. The pointer is captured by the
// page body, which stays put while the window grows or shrinks under it.
function dragHandle(handle, from) {
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const sx = e.screenX;
    let moved = false;
    let frame = 0;
    let last = 0;
    let done = false;
    const body = document.body;
    try { body.setPointerCapture(e.pointerId); } catch { /* the window events below still finish it */ }
    body.classList.add('browser-dragging');
    pai.browserDrag('start', 0, from);
    const move = (ev) => {
      last = ev.screenX - sx;
      if (!moved && Math.abs(last) < 4) return;
      moved = true;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; pai.browserDrag('move', last, from); });
    };
    // Ends once: the button released (anywhere in the window), the pointer cancelled, or the
    // window losing focus. (The capture itself is lost when the window first changes size under
    // the pointer; the window still gets the moves and the release.)
    const finish = (ev) => {
      if (done) return;
      done = true;
      cancelAnimationFrame(frame);
      if (ev && ev.type === 'pointerup' && Number.isFinite(ev.screenX)) last = ev.screenX - sx;
      try { body.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      window.removeEventListener('pointermove', move, true);
      for (const t of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(t, finish, true);
      body.classList.remove('browser-dragging');
      pai.browserDrag('end', moved ? last : null, from);
    };
    window.addEventListener('pointermove', move, true);
    for (const t of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(t, finish, true);
  });
}
dragHandle($('#browser-tab'), 'strip');
dragHandle($('#browser-divider'), 'divider');
$('#browser-tab').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pai.browserToggle(true); } });
$('#bw-close').onclick = () => pai.browserToggle(false);
$('#bw-view').onclick = () => pai.browserView(browserState.viewMode === 'phone' ? 'desktop' : 'phone');
$('#bw-back').onclick = () => pai.browserNav('back');
$('#bw-forward').onclick = () => pai.browserNav('forward');
$('#bw-home').onclick = () => pai.browserNav('home');
$('#bw-star').onclick = async () => {
  const r = await pai.browserBookmark('toggle');
  if (r && r.error) toast(r.error, 'error');
  else if (r) toast(r.saved ? 'Bookmarked' : 'Bookmark removed', 'ok', 1800);
};

// ---------- downloads ----------
// The toolbar button shows how many are running; it opens a list under the toolbar (in the
// frame, above the page) with each file's progress and Open, Show in Finder, Cancel.
let dlOpen = false;
let lastDl = '';
const isMacUi = navigator.platform.toLowerCase().includes('mac');
function fmtBytes(n) {
  if (!n) return '0 KB';
  if (n < 1e6) return `${Math.max(1, Math.round(n / 1e3))} KB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
  return `${(n / 1e9).toFixed(1)} GB`;
}
function renderDownloads(list) {
  const running = list.filter((d) => d.state === 'progressing').length;
  const badge = $('#bw-dl-badge');
  badge.hidden = !running;
  badge.textContent = running ? String(running) : '';
  $('#bw-dl').classList.toggle('active', running > 0);
  $('#bw-dl').setAttribute('aria-expanded', String(dlOpen));
  const key = JSON.stringify([list, dlOpen]);
  if (key === lastDl) return;
  lastDl = key;
  const box = $('#bw-downloads');
  box.hidden = !dlOpen;
  if (!dlOpen) { requestAnimationFrame(placeBrowserView); return; }
  box.replaceChildren();
  const head = el('div', 'dl-head');
  head.append(el('strong', null, 'Downloads'), el('span', 'dl-where', 'Saved in your Downloads folder'));
  if (list.some((d) => d.state !== 'progressing')) {
    const clear = el('button', 'dl-link', 'Clear');
    clear.onclick = () => pai.browserDownload('clear');
    head.append(clear);
  }
  box.append(head);
  if (!list.length) box.append(el('div', 'dl-empty', 'Nothing downloaded yet. Files you download from a page appear here.'));
  for (const d of list) {
    const row = el('div', `dl-row ${d.state}`);
    const info = el('div', 'dl-info');
    const pct = d.total ? Math.min(100, Math.round((d.received / d.total) * 100)) : 0;
    const status = d.state === 'progressing' ? (d.total ? `${fmtBytes(d.received)} of ${fmtBytes(d.total)}` : `${fmtBytes(d.received)}…`)
      : d.state === 'completed' ? fmtBytes(d.received) : d.state === 'cancelled' ? 'Cancelled' : 'Failed';
    info.append(el('div', 'dl-name', d.name), el('div', 'dl-status', status));
    if (d.state === 'progressing') {
      const bar = el('div', 'dl-bar');
      const fill = el('div', 'dl-fill');
      fill.style.width = d.total ? `${pct}%` : '30%';
      if (!d.total) fill.classList.add('unknown');
      bar.append(fill);
      info.append(bar);
    }
    row.append(el('span', 'dl-ico', d.state === 'completed' ? '📄' : d.state === 'progressing' ? '⬇︎' : '⚠︎'), info);
    const acts = el('div', 'dl-acts');
    const btn = (label, title, fn) => { const b = el('button', 'dl-link', label); b.title = title; b.onclick = fn; acts.append(b); };
    if (d.state === 'progressing') btn('Cancel', 'Stop this download', () => pai.browserDownload('cancel', d.id));
    if (d.state === 'completed') {
      btn('Open', 'Open the file', async () => { const r = await pai.browserDownload('open', d.id); if (r && r.error) toast(r.error, 'error'); });
      btn(isMacUi ? 'Show in Finder' : 'Show in folder', 'Show the file in its folder', () => pai.browserDownload('show', d.id));
    }
    row.append(acts);
    box.append(row);
  }
  requestAnimationFrame(placeBrowserView); // the list changes the space for the page
}
$('#bw-dl').onclick = () => { dlOpen = !dlOpen; lastDl = ''; renderDownloads(browserState.downloads || []); };
pai.onBrowserDownload((d) => {
  if (d && d.started) {
    toast(`Downloading ${d.started}`, 'info', 2500);
    dlOpen = true;
    lastDl = '';
    renderDownloads(browserState.downloads || []);
  }
});

// The bookmarks bar: one chip per saved site (click: open it; ×: remove it).
let lastMarks = '';
function renderBookmarks(list, current) {
  const key = JSON.stringify([list, current]);
  if (key === lastMarks) return;
  lastMarks = key;
  const bar = $('#bw-bookmarks');
  bar.replaceChildren();
  bar.hidden = !list.length;
  for (const b of list) {
    let host = '';
    try { host = new URL(b.url).hostname.replace(/^www\./, ''); } catch { /* keep empty */ }
    const chip = el('div', `bw-mark${b.url === current ? ' current' : ''}`);
    const open = el('button', 'bw-mark-open');
    open.type = 'button';
    open.title = `${b.title}\n${b.url}`;
    if (b.url === current) open.setAttribute('aria-current', 'page');
    open.append(el('span', 'bw-mark-ico', (host || b.title || '?').charAt(0).toUpperCase()), el('span', 'bw-mark-name', b.title || host));
    open.onclick = () => pai.browserBookmark('open', b.url);
    const x = el('button', 'bw-mark-x', '×');
    x.type = 'button';
    x.title = 'Remove this bookmark';
    x.setAttribute('aria-label', `Remove the bookmark ${b.title || host}`);
    x.onclick = () => pai.browserBookmark('remove', b.url);
    chip.append(open, x);
    bar.append(chip);
  }
  requestAnimationFrame(placeBrowserView); // the bar changes the space for the page
}
$('#bw-reload').onclick = () => pai.browserNav(browserState.loading ? 'stop' : 'reload');
$('#bw-form').onsubmit = (e) => {
  e.preventDefault();
  const v = $('#bw-url').value.trim();
  if (v) pai.browserNav('go', v);
  delete $('#bw-url').dataset.editing;
  $('#bw-url').blur();
};
$('#bw-url').addEventListener('input', () => { $('#bw-url').dataset.editing = '1'; });
$('#bw-url').addEventListener('blur', () => { delete $('#bw-url').dataset.editing; $('#bw-url').value = browserState.url && browserState.url !== 'about:blank' ? browserState.url : ''; });
$('#bw-url').addEventListener('focus', () => $('#bw-url').select());
$('#bw-url').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); delete $('#bw-url').dataset.editing; $('#bw-url').blur(); } });
$('#bw-stop').onclick = () => { if (current) pai.stop(current.id); };

pai.onBrowserLayout((l) => setBrowserLayout(Boolean(l && l.open)));
pai.onBrowserState(renderBrowserBar);
pai.browserState().then((s) => { renderBrowserBar(s); setBrowserLayout(Boolean(s.open)); });

// ---------- Settings → Browser ----------

async function renderBrowserPage() {
  const body = $('#browser-body');
  if (!body) return;
  const s = await pai.browserState();
  body.replaceChildren();
  const g = el('div', 'group');
  const row = el('label', 'cell');
  row.append(el('span', 'label', 'Stay signed in'));
  const sw = el('input');
  sw.type = 'checkbox';
  sw.className = 'switch';
  sw.checked = settings.browserStaySignedIn !== false && s.keystore;
  sw.disabled = !s.keystore;
  sw.onchange = async () => {
    settings = await pai.setSettings({ browserStaySignedIn: sw.checked });
    toast(sw.checked ? 'Sign-ins will be kept, encrypted' : 'Sign-ins will be forgotten when Aeva quits', 'ok', 3000);
  };
  row.append(sw);
  g.append(row);
  body.append(g);
  body.append(el('p', 'footnote', s.keystore
    ? 'Sign-ins are saved encrypted with this computer\'s key store (data/browser-…enc on the drive), so they only open on this computer. Off: you sign in again each time Aeva starts. Some sites keep you signed in another way and will ask again after a restart.'
    : 'This computer has no key store Aeva can use, so sign-ins are never saved: you sign in again each time Aeva starts.'));

  const g2 = el('div', 'group');
  const out = el('button', 'cell danger');
  out.append(el('span', 'label', 'Sign out of everything'));
  out.onclick = async () => {
    if (!window.confirm('Sign out of every site in Aeva\'s browser and delete the saved sign-ins?')) return;
    await pai.browserSignOut();
    toast('Signed out of everything', 'ok', 3000);
  };
  g2.append(out);
  body.append(g2);

  body.append(el('p', 'group-title', 'What Aeva can and can\'t do'));
  body.append(el('p', 'footnote', 'Open the browser with the thin strip along the right side of Aeva\'s panel. Sign in yourself; then ask Aeva to fill in a form or change something on the page. '
    + 'Aeva reads a copy of the page made by the app: password, one-time code, card and PIN fields are shown to her without their value, and she can never type into them or read them. '
    + 'She can\'t run code on the page or see cookies. Anything that sends, saves, pays, posts or deletes waits for you to press Confirm. '
    + 'The browser doesn\'t go through Tor (sites often block sign-ins from it), and it is only on this computer, not on the phone. Visited sites are listed by name in the network log.'));
}

Object.assign(window, { renderBrowserPage });
