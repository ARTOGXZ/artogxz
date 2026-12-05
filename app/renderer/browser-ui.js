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
  reload.classList.toggle('loading', Boolean(s.loading));
  const input = $('#bw-url');
  if (!input.dataset.editing) input.value = s.url && s.url !== 'about:blank' ? s.url : ''; // not while the user is typing an address
  const lock = $('#bw-lock');
  lock.className = s.url ? (s.secure ? 'secure' : 'insecure') : '';
  lock.title = s.url ? (s.secure ? 'Encrypted connection (https)' : 'Not secure: don\'t type passwords or card details here') : '';
  lock.textContent = s.url ? (s.secure ? '🔒' : '⚠︎') : '';
  const star = $('#bw-star');
  star.textContent = s.bookmarked ? '★' : '☆';
  star.classList.toggle('on', Boolean(s.bookmarked));
  star.setAttribute('aria-pressed', String(Boolean(s.bookmarked)));
  star.title = s.bookmarked ? 'Remove this bookmark' : 'Bookmark this page';
  star.disabled = !s.url || !/^https?:/.test(s.url);
  renderBookmarks(s.bookmarks || [], s.url);
  $('#bw-working').hidden = !s.working;
  if ($('#bw-working').hidden !== !s.working) requestAnimationFrame(placeBrowserView);
  requestAnimationFrame(placeBrowserView); // the working bar changes the space
  const v = $('#v-browser');
  if (v) v.textContent = s.open ? 'Open' : '';
}

$('#browser-tab').onclick = () => pai.browserToggle(true);
$('#bw-close').onclick = () => pai.browserToggle(false);
$('#bw-back').onclick = () => pai.browserNav('back');
$('#bw-forward').onclick = () => pai.browserNav('forward');
$('#bw-home').onclick = () => pai.browserNav('home');
$('#bw-star').onclick = async () => {
  const r = await pai.browserBookmark('toggle');
  if (r && r.error) toast(r.error, 'error');
  else if (r) toast(r.saved ? 'Bookmarked' : 'Bookmark removed', 'ok', 1800);
};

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
    const chip = el('button', `bw-mark${b.url === current ? ' current' : ''}`);
    chip.title = `${b.title}\n${b.url}`;
    chip.append(el('span', 'bw-mark-ico', (host || b.title || '?').charAt(0).toUpperCase()), el('span', 'bw-mark-name', b.title || host));
    chip.onclick = () => pai.browserBookmark('open', b.url);
    const x = el('span', 'bw-mark-x', '×');
    x.title = 'Remove this bookmark';
    x.onclick = (e) => { e.stopPropagation(); pai.browserBookmark('remove', b.url); };
    chip.append(x);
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
  body.append(el('p', 'footnote', 'Open the browser with the Browser tab on the right edge of Aeva\'s panel. Sign in yourself; then ask Aeva to fill in a form or change something on the page. '
    + 'Aeva reads a copy of the page made by the app: password, one-time code, card and PIN fields are shown to her without their value, and she can never type into them or read them. '
    + 'She can\'t run code on the page or see cookies. Anything that sends, saves, pays, posts or deletes waits for you to press Confirm. '
    + 'The browser doesn\'t go through Tor (sites often block sign-ins from it), and it is only on this computer, not on the phone. Visited sites are listed by name in the network log.'));
}

Object.assign(window, { renderBrowserPage });
