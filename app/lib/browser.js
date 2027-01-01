'use strict';
// The browser pane: a web page on the right of Aeva's panel, for signing in to sites and
// letting Aeva fill in forms and edit things on them. Computer only (never from the phone).
//
// Safety, enforced here and in lib/browser-page.js, not only in the prompt:
//   - Aeva sees a snapshot made by the app (title, address, visible text, numbered fields
//     and buttons). Secret fields (passwords, one-time codes, card details, PINs) are
//     listed without their value; typing into, focusing or reading them is refused here,
//     before anything runs, and again in the page.
//   - No JavaScript from the model, no cookies, storage or headers: only the fixed
//     commands below (open, read, click, type, select, scroll, back).
//   - A click that sends or commits something (submit, pay, delete, post...) waits for
//     the user's Confirm.
//   - Its own session, in memory: not Tor (sign-ins over Tor get flagged), not the
//     network guard's host lists (the user browses freely), no camera, microphone,
//     location or notifications. Each page visited is logged by host only.
//   - Sign-ins are kept only if "Stay signed in" is on and this computer has a key store:
//     the cookies are saved encrypted with it (data/browser-<computer>.enc), never as
//     plain files on the drive.

const EventEmitter = require('events');
const crypto = require('crypto');
const { resolve, agentCode, formatSnapshot } = require('./browser-page');
const { BLOCKED } = require('./actions');

const PARTITION = 'aeva-browser'; // no "persist:": nothing written to disk by Chromium
const WORLD = 1077;                // the isolated world the page script runs in
const HOME = 'https://duckduckgo.com/'; // the start page, and the Home button
const CONFIRM_WAIT_MS = 15 * 60 * 1000;
const SAVE_EVERY_MS = 2 * 60 * 1000;
const MAX_BOOKMARKS = 40;

const MAX_DOWNLOADS = 20; // shown in the list (finished ones drop off first)
const BURST = { count: 5, ms: 60 * 1000 }; // more downloads than this in a minute: a page spamming them

// A free name in the folder: "report.pdf", then "report (2).pdf", "report (3).pdf"...
function freePath(dir, name, exists) {
  const path = require('path');
  const safe = String(name || 'download').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 180) || 'download';
  const ext = path.extname(safe);
  const base = safe.slice(0, safe.length - ext.length);
  let p = path.join(dir, safe);
  for (let i = 2; exists(p) && i < 1000; i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}

const ACTIONS = ['browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_select', 'browser_scroll', 'browser_back'];

// "example.com" or "https://example.com/x" -> a full http(s) address, or null.
function normalizeUrl(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  // A scheme ("https://", "javascript:"...) is kept as written (and refused below unless web);
  // "localhost:3000/x" is a host and port, not a scheme.
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(javascript|data|mailto|file|about|chrome|blob|view-source|vbscript|tel|sms):/i.test(s);
  if (!scheme) {
    if (/\s/.test(s) || !/\.[a-z]{2,}(?:[/:?#]|$)|^localhost(?::\d+)?(?:\/|$)|^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/|$)/i.test(s)) return null;
    s = `${/^(localhost|\d{1,3}(?:\.\d{1,3}){3})/i.test(s) ? 'http' : 'https'}://${s}`;
  }
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch { return null; }
}

// What the user typed in the address field: an address, or words to search for.
function addressOrSearch(input) {
  return normalizeUrl(input) || `https://duckduckgo.com/?q=${encodeURIComponent(String(input || '').trim())}`;
}

// A window.open() for a small window of its own (it was given a size, or starts empty and is
// filled in by the page), not a link that merely opens a new tab.
function wantsPopup({ url, features, disposition }) {
  if (url && !/^https?:|^about:blank/i.test(url)) return false;
  return /(?:^|[,\s])(?:width|height|popup)\b/i.test(features || '') || disposition === 'new-window' || !url || /^about:blank/i.test(url);
}

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };

// The page as on a computer or as on a phone (the button in the pane's toolbar; main.js keeps it).
//   desktop: the site's full layout, DESKTOP_W wide, shrunk to fit the pane (as it is when wider);
//   phone: the site's phone version, PHONE_W wide in the middle of the pane, with a phone's browser name.
const DESKTOP_W = 1280;
const PHONE_W = 400;
const PHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const PAGE_SCROLLBAR_CSS = `
::-webkit-scrollbar { width: 10px; height: 10px; background: transparent; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
::-webkit-scrollbar-thumb { background-color: rgba(128, 128, 128, 0.45); border-radius: 6px; border: 2px solid transparent; background-clip: content-box; }
::-webkit-scrollbar-thumb:hover { background-color: rgba(128, 128, 128, 0.7); }
`;

class AevaBrowser extends EventEmitter {
  // electron: { WebContentsView, session }; getWindow(): the main BrowserWindow.
  // store: a SecretFile for the saved sign-ins. guard: NetGuard (for the log).
  // getSettings(): { browserStaySignedIn }. limits(): { maxText, maxElements }.
  // openPane(): main.js widens the window and calls attach().
  // downloadsDir(): where downloads go (the user's Downloads folder).
  constructor({ electron, getWindow, store, guard, getSettings, limits = () => ({}), openPane = async () => {}, downloadsDir = () => require('os').homedir(), log = () => {} }) {
    super();
    Object.assign(this, { electron, getWindow, store, guard, getSettings, limits, openPane, downloadsDir, log });
    this.downloads = []; // { id, name, path, received, total, state, item }
    this.nextDownload = 1;
    this.view = null;
    this.attached = false;
    this.question = '';         // the user's message, for what it names on the page (main.js)
    this.snap = null;           // the last snapshot Aeva read: { id, url, title, elements }
    this.pending = new Map();   // clicks waiting for Confirm
    this.cookies = new Map();   // a copy of the session's cookies, to save
    this.dirty = false;
    this.working = false;
  }

  get isOpen() { return this.attached; }

  // ---------- the session and the view ----------

  session() {
    if (this.ses) return this.ses;
    const ses = this.electron.session.fromPartition(PARTITION);
    // Look like the Chrome it is, without "Electron/…" (some sites refuse unknown browsers).
    ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|aeva|portable-ai)\/\S+/gi, ''));
    // No camera, microphone, location, notifications, MIDI, USB...: only copying to the clipboard and full screen.
    const allow = new Set(['clipboard-sanitized-write', 'fullscreen']);
    ses.setPermissionRequestHandler((_wc, permission, cb) => cb(allow.has(permission)));
    ses.setPermissionCheckHandler((_wc, permission) => allow.has(permission));
    ses.setSpellCheckerEnabled(false); // the dictionaries would be downloaded from Google
    // Downloads go straight to the Downloads folder, as in Safari (a "Save as" box could open
    // behind Aeva's always-on-top window). A file that is there already is not replaced.
    ses.on('will-download', (_e, item) => {
      this.record(item.getURL());
      this.startDownload(item);
    });
    ses.cookies.on('changed', (_e, cookie, _cause, removed) => {
      const k = `${cookie.domain}|${cookie.path}|${cookie.name}`;
      if (removed) this.cookies.delete(k); else this.cookies.set(k, cookie);
      this.dirty = true;
    });
    this.ses = ses;
    return ses;
  }

  create() {
    if (this.view) return this.view;
    const ses = this.session();
    const view = new this.electron.WebContentsView({
      webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, autoplayPolicy: 'user-gesture-required' },
    });
    if (typeof view.setBackgroundColor === 'function') view.setBackgroundColor('#00000000'); // corners and loading show the frame, not white
    if (typeof view.setBorderRadius === 'function') view.setBorderRadius(12);
    const wc = view.webContents;
    // Links to a new tab open in the pane itself; a small window a site asks for ("Continue with
    // Google" in Figma, Canva...) is a real one, because it reports back to the page that opened it.
    wc.setWindowOpenHandler((d) => {
      if (wantsPopup(d) && !this.working && this.popupAllowed()) return { action: 'allow', overrideBrowserWindowOptions: this.popupOptions(d.features) };
      const u = normalizeUrl(d.url);
      if (u) wc.loadURL(u).catch(() => {});
      return { action: 'deny' };
    });
    wc.on('did-create-window', (w) => this.setUpPopup(w));
    // "Leave this page?": Electron asks nothing and simply stays on a page with unsaved changes.
    wc.on('will-prevent-unload', (e) => {
      const { dialog } = this.electron;
      if (!dialog) return;
      const pick = dialog.showMessageBoxSync(this.getWindow(), { type: 'question', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1, message: 'Leave this page?', detail: `${hostOf(wc.getURL()) || 'The page'} says that changes you made may not be saved.` });
      if (pick === 0) e.preventDefault(); // leave
    });
    // Only web pages (no file:, javascript:, other apps' links).
    const onlyWeb = (e, url) => {
      if (!/^https?:/i.test(url || '')) {
        e.preventDefault();
        this.log(`[browser] refused a link to ${String(url || '').split(':')[0]}:`);
      }
    };
    wc.on('will-navigate', onlyWeb);
    wc.on('will-redirect', onlyWeb);
    wc.on('did-start-navigation', (e, url, _inPlace, isMain) => {
      const main = e && e.isMainFrame != null ? e.isMainFrame : isMain;
      const same = e && e.isSameDocument;
      const to = (e && e.url) || url || '';
      if (main && !same) {
        this.snap = null;
        if (!to.startsWith('data:')) { this.failed = null; this.record(to); }
        // A page the user reached (address field, bookmark, a click of their own): theirs.
        // One reached while Aeva works on the page (her click, open or back) on another site:
        // chosen by Aeva, until the user goes somewhere themselves.
        if (!to.startsWith('data:')) {
          const host = hostOf(to);
          if (!this.working) this.aevaHost = null;
          else if (host && host !== this.lastHost) this.aevaHost = host;
          this.lastHost = host;
        }
      }
    });
    // A page that can't load: a short explanation instead of a blank page (the address
    // field keeps the address, so it can be tried again).
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (!isMain || code === -3 || String(url || '').startsWith('data:')) return; // -3: replaced by another page
      this.failed = { url, desc };
      const host = hostOf(url) || url;
      const why = /NAME_NOT_RESOLVED/.test(desc) ? 'That address doesn\'t exist, or there is no internet connection.'
        : /INTERNET_DISCONNECTED|NETWORK_CHANGED/.test(desc) ? 'There is no internet connection.'
          : /CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|TIMED_OUT/.test(desc) ? 'The site didn\'t answer.'
            : /CERT/.test(desc) ? 'The site\'s security certificate isn\'t valid, so the page wasn\'t opened.' : 'The page couldn\'t be loaded.';
      const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const html = `<!doctype html><meta charset="utf-8"><title>${esc(host)}</title><body style="font:15px -apple-system,system-ui,sans-serif;color:#333;display:grid;place-items:center;height:90vh;margin:0"><div style="max-width:420px;text-align:center"><div style="font-size:34px">🧭</div><h2 style="margin:8px 0">Can't open ${esc(host)}</h2><p>${esc(why)}</p><p style="color:#888;font-size:12px">${esc(desc)}</p></div>`;
      wc.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {});
      this.emitState();
    });
    for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading']) wc.on(ev, () => this.emitState());
    // A thin, see-through scrollbar on every page, so a dark page doesn't get a white bar down
    // its side (Chromium's default is light unless the page says it is dark).
    // Whether the page has a live renderer: Electron's device emulation reads the page's view
    // without checking it is there, and crashed the whole app (a crash report from the user's Mac:
    // EnableDeviceEmulation, null pointer) when called while the page's process was gone or not
    // yet started. layout() only emulates while this is true, and runs again when it is.
    this.pageLive = false;
    wc.on('dom-ready', () => { this.pageLive = true; wc.insertCSS(PAGE_SCROLLBAR_CSS).catch(() => {}); this.layout(); });
    // A new page or a reload drops the desktop/phone sizing: set it again.
    wc.on('did-start-navigation', (_e, _url, inPage, isMain) => { if (isMain && !inPage) this.layout(); });
    wc.on('did-navigate', () => { this.pageLive = true; this.layout(); });
    // The view mode chosen before (main.js sets it): the browser name for it from the first page.
    if (this.viewMode === 'phone') wc.setUserAgent(PHONE_UA);
    wc.on('render-process-gone', (_e, d) => { this.pageLive = false; this.log(`[browser] the page stopped${d && d.reason ? ` (${d.reason})` : ''}`); this.emitState(); });
    this.view = view;
    this.restoring = this.restore().catch(() => {});
    this.timer = setInterval(() => this.save(), SAVE_EVERY_MS);
    if (this.timer.unref) this.timer.unref();
    return view;
  }

  // ---------- pop-up windows ----------
  // At most a few, so a page can't cover the screen with them.
  popupAllowed() {
    const now = Date.now();
    this.popups = (this.popups || []).filter((w) => !w.isDestroyed());
    this.recentPopups = (this.recentPopups || []).filter((t) => now - t < BURST.ms);
    if (this.popups.length >= 2 || this.recentPopups.length >= 8) { this.log('[browser] a pop-up was refused: too many'); return false; }
    this.recentPopups.push(now);
    return true;
  }

  // Above Aeva's own window (its child), the size the site asked for within reason, with the same
  // sign-ins and the same limits as the pane.
  popupOptions(features) {
    const size = (k, min, max, none) => { const m = new RegExp(`(?:^|[,\\s])${k}\\s*=\\s*(\\d+)`, 'i').exec(features || ''); return m ? Math.min(max, Math.max(min, Number(m[1]))) : none; };
    const win = this.getWindow();
    const width = size('width', 420, 1000, 520);
    const height = size('height', 480, 820, 640);
    const b = win && win.getBounds();
    return {
      parent: win || undefined, width, height, title: 'Aeva', autoHideMenuBar: true, minimizable: false, fullscreenable: false, backgroundColor: '#ffffff', show: true,
      ...(b ? { x: Math.round(b.x + (b.width - width) / 2), y: Math.max(b.y, Math.round(b.y + (b.height - height) / 2)) } : {}),
      webPreferences: { session: this.session(), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, preload: undefined },
    };
  }

  setUpPopup(w) {
    this.popups = [...(this.popups || []), w];
    const pc = w.webContents;
    // Whose page it is, always in the title: it has no address field.
    const title = () => { if (!w.isDestroyed()) { const u = pc.getURL(); w.setTitle(hostOf(u) ? `${u.startsWith('https:') ? '' : 'Not secure: '}${hostOf(u)}` : 'Loading…'); } };
    w.on('page-title-updated', (e) => { e.preventDefault(); title(); });
    pc.on('did-navigate', (_e, url) => { this.record(url); title(); });
    title();
    const onlyWeb = (e, url) => { if (!/^https?:|^about:blank/i.test(url || '')) e.preventDefault(); };
    pc.on('will-navigate', onlyWeb);
    pc.on('will-redirect', onlyWeb);
    pc.on('will-prevent-unload', (e) => e.preventDefault()); // closing it closes it
    pc.setWindowOpenHandler(({ url }) => { const u = normalizeUrl(url); if (u) pc.loadURL(u).catch(() => {}); return { action: 'deny' }; });
    // On a Mac the window level isn't taken from the parent.
    const win = this.getWindow();
    if (win && win.isAlwaysOnTop()) w.setAlwaysOnTop(true, 'screen-saver');
    w.once('closed', () => { this.popups = (this.popups || []).filter((x) => x !== w); });
  }

  closePopups() {
    for (const w of this.popups || []) if (!w.isDestroyed()) w.destroy();
    this.popups = [];
  }

  popupFocused() { return (this.popups || []).some((w) => !w.isDestroyed() && w.isFocused()); }

  record(url) {
    const host = hostOf(url);
    if (host && this.guard) this.guard.record('browser', host, true);
  }

  // Shown on the right of the window (main.js sizes the window, the page measures the space).
  async attach(url) {
    const win = this.getWindow();
    if (!win) return false;
    const view = this.create();
    if (!this.attached) {
      win.contentView.addChildView(view);
      this.attached = true;
    }
    await this.restoring; // saved sign-ins first, so the first page is signed in
    const wc = view.webContents;
    if (url) wc.loadURL(url).catch(() => {});
    else if (!wc.getURL()) wc.loadURL(HOME).catch(() => {});
    this.emitState();
    return true;
  }

  // keepWorking: only hidden for a moment (the window is being resized by dragging).
  detach(keepWorking = false) {
    const win = this.getWindow();
    if (this.view && this.attached && win) win.contentView.removeChildView(this.view);
    this.attached = false;
    if (!keepWorking) { this.setWorking(false); this.closePopups(); }
    this.emitState();
  }

  setBounds(r) {
    if (!this.view || !r) return;
    const b = { x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) };
    this.area = b;
    this.layout();
  }

  // Places the page in the pane for the view mode (desktop: fitted; phone: a phone-wide column).
  layout() {
    const b = this.area;
    if (!this.view || !b) return;
    const wc = this.view.webContents;
    this.emuScale = 1; // page (CSS) pixels to view pixels, for Aeva's clicks
    if (!b.width || !b.height) { this.view.setBounds(b); return; }
    // No live page: only place the view; the sizing is set when the page is ready (dom-ready).
    const live = this.pageLive && !wc.isDestroyed() && !(typeof wc.isCrashed === 'function' && wc.isCrashed());
    if (!live) {
      this.view.setBounds(this.viewMode === 'phone' ? { ...b, x: b.x + Math.floor((b.width - Math.min(b.width, PHONE_W)) / 2), width: Math.min(b.width, PHONE_W) } : b);
      return;
    }
    try {
      if (this.viewMode === 'phone') {
        const width = Math.min(b.width, PHONE_W);
        this.view.setBounds({ x: b.x + Math.floor((b.width - width) / 2), y: b.y, width, height: b.height });
        // The page is simply phone-wide (with a phone's browser name), so sites send their phone version.
        wc.disableDeviceEmulation();
        return;
      }
      this.view.setBounds(b);
      if (b.width >= DESKTOP_W) { wc.disableDeviceEmulation(); return; }
      // Narrower than a computer screen: the page is laid out DESKTOP_W wide and shrunk to fit.
      const scale = b.width / DESKTOP_W;
      this.emuScale = scale;
      const h = Math.round(b.height / scale);
      wc.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: { width: DESKTOP_W, height: h }, viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 0, viewSize: { width: DESKTOP_W, height: h }, scale });
    } catch (err) {
      this.log(`[browser] view mode: ${err.message}`);
    }
  }

  // 'desktop' or 'phone'; the page is loaded again so the site sends the right version.
  setViewMode(mode, { reload = true } = {}) {
    const m = mode === 'phone' ? 'phone' : 'desktop';
    const changed = m !== this.viewMode;
    this.viewMode = m;
    if (this.view) {
      const wc = this.view.webContents;
      wc.setUserAgent(m === 'phone' ? PHONE_UA : this.session().getUserAgent());
      this.layout();
      if (changed && reload && wc.getURL() && !wc.getURL().startsWith('data:')) wc.reload();
    }
    this.emitState();
    return m;
  }

  state() {
    const wc = this.view && this.view.webContents;
    const url = this.failed ? this.failed.url : wc ? wc.getURL() : '';
    const nav = wc && wc.navigationHistory;
    return {
      open: this.attached,
      viewMode: this.viewMode || 'desktop',
      signInsLocked: Boolean(this.privateLocked),
      url,
      title: wc ? wc.getTitle() : '',
      secure: url.startsWith('https:'),
      loading: Boolean(wc && wc.isLoading()),
      canBack: Boolean(nav && nav.canGoBack()),
      canForward: Boolean(nav && nav.canGoForward()),
      working: this.working,
      staySignedIn: this.staySignedIn(),
      keystore: Boolean(this.store && this.store.available()),
      bookmarks: this.bookmarks(),
      downloads: this.downloads.map(({ id, name, received, total, state }) => ({ id, name, received, total, state })),
      bookmarked: this.bookmarks().some((b) => b.url === url),
    };
  }

  // ---------- downloads ----------

  startDownload(item) {
    const fs = require('fs');
    // A page can start downloads without a click: more than a few in a minute are stopped.
    const now = Date.now();
    this.recentDownloads = (this.recentDownloads || []).filter((t) => now - t < BURST.ms);
    if (this.recentDownloads.length >= BURST.count) {
      item.cancel();
      this.log('[browser] a download was stopped: too many in a minute');
      this.emit('download-blocked');
      return;
    }
    this.recentDownloads.push(now);
    let dir = this.downloadsDir();
    try { fs.mkdirSync(dir, { recursive: true }); } catch { dir = require('os').homedir(); }
    const file = freePath(dir, item.getFilename(), (p) => fs.existsSync(p) || this.downloads.some((d) => d.path === p && d.state === 'progressing'));
    item.setSavePath(file);
    const d = { id: this.nextDownload++, name: require('path').basename(file), path: file, received: 0, total: item.getTotalBytes(), state: 'progressing', item };
    this.downloads = [d, ...this.downloads];
    // Too many: drop the oldest finished ones from the list (the files stay).
    while (this.downloads.length > MAX_DOWNLOADS) {
      const i = this.downloads.map((x) => x.state !== 'progressing').lastIndexOf(true);
      if (i < 0) break;
      this.downloads.splice(i, 1);
    }
    let last = 0;
    item.on('updated', (_e, state) => {
      d.received = item.getReceivedBytes();
      d.total = item.getTotalBytes();
      d.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      if (Date.now() - last > 250) { last = Date.now(); this.emitState(); } // at most 4 updates a second
    });
    item.once('done', (_e, state) => {
      d.received = item.getReceivedBytes();
      d.state = state; // completed | cancelled | interrupted
      d.item = null;
      this.log(`[browser] download ${state} (${require('path').extname(d.name) || 'no extension'})`); // not the name: the log is plain text
      this.emitState();
      this.emit('download-done', { name: d.name, state });
    });
    this.log('[browser] downloading a file');
    this.emitState();
    this.emit('download-started', { name: d.name });
  }

  // The toolbar's downloads list: open a finished file, show it in the folder, cancel, clear.
  downloadCommand(cmd, id) {
    const d = this.downloads.find((x) => x.id === Number(id));
    const shell = this.electron.shell;
    if (cmd === 'clear') { this.downloads = this.downloads.filter((x) => x.state === 'progressing'); this.emitState(); return { ok: true }; }
    if (!d) return { error: 'That download is no longer in the list.' };
    if (cmd === 'cancel') { if (d.item) d.item.cancel(); return { ok: true }; }
    if (cmd === 'show') { if (shell) shell.showItemInFolder(d.path); return { ok: true }; }
    if (cmd === 'open') {
      if (d.state !== 'completed') return { error: 'It hasn\'t finished downloading.' };
      // Programs, scripts and installers from a web page are never started from here (a site
      // could drop a .command or .app); the user can find them in the folder.
      const ext = require('path').extname(d.name).slice(1).toLowerCase();
      if (BLOCKED.has(ext)) return { error: `Aeva doesn't open programs, scripts or installers (.${ext}) from the web. Use "Show in Finder" if you trust it.` };
      if (shell) return shell.openPath(d.path).then((err) => (err ? { error: err } : { ok: true }));
      return { ok: true };
    }
    return { error: 'unknown' };
  }

  // ---------- bookmarks ----------
  // Favourite sites, saved encrypted with this computer's key store (in the same file as the
  // sign-ins; "Sign out of everything" keeps them). Without a key store: only until Aeva quits.

  bookmarks() {
    if (!this.marks) {
      let saved = [];
      try { if (this.store && this.store.available()) saved = this.store.get('bookmarks') || []; } catch { /* unreadable: none */ }
      this.marks = Array.isArray(saved) ? saved.filter((b) => b && normalizeUrl(b.url)).slice(0, MAX_BOOKMARKS) : [];
    }
    return this.marks;
  }

  saveBookmarks() {
    try { if (this.store && this.store.available()) this.store.set('bookmarks', this.marks); } catch (err) { this.log(`[browser] bookmarks not saved: ${err.message}`); }
    this.emitState();
  }

  // The page shown now: added if it isn't saved, removed if it is.
  toggleBookmark() {
    const wc = this.view && this.view.webContents;
    const url = normalizeUrl(wc ? wc.getURL() : '');
    if (!url || this.failed) return { error: 'Only a web page that has loaded can be saved.' };
    const list = this.bookmarks();
    if (list.some((b) => b.url === url)) { this.marks = list.filter((b) => b.url !== url); this.saveBookmarks(); return { ok: true, saved: false }; }
    if (list.length >= MAX_BOOKMARKS) return { error: `You can keep up to ${MAX_BOOKMARKS} bookmarks. Remove one first.` };
    const title = String(wc.getTitle() || hostOf(url)).replace(/\s+/g, ' ').trim().slice(0, 80) || hostOf(url);
    this.marks = [...list, { url, title }];
    this.saveBookmarks();
    return { ok: true, saved: true };
  }

  removeBookmark(url) {
    this.marks = this.bookmarks().filter((b) => b.url !== url);
    this.saveBookmarks();
    return { ok: true };
  }

  openBookmark(url) {
    this.aevaHost = null; // the user chose it
    const u = normalizeUrl(url);
    if (u && this.view) this.view.webContents.loadURL(u).catch(() => {});
  }

  emitState() { this.emit('state', this.state()); }

  setWorking(on) {
    if (this.working === Boolean(on)) return;
    this.working = Boolean(on);
    this.emitState();
  }

  // The toolbar's buttons and address field.
  nav(cmd, arg) {
    if (!this.view) return;
    const wc = this.view.webContents;
    const h = wc.navigationHistory;
    if (cmd === 'back' && h.canGoBack()) h.goBack();
    else if (cmd === 'forward' && h.canGoForward()) h.goForward();
    else if (cmd === 'reload') wc.reload();
    else if (cmd === 'stop') wc.stop();
    else if (cmd === 'go') { this.aevaHost = null; wc.loadURL(addressOrSearch(arg)).catch(() => {}); }
    else if (cmd === 'home') wc.loadURL(HOME).catch(() => {});
  }

  // ---------- staying signed in ----------

  staySignedIn() {
    return this.getSettings().browserStaySignedIn !== false && Boolean(this.store && this.store.available());
  }

  // The vault locked (main.js): the sign-ins are saved, then taken out of the browser, so nobody at
  // the computer can use the user's accounts; the browser still works, signed out. unlockBack()
  // brings them back.
  async lockAway() {
    if (this.privateLocked) return;
    this.save(true);
    this.privateLocked = true;
    if (this.ses) {
      try { await this.ses.clearStorageData(); } catch { /* nothing there */ }
    }
    this.cookies.clear();
    this.dirty = false;
    if (this.view && this.view.webContents.getURL() && !this.view.webContents.getURL().startsWith('data:')) this.view.webContents.loadURL(HOME).catch(() => {});
    this.log('[browser] the vault locked: sign-ins put away until it is unlocked');
    this.emitState();
  }

  async unlockBack() {
    if (!this.privateLocked) return;
    this.privateLocked = false;
    if (this.ses) await this.restore();
    if (this.view && this.view.webContents.getURL() && !this.view.webContents.getURL().startsWith('data:')) this.view.webContents.reload();
    this.log('[browser] the vault unlocked: sign-ins back');
    this.emitState();
  }

  async restore() {
    if (!this.staySignedIn() || this.privateLocked) return;
    let list = [];
    try { list = this.store.get('cookies') || []; } catch (err) { this.log(`[browser] saved sign-ins not read: ${err.message}`); }
    const now = Date.now() / 1000;
    let n = 0;
    for (const c of list) {
      if (c.expirationDate && c.expirationDate < now) continue;
      const host = String(c.domain || '').replace(/^\./, '');
      const details = {
        url: `${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`,
        name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly,
        ...(c.hostOnly ? {} : { domain: c.domain }),
        ...(c.expirationDate ? { expirationDate: c.expirationDate } : {}),
        ...(c.sameSite && c.sameSite !== 'unspecified' ? { sameSite: c.sameSite } : {}),
      };
      try { await this.ses.cookies.set(details); n++; } catch { /* a cookie the site no longer accepts */ }
    }
    this.dirty = false;
    if (n) this.log(`[browser] restored ${n} saved sign-in cookies`);
  }

  // Encrypted with this computer's key store. Synchronous, so it also works while quitting.
  save(force = false) {
    if (!this.ses || (!this.dirty && !force) || this.privateLocked) return;
    if (!this.staySignedIn()) return;
    try {
      this.store.set('cookies', [...this.cookies.values()]);
      this.dirty = false;
    } catch (err) {
      this.log(`[browser] sign-ins not saved: ${err.message}`);
    }
  }

  async signOutEverywhere() {
    this.closePopups();
    this.cookies.clear();
    this.dirty = false;
    try { if (this.store && this.store.available()) this.store.remove('cookies'); } catch { /* nothing saved */ }
    if (this.ses) {
      await this.ses.clearStorageData();
      await this.ses.clearCache();
    }
    if (this.view) this.view.webContents.loadURL(HOME);
    this.log('[browser] signed out of everything');
    return { ok: true };
  }

  // Turned off in Settings: forget what was saved (the pages stay signed in until Aeva quits).
  forgetSaved() {
    try { if (this.store && this.store.available()) this.store.remove('cookies'); } catch { /* nothing saved */ }
  }

  stop() {
    clearInterval(this.timer);
    this.save(true);
  }

  // The page shown, when Aeva went to its site by herself (not the user): its address, or ''.
  siteChosenByAeva() {
    const wc = this.view && this.view.webContents;
    const url = wc ? wc.getURL() : '';
    return this.aevaHost && hostOf(url) === this.aevaHost ? url : '';
  }

  // ---------- Aeva's commands ----------

  async run(cmd, arg = {}) {
    const wc = this.view.webContents;
    return wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: agentCode(cmd, arg) }]);
  }

  async waitSettled(ms = 8000) {
    const wc = this.view.webContents;
    await new Promise((r) => setTimeout(r, 350));
    const end = Date.now() + ms;
    while (wc.isLoading() && Date.now() < end) await new Promise((r) => setTimeout(r, 150));
    await new Promise((r) => setTimeout(r, 250));
  }

  async snapshot() {
    const lim = { maxText: 8000, maxElements: 120, ...this.limits() };
    const s = await this.run('snapshot', { maxText: 8000, maxElements: 500 });
    this.snap = s;
    return formatSnapshot(s, { ...lim, question: this.question });
  }

  element(n) {
    return this.snap && this.snap.elements.find((e) => e.n === Number(n));
  }

  // One command from the model. Returns { label, ok, message, note?, pending?, confirmId?, confirmText? }.
  async perform(a, label) {
    const fail = (message) => ({ action: a.action, label, ok: false, message });
    if (!ACTIONS.includes(a.action)) return fail('not a browser command');
    if (a.action === 'browser_open') {
      const url = normalizeUrl(a.url);
      if (!url) return fail('only web addresses (http or https) can be opened');
      if (!this.attached) await this.openPane(); // main.js widens the window and attaches the view
      if (!this.attached) return fail('the browser could not be opened');
      this.setWorking(true);
      this.view.webContents.loadURL(url).catch(() => {});
      await this.waitSettled(15000);
      return { label, ok: true, message: hostOf(this.view.webContents.getURL()), note: await this.snapshot() };
    }
    if (!this.attached) return fail('the browser is closed: open a page first (browser_open), or ask the user to open the browser with the globe button');
    this.setWorking(true);
    const wc = this.view.webContents;

    if (a.action === 'browser_read') return { label, ok: true, message: 'read the page', note: await this.snapshot() };
    if (a.action === 'browser_scroll') {
      await this.run('scroll', { dir: /up/i.test(a.direction || a.dir || '') ? 'up' : 'down' });
      await new Promise((r) => setTimeout(r, 300));
      return { label, ok: true, message: 'scrolled', note: await this.snapshot() };
    }
    if (a.action === 'browser_back') {
      if (!wc.navigationHistory.canGoBack()) return fail('there is no page to go back to');
      wc.navigationHistory.goBack();
      await this.waitSettled();
      return { label, ok: true, message: 'went back', note: await this.snapshot() };
    }

    // The rest use a number from the last snapshot.
    if (!this.snap) return fail('read the page first (browser_read): there are no numbers yet');
    if (this.snap.url !== wc.getURL()) { this.snap = null; return fail('the page changed since it was read: read it again (browser_read)'); }
    const { e, error } = resolve(this.snap.elements, a.n, a.label);
    if (error) return fail(error);
    // Secret fields: refused here, before anything runs in the page.
    if (e.secret) return fail(`number ${e.n} is a secret field (password, code or card). Only the user types into it: ask them to`);
    const at = { id: this.snap.id, n: e.n };
    const stale = (r) => r && r.error === 'stale';

    if (a.action === 'browser_type') {
      const text = String(a.text == null ? '' : a.text);
      if (!['textbox', 'combobox', 'searchbox'].includes(e.role)) return fail(`number ${e.n} is a ${e.role}, not a text field`);
      await this.run('highlight', at);
      const f = await this.run('focus', at);
      if (stale(f)) return fail('the page changed since it was read: read it again (browser_read)');
      if (f.error === 'secret') { e.secret = true; return fail(`number ${e.n} is a secret field. Only the user types into it: ask them to`); }
      if (f.error) return fail({ 'not-text': 'that is not a text field', disabled: 'that field cannot be changed', 'no-focus': 'that field could not be selected' }[f.error] || f.error);
      wc.focus();
      const ok = await this.run('focused-ok', at);
      if (!ok || !ok.ok) return fail('the field lost the focus, so nothing was typed');
      await wc.insertText(f.multiline ? text : text.replace(/[\r\n]+/g, ' '));
      return { label, ok: true, message: `typed into “${e.label || `number ${e.n}`}”` };
    }
    if (a.action === 'browser_select') {
      if (e.role !== 'select') return fail(`number ${e.n} is not a list to choose from`);
      await this.run('highlight', at);
      const r = await this.run('select', { ...at, option: a.option || a.value || '' });
      if (stale(r)) return fail('the page changed since it was read: read it again (browser_read)');
      if (r.error === 'no-option') return fail(`no such choice; the choices are: ${(r.options || []).join(', ')}`);
      if (r.error) return fail(r.error);
      return { label, ok: true, message: `chose “${r.chosen}”` };
    }
    if (a.action === 'browser_click') {
      const loc = await this.run('locate', at);
      if (stale(loc)) return fail('the page changed since it was read: read it again (browser_read)');
      if (loc.error === 'secret') { e.secret = true; return fail('that is a secret field: only the user uses it'); }
      if (loc.error) return fail(loc.error);
      if (loc.disabled) return fail('that button is disabled (a required field may be empty)');
      await this.run('highlight', at);
      if (loc.confirm || e.confirm) {
        // Sending, paying, deleting, posting...: the user presses Confirm.
        const confirmId = crypto.randomBytes(9).toString('hex');
        for (const [k, p] of this.pending) if (Date.now() - p.at > CONFIRM_WAIT_MS) this.pending.delete(k);
        const held = await this.run('hold', { ...at, holdKey: confirmId });
        if (!held || !held.ok) return fail('the page changed since it was read: read it again (browser_read)');
        this.pending.set(confirmId, { at: Date.now(), url: this.snap.url, label: loc.label || e.label });
        return { label, ok: false, pending: true, confirmId, confirmText: `Click “${loc.label || e.label || `number ${e.n}`}” on ${hostOf(this.snap.url)}`, message: 'waiting for you to confirm' };
      }
      await this.click(at, loc);
      await this.waitSettled();
      return { label, ok: true, message: `clicked “${loc.label || e.label}”`, note: await this.snapshot() };
    }
    return fail('not a browser command');
  }

  // A real (trusted) mouse click at the element's middle; if something covers it, a plain click.
  async click(at, loc) {
    const wc = this.view.webContents;
    if (loc.hit) {
      // The page may be shrunk to fit (desktop view): its pixels to the view's.
      const k = this.emuScale || 1;
      const x = Math.round(loc.x * k);
      const y = Math.round(loc.y * k);
      wc.sendInputEvent({ type: 'mouseMove', x, y });
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    } else {
      await this.run('click', at);
    }
  }

  // The user pressed Confirm (or Cancel) on a click that sends or commits something.
  async confirm(confirmId, yes) {
    const p = this.pending.get(String(confirmId));
    this.pending.delete(String(confirmId));
    if (!p || Date.now() - p.at > CONFIRM_WAIT_MS) return { ok: false, message: 'This request has expired. Ask again.' };
    if (!yes) return { ok: false, cancelled: true, message: 'Cancelled' };
    if (!this.attached || !this.view) return { ok: false, message: 'The browser is closed.' };
    const wc = this.view.webContents;
    if (wc.getURL() !== p.url) return { ok: false, message: 'The page has changed since then, so nothing was clicked. Ask again.' };
    const at = { key: String(confirmId) };
    const loc = await this.run('locate', at);
    if (!loc || loc.error) return { ok: false, message: 'The page has changed since then, so nothing was clicked. Ask again.' };
    await this.click(at, loc);
    this.log('[browser] clicked after the user confirmed');
    return { ok: true, message: `Clicked “${p.label}”` };
  }
}

module.exports = { AevaBrowser, ACTIONS, normalizeUrl, addressOrSearch, wantsPopup, freePath, PARTITION };
