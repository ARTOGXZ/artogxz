'use strict';
/* global aevaExplains, explainError, clearSettingsSearch, PaiMood, PaiFileTags, workStream, PaiCompact, workContext, workApply, workDecorate, PaiWorkTags, enrollNoSpeech, renderSpeakerBox, enrollPiece, PaiMessageTags, messageCards, renderActivityPage, renderAutomationsPage, PaiIncognito, PaiVoiceConfirm, renderBrowserPage, PaiMath, pai, calendarCards, draftCards, renderSkillsPage, renderSelfTestPage, renderBackupPage, renderDevicesPage, PaiDraftTags, renderAccountsPage, renderNetworkPage, briefState, PaiMedia, PaiPoints, PaiMemTags, PaiSearchTags, PaiSpeech, speaker, marked, DOMPurify,
   openVault, openVaultItem, closeViewer, renderVault, vaultDrop */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  // text: a string, or an element to put inside (a muted line in a cell, for example).
  if (text instanceof Node) n.append(text);
  else if (text != null) n.textContent = text;
  return n;
};
const ICONS = {
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  cloud: '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 11.6 3.5 3.5 0 0 0 7 18.5z"/>',
  cloudmoon: '<path d="M12.5 4.6a4 4 0 0 0 4.4 5.6 3.6 3.6 0 0 1-4.6 1.2"/><path d="M9 20h8.5a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 8.4 14 3 3 0 0 0 9 20z"/>',
  sunset: '<path d="M2.5 16.5h19M7 20.5h10"/><path d="M5.8 16.5a6.2 6.2 0 0 1 12.4 0"/><path d="M12 8.5V3M9.5 6l2.5 2.5L14.5 6"/>',
  cloudsun: '<path d="M8.5 4.5v1.2M3.7 9.3h1.2M5.1 5.9l.85.85M11.9 5.9l-.85.85"/><path d="M5.6 11.6a3.3 3.3 0 0 1 5.9-2.4"/><path d="M9 20h8.5a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 8.4 14 3 3 0 0 0 9 20z"/>',
  rain: '<path d="M7 15h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 8.1 3.5 3.5 0 0 0 7 15z"/><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/>',
  snow: '<path d="M7 15h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 8.1 3.5 3.5 0 0 0 7 15z"/><path d="M8.5 18.5v.01M12 20v.01M15.5 18.5v.01"/>',
  bolt: '<path d="M7 15h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 8.1 3.5 3.5 0 0 0 7 15z"/><path d="M12.5 15l-2 3.5h3l-2 3"/>',
  fog: '<path d="M4 9.5h16M6 13h12M4 16.5h16M7 20h10"/>',
  arrow: '<path d="M20 4L3.5 11l7 2.5 2.5 7z"/>',
  chevron: '<path d="M6.5 9.5l5.5 5.5 5.5-5.5"/>',
  list: '<path d="M9.5 7h10M9.5 12h10M9.5 17h10"/><circle cx="5" cy="7" r="1.2"/><circle cx="5" cy="12" r="1.2"/><circle cx="5" cy="17" r="1.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  speaker: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  screen: '<path d="M4 8.5V6a2 2 0 0 1 2-2h2.5M15.5 4H18a2 2 0 0 1 2 2v2.5M20 15.5V18a2 2 0 0 1-2 2h-2.5M8.5 20H6a2 2 0 0 1-2-2v-2.5"/><circle cx="12" cy="12" r="2.6"/>',
  cursor: '<path d="M5 3.5l13 7-5.6 1.5L10 18z"/><path d="M13 13l5 5"/>',
  bookmark: '<path d="M7 3.5h10v17l-5-3.5-5 3.5z"/>',
  mic: '<rect x="9" y="3.5" width="6" height="10.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
  doc: '<path d="M6.5 3.5h7l4 4v13h-11z"/><path d="M13.5 3.5v4h4M9 12.5h6M9 16h6"/>',
  pen: '<path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8.5 18.5l-4 1 1-4z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/>',
  warn: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.5v.01"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  heat: '<path d="M10 4.5a2 2 0 0 1 4 0v9.2a4 4 0 1 1-4 0z"/><path d="M12 10v6"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  sunrise: '<path d="M2.5 16.5h19M7 20.5h10"/><path d="M5.8 16.5a6.2 6.2 0 0 1 12.4 0"/><path d="M12 3v3M4.9 6.4l1.8 1.8M19.1 6.4l-1.8 1.8"/>',
  // Morning summary (mail-ui.js)
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4 7l8 6 8-6"/>',
  person: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5a7 7 0 0 1 14 0"/>',
  shield: '<path d="M12 3.5l7 3v5.5c0 4.2-3 7.3-7 8.5-4-1.2-7-4.3-7-8.5V6.5z"/><path d="M9 12l2 2 4-4"/>',
  plane: '<path d="M10.5 4.5h3l1 7 6 3v2l-6-1.5-.5 4 2 1.5v1.5L12 21l-4 1v-1.5l2-1.5-.5-4-6 1.5v-2l6-3z"/>',
  card: '<rect x="3.5" y="6" width="17" height="12" rx="2.5"/><path d="M3.5 10h17M7 14.5h4"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 2h-14z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  box: '<path d="M12 3.5l8 4v9l-8 4-8-4v-9z"/><path d="M4 7.5l8 4 8-4M12 11.5v9"/>',
  briefcase: '<rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/><path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2M3.5 12.5h17"/>',
  inbox: '<path d="M4 13.5l2.5-8h11l2.5 8v5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5z"/><path d="M4 13.5h4.5l1 2h5l1-2H20"/>',
  news: '<rect x="3.5" y="5" width="13" height="14.5" rx="2"/><path d="M16.5 9h3v8.5a2 2 0 0 1-4 0M6.5 9h7M6.5 12.5h7M6.5 16h4"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5s1.2-6.1 3.8-8.5z"/>',
  pin: '<path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  archive: '<rect x="3.5" y="4.5" width="17" height="4.5" rx="1.2"/><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9M10 12.5h4"/>',
};
const svg = (name) => `<svg viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`;

let app = { phase: 'starting', features: {} };
let settings = {};
let history = [];          // [{role, parts, display}]
let pending = [];          // attachments waiting to be sent
let current = null;        // the answer being written
const pointsByLink = new WeakMap(); // message element -> {points, screen}
const memoryByLink = new WeakMap(); // message element -> results of memory actions

const messagesEl = $('#messages');
const input = $('#input');
const isMac = navigator.platform.toLowerCase().includes('mac');
const prettyKey = (a) => (a || '').replace('CommandOrControl', isMac ? '⌘' : 'Ctrl').replace('Control', isMac ? '⌃' : 'Ctrl').replace('Shift', isMac ? '⇧' : 'Shift')
  .replace('Alt', isMac ? '⌥' : 'Alt').replace(/\+/g, isMac ? '' : '+');
const cleanErr = (m) => String(m || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// ---------- motion: richer on capable devices ----------
// Automatic: Full mode gets springs, Standard gets short fades, Basic gets none.
// The computer's "reduce motion" setting always wins unless the user picked a level.
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
function motionLevel() {
  const pick = settings.motion || 'auto';
  if (pick !== 'auto') return pick;
  if (reduceMotion.matches) return 'off';
  const tier = app.plan && app.plan.tierId;
  if (tier === 'full') return 'full';
  if (tier === 'basic') return 'off';
  return 'reduced';
}
// Background opacity (Settings → Appearance): only the panel's background, so text and icons
// stay crisp; 100% is fully solid. (It used to fade the whole window, and the background itself
// was only 90% opaque, so even 100% was see-through.)
function applyOpacity() {
  const a = Math.min(1, Math.max(0.6, Number(settings.opacity) || 0.97));
  document.documentElement.style.setProperty('--panel-alpha', String(a));
}
// Font (Settings > Appearance): 'terminal' (the 80s terminal look, IBM Plex Mono) or 'system'.
function applyFont() {
  document.body.classList.toggle('font-terminal', (settings.font || 'terminal') === 'terminal');
}
function applyMotion() {
  applyOpacity();
  applyFont();
  const level = motionLevel();
  document.body.classList.remove('motion-full', 'motion-reduced', 'motion-off');
  document.body.classList.add(`motion-${level}`);
}
reduceMotion.addEventListener('change', applyMotion);
const animated = () => !document.body.classList.contains('motion-off');

// ---------- markdown and links ----------
marked.setOptions({ gfm: true, breaks: true });
// A link's text can say anything ("Google"): hovering shows the real address before a click
// opens it in the default browser.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && /^https?:/i.test(node.getAttribute('href') || '')) node.setAttribute('title', node.getAttribute('href'));
});
const renderMarkdown = (text) => DOMPurify.sanitize(marked.parse(PaiMath.convert(text || '')));
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href') || '';
  if (href.startsWith('#point-')) {
    const info = pointsByLink.get(a.closest('.msg'));
    if (info) showPointsOnScreen(info.screen, info.points);
    return;
  }
  if (href.startsWith('#mem-')) {
    const results = memoryByLink.get(a.closest('.msg')) || [];
    const r = results[Number(href.slice(5))];
    if (r && r.ok && r.rel) openVaultItem(r.rel);
    else openVault();
    return;
  }
  if (/^https?:/i.test(href)) window.open(href);
});

// The model's answer with its tags turned into clickable markers.
// tor: the answer searched through Tor (shown in purple).
function answerHtml(text, screen, sources, streaming = false, actions = null, tor = false, memory = null, files = null) {
  const filed = typeof PaiFileTags !== 'undefined' ? PaiFileTags.display(text, { streaming, results: files && files.length ? files : null }) : text;
  const worked = typeof PaiWorkTags !== 'undefined' ? PaiWorkTags.display(filed, { streaming }) : filed;
  const acted = PaiDoTags.display(PaiDraftTags.display(PaiMessageTags.display(worked, { streaming }), { streaming }), { streaming, results: actions });
  const searched = PaiSearchTags.linkCitations(PaiSearchTags.display(acted, { streaming, tor }), sources);
  const shown = PaiMemTags.display(searched, { results: memory && memory.length ? memory : null }).text;
  const r = PaiPoints.extract(shown, { imageSize: screen && screen.imageSize, linkable: Boolean(screen) });
  return { html: PaiSearchTags.markTor(renderMarkdown(r.text)), points: r.points };
}

function showPointsOnScreen(screen, points) {
  if (!screen || !points.length) return;
  pai.showPoints({ display: screen.display, points });
}

// ---------- toasts: short, transient messages that keep the chat clean ----------
function toast(text, kind = 'info', ms) {
  // Something she can explain: she says what to do about it instead (ui-extras.js).
  if (kind === 'error' && typeof aevaExplains === 'function' && aevaExplains(text)) return;
  const t = el('div', `toast ${kind}`);
  t.innerHTML = `<svg class="t-ico" viewBox="0 0 24 24">${ICONS[{ error: 'warn', warn: 'warn', ok: 'check' }[kind] || 'info']}</svg>`;
  t.append(el('span', null, text));
  const host = $('#toasts');
  while (host.children.length >= 3) host.firstChild.remove();
  host.append(t);
  const close = () => {
    if (!t.isConnected) return;
    if (!animated()) { t.remove(); return; }
    t.classList.add('out');
    setTimeout(() => t.remove(), 210);
  };
  t.onclick = close;
  setTimeout(close, ms || (kind === 'error' ? 8000 : 4500));
}
// A message with buttons: [{ label, run, ghost }]. Stays until a button is pressed or ms pass.
function actionToast(text, buttons, ms = 60000) {
  const t = el('div', 'toast info offer');
  t.innerHTML = `<svg class="t-ico" viewBox="0 0 24 24">${ICONS.info}</svg>`;
  t.append(el('span', null, text));
  const close = () => t.remove();
  const row = el('div', 'offer-actions');
  for (const b of buttons) {
    const x = el('button', b.ghost ? 'btn ghost' : 'btn', b.label);
    x.onclick = (e) => { e.stopPropagation(); close(); if (b.run) b.run(); };
    row.append(x);
  }
  t.append(row);
  const host = $('#toasts');
  while (host.children.length >= 3) host.firstChild.remove();
  host.append(t);
  setTimeout(close, ms);
  return t;
}

// A smaller model than this computer can run is in use (lib/catalog.js smallerWhy): say why, once
// per reason and model while the app runs, and offer the better one.
const smallerShown = new Set();
function smallerModelNote(w) {
  const key = `${w.reason}:${w.running.id}:${w.best.id}`;
  if (smallerShown.has(key)) return;
  smallerShown.add(key);
  const better = `${w.best.name} understands questions and screenshots better on this computer`;
  const use = { label: `Use ${w.best.name}`, run: () => pai.useModel(null) };
  const later = { label: 'Not now', ghost: true };
  // With Keep it cool, the 12B can still be chosen: it stays cooler than without, but is slower.
  if (w.reason === 'cool') actionToast(`You're on ${w.running.name} because Keep it cool is on. ${better}. You can use it and stay in Keep it cool (cooler, but slower), or turn Keep it cool off (fastest, warmest).`, [{ label: `${w.best.name}, stay cool`, run: () => pai.useModel(w.best.id) }, { label: 'Turn it off', run: () => saveSetting({ coolMode: false }) }, later]);
  else if (w.reason === 'chosen') actionToast(`You're on ${w.running.name} because it was chosen in Settings → This device. ${better}.`, [use, later]);
  else if (w.reason === 'heat') actionToast(`You're on ${w.running.name} because the computer got hot. ${w.best.name} comes back when you restart Aeva.`, [later], 20000);
  else if (w.reason === 'failed') actionToast(`${w.best.name} didn't load (${w.detail}), so ${w.running.name} is running.`, [{ label: 'Try again', run: () => pai.useModel(null) }, later]);
}

// Older code calls notice(); it shows a toast now.
const notice = (text, kind) => toast(text, kind || (/could not|couldn't|can't|cannot|failed|wrong|error|isn't available/i.test(text) ? 'error' : 'info'));

// ---------- app state ----------
// Hide my IP address (main.js, lib/tor.js): the switch and what Tor is doing.
function renderTorSetting() {
  const t = app.tor || {};
  $('#set-hideip').checked = settings.hideIp === true || Boolean(t.forced);
  $('#set-hideip').disabled = Boolean(t.forced);
  let status;
  if (t.forced) status = t.ready ? 'On while Gemma 4 12B Uncensored runs: connected through Tor.' : `On while Gemma 4 12B Uncensored runs. ${t.state === 'starting' ? `Connecting to Tor… ${t.progress || 0}%. Searches wait until it is connected.` : t.available ? '' : 'Tor is not on this drive, so searches are refused. Run the drive setup again.'}`;
  else if (settings.hideIp !== true) status = 'Off (the default, faster): searches, the pages Aeva reads and the weather service see this computer\'s IP address. Always on while Gemma 4 12B Uncensored runs.';
  else if (!t.available) status = 'Tor is not on this drive, so searches and weather are refused while this is on. Run the drive setup again to add it.';
  else if (t.ready) status = 'Connected through Tor.';
  else if (t.state === 'starting') status = `Connecting to Tor… ${t.progress || 0}%. Searches wait until it is connected.`;
  else if (t.state === 'error') status = `Tor isn't working: ${t.error} Searches and weather are refused until it is.`;
  else status = 'Tor starts when web search or weather is on.';
  // What it is doing now shows without opening the note: a refusal or a problem must not be hidden.
  $('#tor-lead').textContent = t.forced || settings.hideIp === true ? `Hide my IP address: ${status}` : 'Hide my IP address is off: sites see this computer\'s address.';
  $('#tor-note').textContent = `${status} With it on, searches, the pages Aeva reads and the weather go through Tor, so those sites don't see your IP address; it adds a few seconds, and some sites refuse Tor. Your location isn't found from the IP address then: set your city in Location & weather. Mail and Calendar don't use Tor.`;
}

function applyState(s) {
  const before = app;
  app = s;
  showIncognito(Boolean(s.incognito));
  if (typeof showStopped === 'function') showStopped(s.safety, before.safety);
  if (JSON.stringify(before.tor || null) !== JSON.stringify(s.tor || null) && !$('#sheet-settings').hidden
    && navStack[navStack.length - 1] === 'answers') renderTorSetting();
  if (typeof briefState === 'function') briefState();
  // Tailscale from the drive changed (signing in, ready): redraw its settings if open.
  if (JSON.stringify(before.tailnet || null) !== JSON.stringify(s.tailnet || null) && !$('#sheet-settings').hidden
    && navStack[navStack.length - 1] === 'remote') renderRemoteSetting();
  if (before.vault && s.vault && before.vault.unlocked !== s.vault.unlocked) {
    if (s.vault.unlocked) onVaultUnlocked();
    else onVaultLocked(s.vault.lockedBecause);
    // The calendar's titles are shown only while it is unlocked: read it again.
    calToday = { at: 0, data: null };
    loadCalendar(false);
  }
  applyMotion();
  if (s.notice && s.notice.id !== (before.notice && before.notice.id)) toast(s.notice.text, s.notice.kind, 7000);
  const body = document.body;
  body.classList.remove('phase-starting', 'phase-detecting', 'phase-loading', 'phase-ready', 'phase-error', 'phase-cooling');
  body.classList.add(`phase-${s.phase}`);
  const waking = PaiMood.waking(s.phase);
  if (waking) body.dataset.waking = waking; else delete body.dataset.waking;
  body.classList.remove('thermal-warm', 'thermal-hot', 'thermal-critical');
  if (s.thermal && ['warm', 'hot', 'critical'].includes(s.thermal.level)) body.classList.add(`thermal-${s.thermal.level}`);

  const p = s.plan;
  if (s.phase === 'ready' && p && p.smaller && before.phase !== 'ready') smallerModelNote(p.smaller);
  $('#mode-line').textContent = s.phase === 'ready' && p ? `${p.tier.label} mode · ${p.model.name}${s.engineAsleep ? ' · unloaded to free memory' : ''}` : s.message;
  $('#orb').setAttribute('aria-label', s.phase === 'ready' && p ? `Aeva, ${p.tier.label} mode. Click to open.` : `Aeva: ${s.message}`);
  $('#orb').title = $('#orb').getAttribute('aria-label');

  // Loading and error screen
  $('#loading-text').textContent = s.phase === 'error' ? s.message : s.phase === 'loading' && p ? `Loading ${p.model.name}` : s.message;
  const sub = [];
  if (s.phase === 'cooling' && s.thermal) sub.push(s.thermal.note);
  if (s.phase === 'loading' && p) {
    if (s.hw) sub.push(`${p.tier.label} mode on this ${s.hw.identity.name}`);
    sub.push(`${p.model.sizeGB} GB from the drive · ${s.loadSeconds || 0} s`);
  }
  $('#loading-sub').textContent = sub.join('\n');
  $('#loading-bar').hidden = s.phase !== 'loading';
  const err = s.phase === 'error';
  $('#error-text').hidden = !err;
  $('#error-actions').hidden = !err;
  $('#error-text').textContent = s.error || '';
  if (err && typeof explainError === 'function') { const x = explainError(s.error || ''); if (x) $('#loading-sub').textContent = x.say; }

  const f = s.features || {};
  const ready = s.phase === 'ready';
  setTool('#btn-screen', ready && f.screen, 'Ask about my screen (it can point things out)', 'Screen questions need Standard or Full mode');
  setTool('#btn-attach', ready && (f.vision || f.files || f.voice), 'Attach a file: image, video, audio, text or code', 'Attachments need Standard or Full mode');
  $('#composer').classList.toggle('voice', Boolean(ready && f.voice));
  updateVaultButton();
  updateSpeakButton();
  renderLive();
  updateSend();
  // Background updates (clock, temperature, weather) arrive often: only re-draw what changed.
  const welcomeKey = JSON.stringify([s.phase, s.features, s.vault && [s.vault.exists, s.vault.unlocked], s.live && s.live.internet,
    s.hotkeys && s.hotkeys.toggle, settings.memoryEnabled, s.hw && s.hw.identity && s.hw.identity.name,
    s.accounts, s.brief && [s.brief.running, s.brief.progress, s.brief.at]]);
  if (!history.length && !current && welcomeKey !== lastWelcomeKey) renderWelcome();
  else if (!history.length && !current) refreshWidgets();
  lastWelcomeKey = welcomeKey;
  if (messagesEl.firstChild) showEarlierBar(); // the vault or Incognito may have changed
  if (!$('#sheet-settings').hidden) refreshSettings(true);
  if (typeof renderVault === 'function') renderVault({ passive: true });
  listener.refresh().catch(() => {}); // the wake word may have started or stopped
}
let lastWelcomeKey = '';

function setTool(sel, on, title, offTitle) {
  const b = $(sel);
  b.disabled = !on;
  b.title = on ? title : offTitle;
}

// The speaker button: whether answers are read aloud.
// The cloud button: the next questions go to the online AI (Settings > Online AI) while it is on.
// Shown once an online AI is set up.
let cloudOn = false;
let cloudLabel = '';
function cloudMeta(c) {
  const cost = c.cost == null ? '' : ` · ~$${c.cost < 0.01 ? c.cost.toFixed(4) : c.cost.toFixed(3)}`;
  return `☁ ${c.name} · ${(c.input + c.output).toLocaleString()} tokens${cost}`;
}
async function refreshCloudButton() {
  let st = null;
  try { st = await pai.cloud('state'); } catch { st = null; }
  const b = $('#btn-cloud');
  if (!b) return;
  b.hidden = !(st && st.configured);
  cloudLabel = st ? st.label : '';
  if (b.hidden) cloudOn = false;
  const on = cloudOn || (settings.cloudDefault === true && !b.hidden);
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
  b.title = cloudOn ? `Questions go to ${cloudLabel}. Click to use the model on this computer again.` : `Ask ${cloudLabel} instead of the model on this computer`;
  const v = $('#v-cloud');
  if (v) v.textContent = st && st.configured ? (settings.cloudDefault ? `${cloudLabel}, every question` : cloudLabel) : 'Off';
}
function updateSpeakButton() {
  const on = Boolean(settings.speakAnswers);
  const b = $('#btn-speak');
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Answers are read aloud. Click to turn the voice off.' : 'Voice is off. Click to have answers read aloud.';
}

function updateVaultButton() {
  const v = app.vault || {};
  const b = $('#btn-vault');
  b.classList.toggle('open', Boolean(v.unlocked));
  $('#menu-vault').textContent = !v.exists ? 'Set up' : v.unlocked ? 'Unlocked' : 'Locked';
  b.title = !v.exists ? 'Private vault: not set up' : v.unlocked ? 'Private vault: unlocked' : 'Private vault: locked';
}

// ---------- time, place, weather, heat ----------
const clock = (tz) => new Intl.DateTimeFormat(undefined, { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date());

function renderLive() {
  const l = app.live;
  const line = $('#liveline');
  if (!l) { line.hidden = true; return; }
  const segs = [el('span', 'seg', clock(l.timeZone))];
  const add = (node) => { segs.push(el('span', 'sep', '·'), node); };
  if (l.location) add(el('span', 'seg', l.location.short));
  if (l.weather) {
    const w = el('span', `seg${l.weather.stale ? ' warn' : ''}`, l.weather.short);
    w.title = [l.weather.now, ...l.weather.days].join('\n') + (l.weather.stale ? '\n(Old: no internet connection)' : '');
    add(w);
  }
  const t = app.thermal;
  if (t && ['warm', 'hot', 'critical'].includes(t.level)) {
    const chip = el('button', `heat ${t.level}`);
    chip.innerHTML = svg('heat');
    chip.append(el('span', null, t.label));
    chip.title = `${t.detail || ''}\nClick for details.`;
    chip.onclick = () => openSettings('device');
    segs.push(el('span', 'seg', ' '), chip);
  }
  line.replaceChildren(...segs);
  line.hidden = false;
}
setInterval(() => { if (app.live) renderLive(); }, 30 * 1000);

// ---------- welcome ----------
function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const calendarOn = () => Boolean(app.accounts && app.accounts.calendar && settings.computerActions !== false);

// The start screen's morning summary card: set up, being made, ready, or coming.
function briefCard() {
  const b = app.brief || {};
  const card = el('div', 'brief-card');
  const ico = el('span', 'ico');
  ico.innerHTML = svg('sunrise');
  const text = el('div', 'txt');
  let button = null;
  if (b.running) {
    text.append(el('strong', null, 'Making your morning summary…'), el('span', null, b.progress || ''));
  } else if (b.locked) {
    // Mail and calendar: only with the vault unlocked.
    text.append(el('strong', null, 'Morning summary'), el('span', null, 'Locked. Unlock your vault to see it.'));
    button = el('button', 'btn ghost', 'Unlock');
    button.onclick = () => openVault();
  } else {
    const today = new Date().toDateString();
    const fresh = b.at && new Date(b.at).toDateString() === today;
    const c = b.counts || {};
    const parts = [[c.important, 'important'], [c.jobs, 'job', 'jobs'], [c.orders, 'delivery', 'deliveries'], [c.events, 'event', 'events'], [c.careful, 'suspicious']]
      .filter(([n]) => n).map(([n, one, many]) => `${n} ${n === 1 || !many ? one : many}`);
    if (fresh) {
      text.append(el('strong', null, 'Morning summary'), el('span', null, parts.length ? parts.join(' · ') : 'All clear: nothing needs you today.'));
      button = el('button', 'btn ghost', 'Open');
      button.onclick = () => window.openBrief();
    } else {
      text.append(el('strong', null, 'Morning summary'), el('span', null, `Ready at ${settings.briefTime || '07:00'} each day.`));
      button = el('button', 'btn ghost', 'Make now');
      button.onclick = async () => { const r = await pai.runBrief(); if (r && r.error) toast(r.error, 'error'); };
    }
  }
  card.append(ico, text);
  if (button) card.append(button);
  return card;
}

// What is left to set up, in one card at the end of the start screen (nothing left, or "Not now": no card).
function setupCard() {
  try { if (localStorage.getItem('aeva.setupHidden') === '1') return null; } catch { /* storage off */ }
  const acc = app.accounts || {};
  const todo = [];
  if (!acc.gmail && !acc.calendar) todo.push(['mail', 'Mail & Calendar', 'Your day and a morning summary', () => openSettings('accounts')]);
  if (!(app.vault || {}).exists) todo.push(['lock', 'Private vault', 'Memories and files, encrypted', () => openVault()]);
  if (!todo.length) return null;
  const card = el('div', 'setup-card');
  const head = el('div', 'setup-head');
  const later = el('button', 'linkish', 'Not now');
  later.title = 'Hide this. Everything is also in Settings.';
  later.onclick = () => { try { localStorage.setItem('aeva.setupHidden', '1'); } catch { /* storage off */ } card.remove(); };
  head.append(el('strong', null, 'Finish setting up'), later);
  card.append(head);
  for (const [icon, name, why, run] of todo) {
    const b = el('button', 'setup-row');
    const ico = el('span', 'n-ico');
    ico.innerHTML = svg(icon);
    const t = el('span', 'txt');
    t.append(el('b', null, name), el('span', null, why));
    b.append(ico, t, el('span', 'go', 'Set up'));
    b.onclick = run;
    card.append(b);
  }
  return card;
}

// Under the greeting: the next event or reminder today, or where Aeva runs when there is none.
function nextUp() {
  const now = Date.now();
  const list = [];
  for (const t of app.timers || []) if (t.kind !== 'timer' && t.due) list.push({ at: t.due, what: t.text || 'Reminder' });
  const events = (calendarOn() && calToday.data && calToday.data.events) || [];
  for (const e of events) if (!e.allDay) list.push({ at: new Date(e.start).getTime(), what: e.title });
  const next = list.filter((x) => x.at > now && dayKey(new Date(x.at)) === dayKey(new Date())).sort((x, y) => x.at - y.at)[0];
  if (next) return `Next: ${next.what}, ${fmt({ hour: 'numeric', minute: '2-digit' }, new Date(next.at))}`;
  return `Running privately on this ${app.hw ? app.hw.identity.name : 'computer'}`;
}

// ---------- start screen: widgets ----------
// Quick actions under the widgets. Weather and calendar have their own widgets now.
const QUICK = [
  { icon: 'screen', color: 'var(--accent)', label: 'Screen', ask: 'Explain what\'s on my screen', when: (f) => f.screen, run: (t) => askAboutScreen(t) },
  { icon: 'mic', color: 'var(--pink)', label: 'Voice', tip: 'Ask by voice', when: (f) => f.voice, run: () => toggleMic() },
  { icon: 'doc', color: 'var(--teal)', label: 'Document', tip: 'Pick a document to summarise', when: (f) => f.files, run: () => { input.value = 'Summarise this document in a few bullet points.'; autoSize(); updateSend(); $('#file-input').click(); } },
  { icon: 'pen', color: 'var(--indigo)', label: 'Write', tip: 'Start writing an email', when: () => true, run: () => { input.value = 'Write an email '; autoSize(); updateSend(); input.focus(); } },
  { icon: 'bookmark', color: 'var(--green)', label: 'Remember', tip: 'Tell Aeva something to remember', when: () => app.vault && app.vault.unlocked && settings.memoryEnabled, run: () => { input.value = 'Remember that '; autoSize(); updateSend(); input.focus(); } },
];

const tz = () => (app.live && app.live.timeZone) || undefined;
const fmt = (opts, d = new Date()) => new Intl.DateTimeFormat(undefined, { timeZone: tz(), ...opts }).format(d);
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Weather: a picture from the WMO code (Open-Meteo).
function skyOf(code, isDay) {
  if (code >= 95) return { icon: 'bolt', sky: 'storm' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: 'snow', sky: 'snow' };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { icon: 'rain', sky: 'rain' };
  if (code === 45 || code === 48) return { icon: 'fog', sky: 'fog' };
  if (code === 3) return { icon: 'cloud', sky: 'cloud' };
  if (code === 2) return { icon: isDay ? 'cloudsun' : 'cloudmoon', sky: 'partly' };
  return { icon: isDay ? 'sun' : 'moon', sky: 'clear' };
}

// The tile's mood: the sky (clear, partly, cloud, fog, rain, snow, storm), day or night,
// dawn or dusk, and a warm or icy tint when it is hot or freezing.
function moodOf(card) {
  const first = (card.hours || []).find((h) => !h.sun);
  const isDay = first ? first.isDay : card.isDay;
  const { sky } = skyOf(card.code, isDay);
  const c = card.unit === 'F' ? (card.temp - 32) * 5 / 9 : card.temp;
  const cls = [`mood-${sky}`, isDay ? 'is-day' : 'is-night'];
  if (card.phase && ['clear', 'partly', 'cloud'].includes(sky)) cls.push(`at-${card.phase}`);
  if (c >= 30) cls.push('temp-hot');
  else if (c <= 2) cls.push('temp-cold');
  return { sky, isDay, cls };
}

// Moving layers behind the text. CSS draws and animates them; with motion off they stand still.
function weatherFx(sky, isDay, cls) {
  const fx = el('div', 'w-fx');
  fx.setAttribute('aria-hidden', 'true');
  const add = (c) => fx.append(el('div', c));
  const twilight = cls.includes('at-dawn') || cls.includes('at-dusk'); // the sun low on the horizon, day or night
  if (sky === 'clear' || sky === 'partly') add(isDay || twilight ? 'fx-sun' : 'fx-stars');
  if (!isDay && !twilight && sky === 'clear') add('fx-moon');
  if (sky === 'partly' || sky === 'cloud' || sky === 'rain' || sky === 'storm' || sky === 'snow') { add('fx-cloud c1'); add('fx-cloud c2'); }
  if (sky === 'cloud') add('fx-cloud c3');
  if (sky === 'rain' || sky === 'storm') { add('fx-rain r1'); add('fx-rain r2'); }
  if (sky === 'storm') add('fx-flash');
  if (sky === 'snow') { add('fx-snow s1'); add('fx-snow s2'); }
  if (sky === 'fog') { add('fx-fog f1'); add('fx-fog f2'); }
  if (cls.includes('temp-hot')) add('fx-heat');
  if (cls.includes('temp-cold')) add('fx-frost');
  return fx;
}

// "15:00" in the location's own time, shown as this computer formats hours ("3 PM" or "15").
const hourName = (iso) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}:00Z`));
const clockName = (iso) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(new Date(`${iso}:00Z`));

// The weather tile is small unless the user opens it (remembered on this computer).
let weatherOpen = false;
try { weatherOpen = localStorage.getItem('aeva.weatherOpen') === '1'; } catch { /* closed */ }

let hourScroll = 0; // keeps the strip where it was when the tile is redrawn
function hourlyStrip(hours) {
  const strip = el('div', 'w-hours');
  strip.setAttribute('aria-label', 'Today, hour by hour');
  let first = true;
  for (const h of hours) {
    const col = el('div', `w-hour${h.sun ? ' sun' : ''}`);
    const ico = el('div', 'w-hour-ico');
    if (h.sun) {
      ico.innerHTML = svg(h.sun === 'sunrise' ? 'sunrise' : 'sunset');
      col.append(el('div', 'w-hour-name', clockName(h.time)), el('div', 'w-hour-rain', ''), ico, el('div', 'w-hour-t', h.sun === 'sunrise' ? 'Sunrise' : 'Sunset'));
      col.title = `${h.sun === 'sunrise' ? 'Sunrise' : 'Sunset'} at ${clockName(h.time)}`;
    } else {
      ico.innerHTML = svg(skyOf(h.code, h.isDay).icon);
      col.append(el('div', 'w-hour-name', first ? 'Now' : hourName(h.time)), el('div', 'w-hour-rain', h.rain >= 20 ? `${h.rain}%` : ''), ico, el('div', 'w-hour-t', `${h.temp}°`));
      col.title = `${first ? 'Now' : hourName(h.time)}: ${h.temp}°${h.rain != null ? `, ${h.rain}% chance of rain` : ''}`;
      first = false;
    }
    strip.append(col);
  }
  // A mouse wheel scrolls the strip sideways; trackpads already do.
  strip.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || strip.scrollWidth <= strip.clientWidth) return;
    const atEnd = e.deltaY > 0 ? strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1 : strip.scrollLeft <= 0;
    if (atEnd) return; // let the page scroll on
    e.preventDefault();
    strip.scrollLeft += e.deltaY;
  }, { passive: false });
  strip.addEventListener('scroll', () => { hourScroll = strip.scrollLeft; });
  requestAnimationFrame(() => { strip.scrollLeft = hourScroll; });
  return strip;
}

function widget(cls, title) {
  const w = el('div', `widget ${cls}`);
  if (title) w.append(el('div', 'w-title', title));
  return w;
}

function weatherWidget() {
  const l = app.live || {};
  const card = l.weather && l.weather.card;
  if (!card) {
    const w = widget('w-weather w-empty');
    if (!l.internet) {
      w.append(el('div', 'w-note', 'Weather needs the internet. Aeva uses it only for weather and the places you ask about.'));
      const b = el('button', 'w-link', 'Turn on');
      b.onclick = () => openSettings('location');
      w.append(b);
    } else {
      w.append(el('div', 'w-note', l.location ? `Getting the weather for ${l.location.short}…` : 'Finding your location…'));
      const b = el('button', 'w-link', 'Set my city');
      b.onclick = () => openSettings('location');
      w.append(b);
    }
    return w;
  }
  const today = card.days[0] || {};
  const { sky, isDay, cls } = moodOf(card);
  const w = el('div', `widget w-weather ${cls.join(' ')}${l.weather.stale ? ' stale' : ''}${weatherOpen ? '' : ' w-compact'}`);
  w.append(weatherFx(sky, isDay, cls));
  const toggle = el('button', 'w-toggle');
  toggle.innerHTML = svg('chevron');
  toggle.title = weatherOpen ? 'Show less' : 'Show hourly forecast';
  toggle.setAttribute('aria-label', toggle.title);
  toggle.setAttribute('aria-expanded', String(weatherOpen));
  toggle.onclick = () => {
    weatherOpen = !weatherOpen;
    try { localStorage.setItem('aeva.weatherOpen', weatherOpen ? '1' : '0'); } catch { /* not kept */ }
    refreshWidgets(true);
  };

  if (!weatherOpen) {
    // Small: one line with now, today's high and low, and the next 3 days.
    const row = el('button', 'w-top w-row');
    row.title = [l.weather.now, ...l.weather.days].join('\n') + (l.weather.stale ? '\n(Old: no internet connection)' : '') + '\n\nClick to ask about tomorrow.';
    row.onclick = () => ask('What\'s the weather like tomorrow?');
    const ico = el('span', 'w-row-ico');
    ico.innerHTML = svg(skyOf(card.code, isDay).icon);
    const info = el('span', 'w-row-info');
    info.append(el('span', 'w-row-place', `${(l.location && l.location.short) || 'Here'} · ${card.cond.charAt(0).toUpperCase() + card.cond.slice(1)}`),
      el('span', 'w-row-hl', `H:${today.hi}°  L:${today.lo}°`));
    const days = el('span', 'w-row-days');
    card.days.slice(1, 4).forEach((d, i) => {
      const c = el('span', 'w-row-day');
      const di = el('span', 'w-row-day-ico');
      di.innerHTML = svg(skyOf(d.code, 1).icon);
      c.append(el('span', 'n', i === 0 ? 'Tmrw' : new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${d.date}T12:00:00Z`))), di, el('span', 't', `${d.hi}°`));
      days.append(c);
    });
    row.append(ico, el('span', 'w-row-temp', `${card.temp}°`), info, days);
    w.append(row, toggle);
    return w;
  }

  // The top part (now and the next 3 days) is one button: it asks about tomorrow.
  const top = el('button', 'w-top');
  top.title = [l.weather.now, ...l.weather.days].join('\n') + (l.weather.stale ? '\n(Old: no internet connection)' : '') + '\n\nClick to ask about tomorrow.';
  top.onclick = () => ask('What\'s the weather like tomorrow?');
  const place = el('div', 'w-place');
  place.innerHTML = svg('arrow');
  place.append(el('span', null, (l.location && l.location.short) || 'Here'));
  const temp = el('div', 'w-temp', `${card.temp}°`);
  const cond = el('div', 'w-cond');
  cond.innerHTML = svg(skyOf(card.code, isDay).icon);
  cond.append(el('span', null, card.cond.charAt(0).toUpperCase() + card.cond.slice(1)));
  const hl = el('div', 'w-hl', `H:${today.hi}°  L:${today.lo}°`);
  const nowCol = el('div', 'w-now');
  nowCol.append(place, temp, cond, hl);
  top.append(nowCol);
  // The next 3 days: weekday, picture, high and low, chance of rain when it matters.
  const next = card.days.slice(1, 4);
  if (next.length) {
    const fc = el('div', 'w-forecast');
    next.forEach((d, i) => {
      const col = el('div', 'w-day');
      const name = i === 0 ? 'Tmrw' : new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${d.date}T12:00:00Z`));
      const ico = el('div', 'w-day-ico');
      ico.innerHTML = svg(skyOf(d.code, 1).icon);
      col.append(el('div', 'w-day-name', name), ico);
      col.append(el('div', 'w-day-rain', d.rain >= 20 ? `${d.rain}%` : ''));
      const t = el('div', 'w-day-t');
      t.append(el('span', 'hi', `${d.hi}°`), el('span', 'lo', `${d.lo}°`));
      col.append(t);
      fc.append(col);
    });
    top.append(fc);
  }
  w.append(top, toggle);
  // Today, hour by hour (not in weather saved before this version: it comes with the next update).
  const hours = card.hours || [];
  if (hours.length) w.append(hourlyStrip(hours));
  return w;
}

// Today's events, fetched by the main process (cached there for 5 minutes).
let calToday = { at: 0, data: null };
async function loadCalendar(force) {
  if (!calendarOn() || !pai.calendarToday) return;
  if (!force && Date.now() - calToday.at < 4 * 60 * 1000) return;
  calToday.at = Date.now();
  try { calToday.data = await pai.calendarToday(force); } catch (err) { calToday.data = { connected: true, error: cleanErr(err.message) }; }
  refreshWidgets();
}

function calendarWidget() {
  const w = el('button', 'widget w-cal');
  const head = el('div', 'w-cal-head');
  const ico = el('span', 'w-rem-ico w-cal-ico'); // the date is in the greeting above
  ico.innerHTML = svg('calendar');
  head.append(ico, el('span', 'w-title', 'Today'));
  w.append(head);
  const list = el('div', 'w-events');
  if (!calendarOn()) {
    list.append(el('div', 'w-note', app.accounts && app.accounts.calendar ? 'Calendar is off while computer actions are off.' : 'Connect Google Calendar to see your day.'));
    w.onclick = () => openSettings('accounts');
    w.title = 'Settings → Mail & Calendar';
  } else {
    w.onclick = () => ask('What\'s on my calendar today?');
    w.title = 'Click to ask about your day.';
    const d = calToday.data;
    const events = (d && d.events) || null;
    if (!events) list.append(el('div', 'w-note', d && d.error ? 'Couldn\'t read the calendar.' : 'Loading…'));
    else {
      const ms = (e) => new Date(e.allDay ? `${e.start}T00:00` : e.start).getTime();
      const left = events.filter((e) => e.allDay || new Date(e.end || e.start).getTime() > Date.now()).sort((x, y) => ms(x) - ms(y));
      if (!left.length) list.append(el('div', 'w-note', events.length ? 'No more events today' : 'No events today'));
      for (const e of left.slice(0, 2)) {
        const row = el('div', 'w-event');
        row.append(el('div', 'w-ev-title', e.title), el('div', 'w-ev-time', e.allDay ? 'All day' : fmt({ hour: 'numeric', minute: '2-digit' }, new Date(e.start))));
        if (d.locked) row.title = 'Unlock your vault to see what it is';
        list.append(row);
      }
      if (left.length > 2) list.append(el('div', 'w-more', `${left.length - 2} more`));
    }
  }
  w.append(list);
  return w;
}

function whenLabel(due) {
  const d = new Date(due);
  const t = fmt({ hour: 'numeric', minute: '2-digit' }, d);
  const today = new Date();
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  if (dayKey(d) === dayKey(today)) return `Today, ${t}`;
  if (dayKey(d) === dayKey(tomorrow)) return `Tomorrow, ${t}`;
  return `${fmt({ weekday: 'short' }, d)}, ${t}`;
}
function leftLabel(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 1) return 'less than a minute left';
  if (m < 60) return `${m} min left`;
  return `${Math.floor(m / 60)} h ${m % 60} min left`;
}

let reminderFormOpen = false;
function remindersWidget() {
  const items = app.timers || [];
  const w = widget('w-rem');
  const head = el('div', 'w-rem-head');
  const ico = el('span', 'w-rem-ico');
  ico.innerHTML = svg('list');
  const count = el('span', 'w-count', String(items.length));
  const add = el('button', 'w-add');
  add.innerHTML = svg('plus');
  add.title = reminderFormOpen ? 'Cancel' : 'New reminder';
  add.setAttribute('aria-label', add.title);
  if (reminderFormOpen) w.classList.add('form-open');
  add.onclick = () => { reminderFormOpen = !reminderFormOpen; refreshWidgets(true); };
  head.append(ico, el('span', 'w-title', 'Reminders'), count, add);
  w.append(head);
  if (reminderFormOpen) w.append(reminderForm());
  const list = el('div', 'w-rem-list');
  if (!items.length && !reminderFormOpen) {
    list.append(el('div', 'w-note', 'Nothing due. Press + or say “remind me at 5 pm to call Sam”.'));
  }
  for (const t of items.slice(0, 4)) {
    const row = el('div', 'w-rem-row');
    const done = el('button', 'w-check');
    done.title = t.kind === 'timer' ? 'Cancel this timer' : 'Done: remove this reminder';
    done.setAttribute('aria-label', done.title);
    done.onclick = async () => { row.classList.add('done'); setTimeout(() => pai.cancelReminder(t.id), 350); };
    const txt = el('div', 'w-rem-txt');
    txt.append(el('div', 'w-rem-name', t.kind === 'timer' ? `${t.label || 'Timer'}` : (t.text || 'Reminder')));
    txt.append(el('div', `w-rem-when${t.kind === 'timer' ? ' timer' : ''}`, t.kind === 'timer' ? leftLabel(t.due - Date.now()) : t.when ? t.when.replace(/^when/, 'When') : whenLabel(t.due)));
    row.append(done, txt);
    list.append(row);
  }
  if (items.length > 4) list.append(el('div', 'w-more', `${items.length - 4} more`));
  w.append(list);
  return w;
}

function reminderForm() {
  const f = el('form', 'w-rem-form');
  const text = el('input');
  text.type = 'text';
  text.placeholder = 'Remind me to…';
  text.maxLength = 200;
  text.required = true;
  const day = el('select');
  for (let i = 0; i < 7; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    const o = el('option', null, i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : fmt({ weekday: 'long' }, d));
    o.value = dayKey(d);
    day.append(o);
  }
  const time = el('input');
  time.type = 'time';
  const soon = new Date(Date.now() + 60 * 60 * 1000);
  time.value = `${String(soon.getHours()).padStart(2, '0')}:00`;
  if (soon.getDate() !== new Date().getDate()) day.selectedIndex = 1;
  time.required = true;
  const go = el('button', 'btn', 'Add');
  go.type = 'submit';
  const row = el('div', 'w-rem-form-row');
  row.append(day, time, go);
  f.append(text, row);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const at = `${day.value} ${time.value}`;
    if (new Date(`${day.value}T${time.value}`).getTime() <= Date.now()) { toast('That time has already passed.', 'error'); return; }
    const r = await pai.addReminder(at, text.value.trim());
    if (r && r.error) { toast(`Reminder not set: ${r.error}`, 'error'); return; }
    reminderFormOpen = false;
    refreshWidgets(true);
  };
  setTimeout(() => text.focus(), 30);
  f.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); reminderFormOpen = false; refreshWidgets(true); } };
  return f;
}

function quickActions(f) {
  const row = el('div', 'quick');
  for (const q of QUICK.filter((x) => x.when(f)).slice(0, 4)) {
    const b = el('button', 'quick-btn');
    const ico = el('span', 'q-ico');
    ico.style.background = q.color;
    ico.innerHTML = svg(q.icon);
    b.append(ico, el('span', 'q-label', q.label));
    b.title = q.tip || q.ask || q.label;
    b.onclick = () => q.run(q.ask);
    row.append(b);
  }
  return row;
}

// The parts of the start screen that change often (clock, weather, reminders, calendar)
// are redrawn in place, and only when what they show has changed.
const widgetKeys = {};
let introWidgets = false;
function refreshWidgets(force) {
  const box = $('#widgets');
  if (!box) return;
  const now = new Date();
  const hero = $('#w-clock');
  if (hero) { // "9:41" large, "AM" small (12-hour clocks only)
    const parts = new Intl.DateTimeFormat(undefined, { timeZone: tz(), hour: 'numeric', minute: '2-digit' }).formatToParts(now);
    const period = parts.find((p) => p.type === 'dayPeriod');
    const time = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
    hero.replaceChildren(time);
    if (period) hero.append(el('span', 'ampm', period.value));
  }
  const date = $('#w-today');
  if (date) date.textContent = fmt({ weekday: 'long', day: 'numeric', month: 'long' }, now);
  const hi = $('#w-greeting');
  if (hi) hi.textContent = greeting();
  const up = $('#w-next');
  if (up) { up.textContent = nextUp(); up.title = up.textContent; }
  const minute = Math.floor(Date.now() / 60000);
  const parts = {
    weather: [weatherWidget, [app.live && app.live.internet, app.live && app.live.location, app.live && app.live.weather]],
    cal: [calendarWidget, [calendarOn(), app.accounts, calToday.data, dayKey(now), minute]],
    rem: [remindersWidget, [app.timers, reminderFormOpen, minute]],
  };
  for (const [id, [make, keyParts]] of Object.entries(parts)) {
    const slot = box.querySelector(`[data-slot="${id}"]`);
    if (!slot) continue;
    const key = JSON.stringify(keyParts);
    if (!force && widgetKeys[id] === key && slot.firstChild) continue;
    if (id === 'rem' && reminderFormOpen && !force && slot.firstChild) continue; // don't wipe a half-typed reminder
    widgetKeys[id] = key;
    const node = make();
    if (introWidgets) node.classList.add('intro');
    slot.replaceChildren(node);
  }
}
setInterval(() => { if (!history.length && !current) { refreshWidgets(); loadCalendar(); } }, 20 * 1000);

function renderWelcome() {
  lastWelcomeKey = '';
  messagesEl.replaceChildren();
  if (app.phase !== 'ready') return;
  const f = app.features || {};
  const w = el('div', 'welcome');

  const hello = el('div', 'hello');
  const left = el('div', 'hello-l');
  left.append(el('div', 'today', ''), el('h3', null, greeting()), el('div', 'sub', ''));
  left.firstChild.id = 'w-today';
  left.children[1].id = 'w-greeting';
  left.children[2].id = 'w-next';
  const clockEl = el('div', 'big-clock');
  clockEl.id = 'w-clock';
  hello.append(left, clockEl);
  w.append(hello);

  const grid = el('div', 'widgets');
  grid.id = 'widgets';
  // Calendar and reminders first, then the quick buttons, then a small weather tile:
  // all visible without scrolling.
  // The calendar has a tile once it is connected; until then it is in "Finish setting up".
  const hasCal = Boolean(app.accounts && app.accounts.calendar);
  grid.classList.toggle('no-cal', !hasCal);
  for (const id of hasCal ? ['cal', 'rem', 'weather'] : ['rem', 'weather']) {
    if (id === 'weather') grid.append(quickActions(f));
    const slot = el('div', `slot slot-${id}`);
    slot.dataset.slot = id;
    grid.append(slot);
  }
  w.append(grid);
  const acc = app.accounts || {};
  if (acc.gmail || acc.calendar) w.append(briefCard());

  const v = app.vault || {};
  if (v.exists && !v.unlocked) {
    const row = el('div', 'notice-row');
    const ico = el('span', 'n-ico');
    ico.innerHTML = svg('lock');
    row.append(ico, el('span', null, 'Your private vault is locked. Unlock it to use memories and see your last chat.'));
    const b = el('button', 'btn ghost', 'Unlock');
    b.onclick = () => openVault();
    row.append(b);
    w.append(row);
  }
  const setup = setupCard();
  if (setup) w.append(setup);
  const hk = app.hotkeys && app.hotkeys.toggle;
  if (hk && hk.ok) {
    const hint = el('div', 'hint');
    hint.append('Show or hide anytime with ', el('kbd', null, prettyKey(hk.accel)));
    w.append(hint);
  }
  messagesEl.append(w);
  showEarlierBar();
  for (const k of Object.keys(widgetKeys)) delete widgetKeys[k];
  introWidgets = true;
  refreshWidgets(true);
  introWidgets = false;
  loadCalendar();
}

function ask(text) {
  input.value = text;
  autoSize();
  send();
}

async function askAboutScreen(text) {
  try {
    addScreenshot(await pai.captureScreen());
    input.value = text;
    autoSize();
    send();
  } catch (e) { toast(cleanErr(e.message), 'error'); }
}

// ---------- messages ----------
function renderMessage(m, animate = false) {
  const wrap = el('div', `msg ${m.role}${animate ? ' enter' : ''}`);
  if (m.role === 'compact') {
    // Where a summary begins: the messages above are read as a summary by the AI (compact.js).
    const d = el('details', 'compact-line');
    const n = Number(m.count || m.covers) || 0;
    d.append(el('summary', null, `${n} earlier message${n === 1 ? '' : 's'} summarized${m.by ? ` by ${m.by}` : ''} · the AI reads the summary from here on`), el('div', 'compact-text', m.text || ''));
    wrap.append(d);
    messagesEl.append(wrap);
    return wrap;
  }
  if (m.role === 'user') {
    const d = m.display || {};
    if (d.thumbs && d.thumbs.length) {
      const t = el('div', 'thumbs');
      for (const src of d.thumbs) { const img = el('img'); img.src = src; img.alt = ''; t.append(img); }
      wrap.append(t);
    }
    if (d.chips && d.chips.length) {
      const t = el('div', 'thumbs');
      for (const c of d.chips) t.append(el('span', 'chip', c));
      wrap.append(t);
    }
    if (d.text) wrap.append(el('div', 'bubble', d.text));
  } else {
    if (m.skill) wrap.append(skillNote(m.skill));
    const b = el('div', 'bubble');
    const r = answerHtml(m.display ? m.display.text : '', m.screen, m.sources, false, m.actions, m.viaTor, m.memory, m.files);
    b.innerHTML = r.html;
    if (r.points.length && m.screen) pointsByLink.set(wrap, { points: r.points, screen: m.screen });
    if (m.memory) memoryByLink.set(wrap, m.memory);
    svgDecorate(b);
    if (typeof workDecorate === 'function') workDecorate(b);
    wrap.append(b);
    addMeta(wrap, m);
  }
  messagesEl.append(wrap);
  return wrap;
}

// Under each answer: read aloud, speed, and any warning (warnings stay visible).
function addMeta(wrap, m) {
  if (m.sources && m.sources.length) {
    // The web pages the answer used, always visible under it.
    const list = el('div', 'sources');
    list.append(el('span', 'src-title', 'Sources'));
    for (const x of m.sources) {
      let host = x.url;
      try { host = new URL(x.url).hostname.replace(/^www\./, ''); } catch { /* keep the address */ }
      const a = el('a', 'src', `${x.n} ${host}`);
      a.href = x.url;
      a.title = `${x.title}\n${x.url}`;
      list.append(a);
    }
    wrap.append(list);
  }
  const meta = el('div', 'meta');
  const text = m.display ? m.display.text : '';
  if (text) {
    const b = el('button', 'read-aloud');
    b.innerHTML = svg('speaker');
    b.append('Read aloud');
    b.title = 'Read this answer aloud';
    b.onclick = () => speaker.speakText(text);
    meta.append(b);
  }
  if (m.waitMs != null) {
    const w = el('span', null, `Waited ${secondsLabel(m.waitMs)}`);
    w.title = 'Time from sending the question to the first word of the answer.'
      + (m.promptTokens ? `\nBefore writing, the model read ${m.promptTokens.toLocaleString()} tokens (instructions, notes and the chat) in ${secondsLabel(m.promptMs)}.` : '');
    meta.append(w);
  }
  // Answered online (lib/cloud.js): which model, the tokens, the estimated cost.
  if (m.cloud) meta.append(el('span', 'cloud-meta', cloudMeta(m.cloud)));
  if (m.tps) meta.append(el('span', null, `${m.tps.toFixed(1)} tokens/s`));
  if (m.stopped) meta.append(el('span', null, m.talkedOver ? 'Stopped: you talked over me' : 'Stopped'));
  if (m.warn) { meta.append(el('span', 'warn', m.warn)); meta.classList.add('show'); }
  if (m.meta && !m.tps && !m.warn) meta.append(el('span', null, m.meta)); // chats saved by older versions
  wrap.append(meta);
  if (typeof calendarCards === 'function') calendarCards(wrap, m); // calendar changes to confirm (mail-ui.js)
  memoryCard(wrap, m);
  fileCard(wrap, m);
  if (typeof draftCards === 'function') draftCards(wrap, m); // templates and skills to save (skills-ui.js)
  if (typeof messageCards === 'function') messageCards(wrap, m); // email and WhatsApp drafts (messages-ui.js)
  searchCard(wrap, m);
}

// What Aeva wrote to remember, forget or save: nothing is kept until the user presses Keep
// (main.js holds it), so a page or document can't plant a "fact" by itself.
function memoryCard(wrap, m) {
  const list = (m.memory || []).filter((r) => r.pending && r.memId);
  if (!list.length) return;
  const card = el('div', 'confirm-card');
  card.append(el('div', 'confirm-title', '🧠 Keep this in your vault?'));
  const what = { remember: 'Remember', forget: 'Forget', save: 'Save a note' };
  for (const r of list) {
    const where = r.kind === 'save' ? ` (${[r.folder || 'Notes', r.title].filter(Boolean).join(' › ')})` : r.section ? ` (${r.section})` : '';
    card.append(el('div', 'confirm-text', `${what[r.kind] || r.kind}${where}: ${r.kind === 'save' ? r.text.slice(0, 200) + (r.text.length > 200 ? '…' : '') : r.text}`));
  }
  const row = el('div', 'confirm-actions');
  const yes = el('button', 'btn', 'Keep');
  const no = el('button', 'btn ghost', 'Don\'t keep');
  const decide = async (keep) => {
    yes.disabled = true; no.disabled = true;
    const res = await pai.decideMemory(list[0].memId, keep);
    // Each tag gets its outcome, in the same order as before.
    const out = res.results || list.map((r) => ({ kind: r.kind, ok: false, error: res.message }));
    m.memory = m.memory.map((r) => (r.memId === list[0].memId ? (out.shift() || { ...r, pending: false }) : r));
    memoryByLink.set(wrap, m.memory);
    card.replaceChildren(el('div', res.ok ? 'confirm-done' : 'confirm-text', `${res.ok ? '✓' : res.cancelled ? '✗' : '⚠️'} ${res.message}`));
    const bubble = wrap.querySelector('.bubble');
    if (bubble) bubble.innerHTML = answerHtml(m.display ? m.display.text : '', m.screen, m.sources, false, m.actions, m.viaTor, m.memory, m.files).html;
    svgDecorate(bubble);
    if (bubble && typeof workDecorate === 'function') workDecorate(bubble);
    if (res.ok && !res.cancelled) {
      renderVault();
      const saved = m.memory.filter((x) => x.ok && x.kind === 'save').length;
      const kept = m.memory.filter((x) => x.ok && x.kind === 'remember' && !x.duplicate).length;
      if (saved || kept) toast([kept ? `Remembered ${kept} thing${kept > 1 ? 's' : ''}` : '', saved ? `saved ${saved} note${saved > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ') + ' in your vault', 'ok', 3000);
    }
    try { pai.saveChat(history); } catch { /* not saved */ }
  };
  yes.onclick = () => decide(true);
  no.onclick = () => decide(false);
  row.append(yes, no);
  card.append(row);
  wrap.append(card);
}

// SVG drawings in answers (svg.js): shown as pictures; "Save to vault" keeps one in Files › Drawings.
function svgDecorate(bubble) {
  if (!bubble || typeof PaiSvg === 'undefined') return;
  PaiSvg.decorate(bubble, {
    onSave: async (svgText) => {
      const title = ((svgText.match(/<title>([^<]{1,60})<\/title>/i) || [])[1] || 'Drawing').replace(/[\\/:*?"<>|]/g, '').trim() || 'Drawing';
      const r = await pai.work('toVault', { name: `${title} ${new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')}.svg`, text: svgText, folder: 'Drawings' });
      if (r && r.ok) toast(`Saved in the vault: ${r.rel.replace(/^Files\//, '').replace(/\//g, ' › ')}`, 'ok', 4000);
      else toast((r && (r.message || r.error)) || 'It couldn\'t be saved.', 'error', 5000);
    },
  });
}

// Files and folders in the vault waiting for Confirm (main.js files:decide): a delete, or a change
// asked for after outside content. One card, a Confirm and Cancel for each.
function fileCard(wrap, m) {
  const list = (m.files || []).filter((r) => r.pending && r.confirmId);
  if (!list.length) return;
  const card = el('div', 'confirm-card');
  card.append(el('div', 'confirm-title', '🗂 Do this in your vault?'));
  const verb = { folder: 'Make the folder', file: 'Save', edit: 'Change', move: 'Move', delete: 'Delete' };
  const where = (p) => String(p || '').split('/').join(' › ');
  for (const r of list) {
    const row = el('div', 'confirm-row');
    row.append(el('div', 'confirm-text', `${verb[r.op] || r.op} ${r.op === 'move' ? `${where(r.from)} → ${where(r.to)}` : where(r.path)}${r.preview ? `: ${r.preview.slice(0, 160)}${r.preview.length > 160 ? '…' : ''}` : ''}`));
    const actions = el('div', 'confirm-actions');
    const yes = el('button', r.op === 'delete' ? 'btn danger' : 'btn', r.op === 'delete' ? 'Delete' : 'Confirm');
    const no = el('button', 'btn ghost', 'Cancel');
    const decide = async (keep) => {
      yes.disabled = true; no.disabled = true;
      const res = await pai.decideFile(r.confirmId, keep);
      const i = m.files.indexOf(r);
      if (i >= 0) m.files[i] = { ...r, pending: false, ok: Boolean(res.ok), message: res.ok ? '' : res.cancelled ? 'cancelled' : res.message, replaced: res.replaced };
      actions.replaceChildren(el('span', res.ok ? 'confirm-done' : 'confirm-text', `${res.ok ? '✓' : res.cancelled ? '✗' : '⚠️'} ${res.message || ''}`));
      const bubble = wrap.querySelector('.bubble');
      if (bubble) bubble.innerHTML = answerHtml(m.display ? m.display.text : '', m.screen, m.sources, false, m.actions, m.viaTor, m.memory, m.files).html;
      svgDecorate(bubble);
      if (res.ok && typeof renderVault === 'function') renderVault();
      try { pai.saveChat(history); } catch { /* not saved */ }
    };
    yes.onclick = () => decide(true);
    no.onclick = () => decide(false);
    actions.append(yes, no);
    row.append(actions);
    card.append(row);
  }
  wrap.append(card);
}

// A search that didn't work through Tor: offer this one question again without Tor. The
// user decides; DuckDuckGo then sees the IP address for that search only.
function searchCard(wrap, m) {
  if (!m.searchFailed || m.searchRetried) return;
  const i = history.indexOf(m);
  const q = i > 0 ? history[i - 1] : null;
  const question = q && q.role === 'user' && q.display ? q.display.text : '';
  if (!question) return;
  const card = el('div', 'confirm-card');
  card.append(el('div', 'confirm-title', '🔎 The search didn\'t work through Tor'),
    el('div', 'confirm-text', `${m.searchFailed.reason}. You can ask again with the search sent directly, just this once: DuckDuckGo or Wikipedia then see this computer's IP address for that search.`));
  const row = el('div', 'confirm-actions');
  const go = el('button', 'btn', 'Search once without Tor');
  go.onclick = () => {
    if (current) return;
    m.searchRetried = true;
    card.remove();
    directSearchOnce = true;
    if (!send(null, '🌐 searched without Tor', false, false, question)) directSearchOnce = false;
  };
  row.append(go);
  card.append(row);
  wrap.append(card);
}

// "May I look at your screen?" A press on the screen only: a spoken yes could come from a video.
function screenCard(c, ask) {
  const card = el('div', 'confirm-card screen-ask');
  card.setAttribute('role', 'group');
  card.setAttribute('aria-label', 'May I look at your screen?');
  const where = ask.online ? `It will be sent to ${ask.online}, the online AI answering this question.` : 'It stays on this computer and isn\'t saved.';
  card.append(el('div', 'confirm-title', '👁 May I look at your screen?'),
    el('div', 'confirm-text', ask.guide ? 'To guide you I take a picture of the screen at each step, until the guide ends. The pictures stay on this computer and aren\'t saved.'
      : `I take one picture of everything showing on it, without my own window. ${where}`));
  const row = el('div', 'confirm-actions');
  const press = (label, how, cls) => {
    const b = el('button', cls, label);
    b.onclick = async () => {
      row.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      await pai.screenAnswer(ask.id, how);
      if (how === 'always') { settings = await pai.getSettings(); refreshSettings(true); }
    };
    row.append(b);
  };
  press(ask.guide ? 'Allow for this guide' : 'Allow once', 'once', 'btn');
  if (ask.always) press('Always allow', 'always', 'btn ghost');
  press('Don\'t allow', 'no', 'btn ghost');
  card.append(row);
  c.wrap.append(card);
  c.screenCard = card;
  scrollDown(true);
  if (c.speak) speaker.enqueue('May I look at your screen? Press Allow if so.');
}

// "Using skill: …" above an answer (lib/skills.js picks it, or the user did with "/").
function skillNote(s) {
  const how = { chosen: 'you chose it', name: 'you named it', meaning: 'it matches your question', words: 'it matches your question' }[s.how] || '';
  const n = el('div', 'skill-note', `${s.icon || '🧩'} Using skill: ${s.name}`);
  n.title = `Aeva used this skill because ${how}. Settings → Skills changes it, or turns off picking skills by itself.`;
  return n;
}

// 0.4 s, 6.2 s, 14 s, 1 min 5 s
function secondsLabel(ms) {
  const s = Math.max(0, ms) / 1000;
  if (s < 10) return `${s.toFixed(1)} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const r = Math.round(s);
  return `${Math.floor(r / 60)} min${r % 60 ? ` ${r % 60} s` : ''}`;
}

function renderHistory() {
  messagesEl.replaceChildren();
  if (!history.length) { renderWelcome(); return; }
  history.forEach((m) => renderMessage(m));
  showEarlierBar();
  renderQueue();
  scrollDown(true);
}

// ---------- one main chat ----------
// The chats before this one (saved in the vault) can be scrolled back to, above the messages:
// "New chat" starts a new part of the same long chat. Read-only, newest nearest to this chat.
let earlierEl = null; // stays while the messages under it are drawn again
let earlierNext = 0;
function closeEarlier() {
  if (earlierEl) earlierEl.remove();
  earlierEl = null;
  earlierNext = 0;
}
function showEarlierBar() {
  const v = app.vault || {};
  if (!v.unlocked || app.incognito) { closeEarlier(); return; }
  if (!earlierEl) {
    earlierEl = el('div', 'earlier');
    const b = el('button', 'earlier-more', 'Show earlier chats');
    b.type = 'button';
    b.onclick = () => loadEarlier(b);
    earlierEl.append(b);
  }
  if (messagesEl.firstChild !== earlierEl) messagesEl.prepend(earlierEl);
}
async function loadEarlier(button) {
  const box = earlierEl;
  button.disabled = true;
  const r = await pai.vault('earlier', earlierNext);
  if (box !== earlierEl || !box) return; // locked or a new chat meanwhile
  button.disabled = false;
  if (!r || r.error) { toast((r && r.error) || 'The earlier chats couldn\'t be read.', 'error'); return; }
  const below = messagesEl.scrollHeight - messagesEl.scrollTop;
  for (const c of r.chats) {
    const part = el('div', 'earlier-chat');
    part.append(el('div', 'earlier-title', [c.when, c.title].filter(Boolean).join(' · ')));
    for (const m of c.messages) {
      const wrap = el('div', `msg ${m.role}`);
      const b = el('div', 'bubble');
      if (m.role === 'user') b.textContent = m.text;
      else { b.innerHTML = answerHtml(m.text, null, []).html; svgDecorate(b); }
      wrap.append(b);
      part.append(wrap);
    }
    button.after(part); // older ones above newer ones
  }
  earlierNext = r.next;
  if (!r.more) button.replaceWith(el('div', 'earlier-end', r.next ? 'This is where your chats begin' : 'No earlier chats yet'));
  messagesEl.scrollTop = messagesEl.scrollHeight - below; // what was on screen stays there
}

// A chat that goes on and on: what lies far behind its newest summary moves to the saved chats
// (compact.js roll), where it is shown and looked up like any other.
let rolling = false;
async function rollChat() {
  const r = PaiCompact.roll(history);
  const v = app.vault || {};
  if (!r || rolling || current || !v.unlocked || app.incognito || !settings.saveChats) return;
  rolling = true;
  try {
    const kept = await pai.vault('archive', r.old);
    // Only when it was written, and the chat is still the same one.
    if (typeof kept !== 'string' || current || app.incognito || history[r.old.length] !== r.kept[0]) return;
    history = history.slice(r.old.length);
    pai.saveChat(history);
    closeEarlier();
    renderHistory();
  } finally { rolling = false; }
}

// Exchanges from a paired phone, which uses this same chat (main.js askFromPhone). One that comes
// while an answer is being written here waits for its end.
let arrived = [];
function addArrived() {
  if (current || !arrived.length) return;
  const list = arrived;
  arrived = [];
  const v = app.vault || {};
  if (!v.unlocked) return; // locked since: it stays on the phone
  const aside = Boolean(app.incognito); // the main chat is put aside: it goes there, not in the incognito one
  let chat = aside ? chatBeforeIncognito || [] : history;
  const redraw = !chat.length || list.some((x) => x.compact);
  for (const x of list) {
    const same = chat.length >= x.base && x.base > 0 && PaiCompact.textOf(chat[x.base - 1]) === x.last;
    if (x.compact && same) chat = PaiCompact.insert(chat, x.compact.from, x.compact.covers, { text: x.compact.text, covers: x.compact.covers, count: x.compact.count, by: x.compact.by, at: Date.now() });
    chat = [...chat, x.user, x.assistant];
  }
  if (aside) { chatBeforeIncognito = chat; return; }
  history = chat;
  if (redraw) renderHistory();
  else { for (const x of list) { renderMessage(x.user); renderMessage(x.assistant); } renderQueue(); scrollDown(false); }
  pai.saveChat(history);
  rollChat();
}
pai.onArrived((x) => { arrived.push(x); addArrived(); });
// The older part of this chat was summarized after an answer (main.js compactAfter): the marker
// goes in where it ends, if this still is the chat it was made of. Not during an answer, which
// counts its messages from the newest marker: it is made again after that one.
pai.onCompacted((ev) => {
  if (current || app.incognito) return;
  const from = history.length - PaiCompact.forModel(history).history.length;
  const at = from + Number(ev.covers || 0);
  if (!(at > from) || at > history.length) return;
  const [sent] = PaiFileTags.forModel(PaiWorkTags.forModel(PaiDoTags.forModel([history[at - 1]])));
  if (PaiCompact.sentText(sent) !== ev.last) return;
  putMarker(from, ev);
  pai.saveChat(history);
  setTimeout(rollChat, 0);
});
function putMarker(from, ev) {
  const at = Math.max(0, Math.min(history.length, from + Number(ev.covers || 0)));
  history = PaiCompact.insert(history, from, Number(ev.covers || 0), { text: String(ev.text || ''), covers: ev.covers, count: ev.count, by: ev.by, at: Date.now() });
  const before = messagesEl.querySelectorAll(':scope > .msg:not(.dictation):not(.queued)')[at];
  const node = renderMessage(history[at]);
  if (before) messagesEl.insertBefore(node, before);
  return at;
}
pai.onNewFromPhone(() => { if (!current && !app.incognito) { addArrived(); $('#btn-new').onclick(); } });

function scrollDown(force) {
  const near = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 140;
  if (force || near) messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: animated() && !force ? 'smooth' : 'auto' });
}

// ---------- attachments ----------
let nextId = 1;
function addPending(item) {
  item.id = nextId++;
  pending.push(item);
  renderPending();
  updateSend();
  return item;
}
function removePending(id) {
  pending = pending.filter((p) => p.id !== id);
  renderPending();
  updateSend();
}
function renderPending() {
  const box = $('#attachments');
  box.replaceChildren();
  const chip = typeof templateChip === 'function' ? templateChip() : null;
  if (chip) box.append(chip);
  for (const p of pending) {
    const a = el('div', `att${p.busy ? ' pending' : ''}`);
    if (p.thumb) { const img = el('img'); img.src = p.thumb; img.alt = ''; a.append(img); }
    a.append(el('span', 'name', p.busy ? `${p.label} · reading…` : p.label));
    const x = el('button', null, '×');
    x.setAttribute('aria-label', `Remove ${p.label}`);
    x.onclick = () => removePending(p.id);
    a.append(x);
    box.append(a);
  }
}

function deny(what) {
  toast(`${what} ${app.phase === 'ready' ? `aren't available in ${app.plan.tier.label} mode on this device.` : 'will be available once the model has loaded.'}`, 'warn');
}

function addScreenshot(shot) {
  if (!app.features.screen) return deny('Screen questions');
  pending = pending.filter((p) => p.kind !== 'screen'); // one at a time, so points refer to it
  addPending({
    label: 'Screenshot', thumb: shot.url, kind: 'screen',
    screen: { display: shot.display, imageSize: shot.imageSize },
    parts: [{ type: 'text', text: 'Screenshot of my screen:' }, { type: 'image', url: shot.url }],
  });
  openPanelAndFocus();
}

// A file's text: in the question as it is, or (too long for one go) read in parts.
function addTextFile(name, text, what = '') {
  const f = app.features;
  const desc = what ? ` (${what})` : '';
  if (text.length > f.maxFileChars) {
    addPending({
      kind: 'file', label: `📄 ${name} · read in parts`,
      parts: [{ type: 'text', text: `File "${name}"${desc}, long, read in parts:` }, { type: 'document', name, text: text.slice(0, 1000000) }],
    });
  } else {
    addPending({ kind: 'file', label: `📄 ${name}`, parts: [{ type: 'text', text: `File "${name}"${desc}:\n\`\`\`\n${text}\n\`\`\`` }] });
  }
}

async function addFile(file) {
  const f = app.features;
  const type = file.type || '';
  const name = file.name || 'file';
  // An SVG drawing: its code (it is text) and, for a model that sees images, the picture.
  if (type === 'image/svg+xml' || /\.svg$/i.test(name)) {
    const item = addPending({ label: name, busy: true });
    try {
      const text = await file.text();
      if (!PaiSvg.looksLikeSvg(text)) throw new Error('not an SVG');
      const code = text.length > 40000 ? `${text.slice(0, 40000)}\n… (cut here; ${text.length.toLocaleString()} characters in all)` : text;
      const parts = [{ type: 'text', text: `SVG drawing "${name}", its code:\n\`\`\`svg\n${code}\n\`\`\`` }];
      let thumb = PaiSvg.toDataUrl(text);
      if (f.vision) {
        const url = await PaiSvg.toRaster(text);
        parts.push({ type: 'text', text: 'How it looks:' }, { type: 'image', url });
        thumb = url;
      }
      Object.assign(item, { busy: false, thumb, kind: 'image', label: name, parts });
    } catch (e) { removePending(item.id); toast(`Couldn't read ${name}: ${e.message}`, 'error'); return; }
    renderPending();
    updateSend();
    return;
  }
  if (type.startsWith('image/')) {
    if (!f.vision) return deny('Images');
    const item = addPending({ label: name, busy: true });
    try {
      const url = await PaiMedia.imageToJpeg(file);
      Object.assign(item, { busy: false, thumb: url, kind: 'image', parts: [{ type: 'text', text: `Image "${name}":` }, { type: 'image', url }] });
    } catch (e) { removePending(item.id); toast(`Couldn't read ${name}: ${e.message}`, 'error'); return; }
  } else if (type.startsWith('video/')) {
    if (!f.video) return deny('Videos');
    const item = addPending({ label: name, busy: true });
    try {
      const { duration, frames } = await PaiMedia.videoFrames(file, f.videoFrames);
      let audio = null;
      if (f.voice && file.size < 300 * 1024 * 1024) {
        try { audio = await PaiMedia.audioToWav(file, 30); } catch { /* no soundtrack */ }
      }
      const parts = [{ type: 'text', text: `Video "${name}" (${PaiMedia.fmtTime(duration)} long). ${frames.length} frames sampled evenly${audio ? `, followed by ${audio.seconds < duration ? `the first ${Math.round(audio.seconds)} s of` : ''} its sound` : ''}:` }];
      for (const fr of frames) parts.push({ type: 'text', text: `[${PaiMedia.fmtTime(fr.t)}]` }, { type: 'image', url: fr.url });
      if (audio) parts.push({ type: 'audio', data: audio.data });
      Object.assign(item, { busy: false, thumb: frames[0] && frames[0].url, kind: 'video', frames: frames.map((x) => x.url), label: `${name} · ${frames.length} frames${audio ? ' + sound' : ''}`, parts });
    } catch (e) { removePending(item.id); toast(`Couldn't read ${name}: ${e.message}`, 'error'); return; }
  } else if (type.startsWith('audio/')) {
    if (!f.voice) return deny('Audio clips');
    const item = addPending({ label: name, busy: true });
    try {
      const a = await PaiMedia.audioToWav(file, 30);
      const cut = a.totalSeconds > a.seconds ? ` (first ${Math.round(a.seconds)} s of ${Math.round(a.totalSeconds)} s)` : '';
      Object.assign(item, { busy: false, kind: 'audio', label: `🔊 ${name}${cut}`, parts: [{ type: 'text', text: `Audio clip "${name}"${cut}:` }, { type: 'audio', data: a.data }] });
    } catch (e) { removePending(item.id); toast(`Couldn't read ${name}: ${e.message}`, 'error'); return; }
  } else if (PaiDocs.kindOf(name, type)) {
    // PDF and Word: their text is read here, then handled like a text file.
    if (!f.files) return deny('Files');
    const kind = PaiDocs.kindOf(name, type);
    const item = addPending({ label: `📄 ${name}`, busy: true });
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let text;
      let what;
      if (kind === 'pdf') {
        const r = await PaiDocs.readPdf(bytes);
        if (!r.pagesWithText) throw new Error('it has no text to read (probably scanned pages; Aeva can\'t read pictures of text in PDFs yet)');
        text = r.text;
        what = `PDF, ${r.pages} page${r.pages === 1 ? '' : 's'}${r.pagesWithText < r.pages ? `, ${r.pages - r.pagesWithText} without text` : ''}`;
      } else {
        text = await PaiDocs.readDocx(bytes, PaiDocs.browserInflateRaw);
        if (!text.trim()) throw new Error('it has no text');
        what = 'Word document';
      }
      removePending(item.id);
      addTextFile(name, text, what);
    } catch (e) {
      removePending(item.id);
      toast(`Couldn't read ${name}: ${e.message}`, 'error');
      return;
    }
  } else {
    if (!f.files) return deny('Files');
    let text = await file.text();
    if (/\u0000/.test(text.slice(0, 2000))) return toast(`${name} doesn't look like a text file.`, 'error');
    addTextFile(name, text);
  }
  renderPending();
  updateSend();
}

// ---------- composer ----------
// The round button is the microphone while the field is empty, the send arrow once
// there's something to send, and a stop button while an answer is being written.
function updateSend() {
  const composer = $('#composer');
  const btn = $('#btn-send');
  const hasContent = Boolean(input.value.trim() || pending.length);
  composer.classList.toggle('has-text', hasContent);
  composer.classList.toggle('generating', Boolean(current));
  // While Aeva answers, something typed is queued (sent when she finishes); nothing typed: Stop.
  if (current && hasContent) {
    btn.classList.remove('stop');
    btn.setAttribute('aria-label', 'Send after this answer');
    btn.title = 'Send after this answer (Enter)';
    btn.disabled = pending.some((p) => p.busy);
    return;
  }
  if (current) {
    btn.classList.add('stop');
    btn.setAttribute('aria-label', 'Stop');
    btn.title = 'Stop';
    btn.disabled = false;
    return;
  }
  btn.classList.remove('stop');
  btn.setAttribute('aria-label', 'Send');
  btn.title = 'Send (Enter)';
  btn.disabled = app.phase !== 'ready' || pending.some((p) => p.busy) || !hasContent;
}

// spoken: a voice question already written down; it is sent as the question's text and
// the message box is left alone.
// Set by "Search once without Tor": the next question's searches skip Tor (main.js webDirect).
let directSearchOnce = false;

// ---------- follow-ups typed while Aeva answers ----------
// Queued in order and sent one by one when she finishes (or at once with "Send now", which stops
// the answer). Each shows under the chat, faded, until it is sent; × takes it back to the box.
let queued = []; // [{ id, text, pending }]
let queueTimer = null;
let queueWaitFrom = 0; // waiting for the answer to be read aloud: at most a minute
function queueMessage() {
  const text = input.value.trim();
  if (!text && !pending.length) return null;
  if (pending.some((p) => p.busy)) return null;
  queued.push({ id: `q${Date.now()}${Math.random().toString(36).slice(2, 5)}`, text, pending });
  input.value = '';
  pending = [];
  renderPending();
  autoSize();
  updateSend();
  renderQueue();
  scrollDown(true);
  return true;
}
function renderQueue() {
  for (const n of messagesEl.querySelectorAll(':scope > .msg.queued')) n.remove();
  for (const q of queued) {
    const wrap = el('div', 'msg user queued');
    const b = el('div', 'bubble', q.text || (q.pending.length ? q.pending.map((p) => p.label || p.kind).join(', ') : ''));
    const bar = el('div', 'queued-bar');
    bar.append(el('span', null, current ? 'Sends when Aeva finishes' : 'Sending…'));
    const now = el('button', 'link', 'Send now');
    now.type = 'button';
    now.title = 'Stop the current answer and send this';
    now.onclick = () => { queued = [q, ...queued.filter((x) => x !== q)]; if (current) pai.stop(current.id); else sendNextQueued(); };
    const x = el('button', 'link', '×');
    x.type = 'button';
    x.title = 'Take it back to edit';
    x.setAttribute('aria-label', 'Take it back to edit');
    x.onclick = () => {
      queued = queued.filter((y) => y !== q);
      if (!input.value.trim()) { input.value = q.text; pending = [...pending, ...q.pending]; renderPending(); autoSize(); updateSend(); input.focus(); }
      renderQueue();
    };
    bar.append(now, x);
    wrap.append(b, bar);
    messagesEl.append(wrap);
  }
}
// The next queued message, once Aeva is free (and done reading the last answer aloud).
function sendNextQueued() {
  clearTimeout(queueTimer);
  if (!queued.length) return;
  if (current || app.phase !== 'ready' || (document.body.classList.contains('speaking') && Date.now() - queueWaitFrom < 60000)) { queueTimer = setTimeout(sendNextQueued, 500); return; }
  const q = queued.shift();
  const keepPending = pending;
  pending = q.pending;
  const r = send(undefined, undefined, false, false, q.text);
  pending = r ? keepPending : [...keepPending, ...q.pending];
  if (!r && q.text && !input.value.trim()) input.value = q.text; // couldn't be sent: back in the box
  renderPending();
  updateSend();
  renderQueue();
}

function send(extraParts, extraDisplay, byVoice = false, byWake = false, spoken = null) {
  // "Stop everything": done at once, also while she is answering; never queued or sent.
  if (PaiSafetyStop.isStop(spoken != null ? spoken : input.value)) {
    if (spoken == null) { input.value = ''; autoSize(); updateSend(); }
    pai.safety('stop', 'words');
    return null;
  }
  if (current && spoken == null && !extraParts && !byVoice && !byWake) return queueMessage();
  if (current || app.phase !== 'ready') return null;
  if (pending.some((p) => p.busy)) return null;
  const text = spoken != null ? spoken : input.value.trim();
  // "Aeva, incognito mode" / "exit incognito mode": done by the app, never sent or saved.
  const inc = !pending.length && PaiIncognito.command(text);
  if (inc) {
    if (spoken == null) { input.value = ''; autoSize(); updateSend(); }
    setIncognito(inc === 'on', byVoice);
    return null;
  }
  if (!text && !pending.length && !extraParts) return null;

  const parts = [];
  const thumbs = [];
  const chips = [];
  const shot = pending.find((p) => p.kind === 'screen');
  const screen = shot ? shot.screen : null;
  for (const p of pending) {
    parts.push(...p.parts);
    if (p.kind === 'video') { thumbs.push(...p.frames.slice(0, 4)); chips.push(`🎬 ${p.label}`); }
    else if (p.thumb) thumbs.push(p.thumb);
    else chips.push(p.label);
  }
  if (extraParts) parts.push(...extraParts);
  if (extraDisplay) chips.push(extraDisplay);
  const tpl = takeTemplate(); // a template, or a skill chosen with "/" (kind: 'skill')
  if (tpl) chips.unshift(`${tpl.icon} ${tpl.name}`);
  parts.push({ type: 'text', text: text || (extraParts ? 'Answer the question in this voice message.' : 'Describe what you see and anything notable.') });

  const userMsg = { role: 'user', parts, display: { text, thumbs: thumbs.slice(0, 8), chips }, screen };
  if (!history.length) { messagesEl.replaceChildren(); showEarlierBar(); }
  history.push(userMsg);
  const userEl = renderMessage(userMsg, true);
  const restore = { text: spoken != null ? '' : input.value, pending };
  if (spoken == null) {
    input.value = '';
    autoSize();
  }
  pending = [];
  renderPending();

  const wrap = el('div', 'msg assistant enter');
  const thinkEl = el('div', 'thinking');
  thinkEl.hidden = true;
  const bubble = el('div', 'bubble');
  bubble.innerHTML = '<span class="typing" aria-label="Writing"><i></i><i></i><i></i></span>';
  wrap.append(thinkEl, bubble);
  messagesEl.append(wrap);
  scrollDown(true);

  const id = `r${Date.now()}`;
  current = { id, text: '', reasoning: '', wrap, bubble, thinkEl, restore, userMsg, userEl, screen, frame: 0, sources: [], byVoice, byWake };
  // Speak this answer if every answer is read aloud, or the question was asked by voice.
  current.speak = Boolean(settings.speakAnswers || (byVoice && settings.speakVoiceReplies !== false));
  if (current.speak) speaker.begin(); else speaker.stop();
  document.body.classList.add('busy');
  updateSend();
  const isSkill = Boolean(tpl && tpl.kind === 'skill');
  const direct = directSearchOnce;
  directSearchOnce = false;
  // A compacted chat (compact.js): only the messages after the newest summary, and the summary.
  const compacted = PaiCompact.forModel(history);
  current.sentFrom = history.length - compacted.history.length;
  renderQueue(); // what is still queued stays under the new question
  pai.send(id, PaiFileTags.forModel(PaiWorkTags.forModel(PaiDoTags.forModel(compacted.history))), Boolean(settings.thinking), byWake, tpl && !isSkill ? tpl.id : null, byVoice, isSkill ? tpl.id : null, direct, cloudOn && !byWake, typeof workContext === 'function' ? workContext(text) : null, compacted.summary ? { text: compacted.summary, count: compacted.count, earlier: compacted.earlier } : null);
  return { msg: userMsg, el: userEl };
}

function paint() {
  if (!current) return;
  current.frame = 0;
  if (current.text) current.bubble.innerHTML = answerHtml(current.text, current.screen, current.sources, true, current.actions, current.viaTor).html;
  // A document being written for the Work tab shows there as it is written (work-ui.js).
  if (current.text && typeof workStream === 'function' && !current.byWake && current.text.includes('<work_doc')) workStream(current.text, current.id);
  if (current.reasoning) { current.thinkEl.hidden = false; current.thinkEl.textContent = current.reasoning; }
  scrollDown(false);
}

// When an answer ends (done, stopped or failed), the next queued message goes.
pai.onChat(() => { if (arrived.length) setTimeout(addArrived, 0); if (queued.length) setTimeout(() => { if (!current) { queueWaitFrom = Date.now(); sendNextQueued(); } else renderQueue(); }, 150); });
pai.onChat((ev) => {
  if (!current || ev.id !== current.id) return;
  const c = current;
  if (ev.type === 'status') {
    // As text: a status can hold a file name, which must not become markup.
    if (!c.text) c.bubble.replaceChildren(el('span', 'muted small', String(ev.message || '')));
    return;
  }
  if (ev.type === 'compact') {
    // The older part was summarized (main.js, lib/compact.js): a marker goes in where it ends.
    c.sentFrom = putMarker(c.sentFrom, ev) + 1;
    return;
  }
  if (ev.type === 'sources') {
    c.sources = ev.sources || [];
    return;
  }
  if (ev.type === 'work_file') { if (typeof gitOpened === 'function') gitOpened(ev.doc); return; }
  if (ev.type === 'step') {
    // A command was carried out mid-answer (lib/steps.js): show its ✓ or ✗ right away.
    c.actions = c.actions || [];
    c.actions[ev.index] = ev.result;
    if (!c.frame) c.frame = requestAnimationFrame(paint);
    return;
  }
  if (ev.type === 'privacy') { c.viaTor = Boolean(ev.viaTor); return; }
  // The app is checking the web before the answer (lib/factcheck.js): a spoken answer says so,
  // so the wait isn't silent.
  if (ev.type === 'checking') { if (c.speak && !c.text) speaker.enqueue('Let me check.'); return; }
  // She wants to look at the screen: Allow or not, while the answer waits (lib/screenaccess.js).
  if (ev.type === 'screen_ask') { screenCard(c, ev.ask); return; }
  if (ev.type === 'screen_asked') { if (c.screenCard) c.screenCard.remove(); c.screenCard = null; return; }
  // Aeva looked at the screen by herself for this question: points can be drawn on it.
  if (ev.type === 'screen') {
    c.screen = ev.screen;
    c.userMsg.screen = ev.screen;
    const chips = c.userEl && c.userEl.querySelector('.thumbs');
    const chip = el('span', 'chip', '👁 Looked at your screen');
    if (chips) chips.append(chip);
    else if (c.userEl) { const t = el('div', 'thumbs'); t.append(chip); c.userEl.insertBefore(t, c.userEl.firstChild); }
    return;
  }
  if (ev.type === 'skill') {
    c.skill = ev.skill;
    if (ev.skill && !c.wrap.querySelector('.skill-note')) c.wrap.insertBefore(skillNote(ev.skill), c.wrap.firstChild);
    return;
  }
  if (ev.type === 'heard') {
    // The model wrote down the voice question itself; it hears better than the
    // separate speech-to-text, so its version replaces that one.
    if (ev.text) addTranscript({ msg: c.userMsg, el: c.userEl }, ev.text, true);
    return;
  }
  if (ev.type === 'condensed') {
    // A long document was read in parts: keep the notes instead of the whole text.
    // Counted in the messages sent, which start after the newest summary of a long chat.
    const m = history[c.sentFrom + Number(ev.index || 0)];
    if (m && m.role === 'user') m.parts = ev.parts;
    return;
  }
  if (ev.type === 'delta') {
    c.text += ev.content || '';
    c.reasoning += ev.reasoning || '';
    if (c.timing && !c.timing.words && ev.content) c.timing.words = performance.now();
    if (c.speak && ev.content) speaker.feed(c.text);
    if (!c.frame) c.frame = requestAnimationFrame(paint);
    return;
  }
  cancelAnimationFrame(c.frame);
  if (c.screenCard) c.screenCard.remove();
  current = null;
  document.body.classList.remove('busy');
  if (c.timing && !c.speak) logVoiceTiming(c.timing); // no voice: logged when the answer is done
  if (ev.ignored && Date.now() - lastBargeAt < 60000) falseBargeIn('what followed was not for her');
  if (ev.ignored) {
    // The wake word fired, but nobody was talking to Aeva: leave no trace. A reply that wasn't
    // one ends the voice chat, so other people's talk can't keep it going.
    if (c.byWake === 'follow') endVoice();
    speaker.stop();
    history.pop();
    c.wrap.remove();
    c.userEl.remove();
    if (!history.length) renderWelcome();
    updateSend();
    listener.refresh();
    return;
  }
  if (ev.type === 'error' || (ev.stopped && !c.text.trim())) {
    if (typeof workApply === 'function') workApply('', c.id); // a document being written stops there
    speaker.stop();
    // Take the question back so it can be edited or retried; it was never answered.
    history.pop();
    c.wrap.remove();
    c.userEl.remove();
    if (c.restore.text || !input.value) input.value = c.restore.text;
    pending = c.restore.pending;
    renderPending();
    autoSize();
    if (ev.type === 'error') toast(ev.message, 'error');
    if (!history.length) renderWelcome();
  } else {
    // A drawing or long code the model left in the chat goes to the Work tab anyway (work-ui.js).
    // Not after a plain question (ev.plain, lib/workintent.js): a drawing nobody asked for is left out.
    const said = ev.plain && typeof PaiWorkTags !== 'undefined' ? PaiWorkTags.withoutDrawing(c.text.trim()) : c.text.trim();
    const text = (typeof workAdopt === 'function' && !c.byWake ? workAdopt(said, (([...history].reverse().find((m) => m.role === 'user') || {}).parts || []).filter((p) => p.type === 'text').map((p) => p.text).join(' ')) : said) || '(no answer)';
    const failed = (ev.memory || []).filter((r) => !r.ok && !r.pending && r.error !== 'not found');
    const why = (e) => ({ locked: 'Not saved: the vault is locked', 'no vault': 'Not saved: set up the vault first' }[e] || `Couldn't save to the vault: ${e}`);
    const msg = {
      role: 'assistant', parts: [{ type: 'text', text }], display: { text }, screen: c.screen, memory: ev.memory || [], sources: ev.sources || c.sources,
      tps: ev.tokensPerSecond, cloud: ev.cloud || null, waitMs: ev.waitMs, promptTokens: ev.promptTokens, promptMs: ev.promptMs, stopped: Boolean(ev.stopped), talkedOver: Boolean(ev.stopped && Date.now() - lastBargeAt < 5000), warn: failed.length ? why(failed[0].error) : (ev.note || ''),
      actions: ev.actions || [], files: ev.files || [], drafts: ev.drafts || [], messages: PaiMessageTags.parse(text, { known: Array.isArray(ev.contacts) ? ev.contacts : null }), skill: ev.skill || c.skill || null, searchFailed: ev.searchFailed || null, direct: Boolean(ev.direct), viaTor: Boolean(ev.viaTor),
    };
    // Not one the user never asked for (lib/asked.js): the list under the answer shows it, that's enough.
    const notDone = msg.actions.filter((x) => !x.ok && !x.pending && !x.unasked && !x.repeat);
    if (notDone.length && !msg.warn) msg.warn = `${notDone[0].label}: ${notDone[0].message}`;
    memoryByLink.set(c.wrap, msg.memory);
    history.push(msg);
    const r = answerHtml(text, c.screen, msg.sources, false, msg.actions, msg.viaTor, msg.memory, msg.files);
    c.bubble.innerHTML = r.html;
    // Documents Aeva wrote for the Work tab (work-ui.js) go there now; code blocks get "→ Work".
    if (typeof workApply === 'function' && !c.byWake) workApply(text, c.id);
    svgDecorate(c.bubble);
    if (typeof workDecorate === 'function') workDecorate(c.bubble);
    addMeta(c.wrap, msg);
    pai.saveChat(history);
    setTimeout(rollChat, 0);
    if (r.points.length && c.screen) {
      pointsByLink.set(c.wrap, { points: r.points, screen: c.screen });
      if (!ev.stopped) showPointsOnScreen(c.screen, r.points);
    }
    if (c.speak && !ev.stopped) speaker.feed(text, true);
    else if (c.speak) speaker.stop();
    // Say it when an action didn't work, since the answer may have said "Opening…".
    if (c.speak && !ev.stopped && notDone.length) speaker.enqueue(`That didn't work: ${notDone[0].message}.`);
    else if (c.speak && !ev.stopped && msg.actions.some((x) => x.pending)) {
      // Asked by voice: she asks out loud, and "yes" or "no" answers it (voiceDecision).
      const p = msg.actions.find((x) => x.pending);
      speaker.enqueue(c.byVoice && PaiVoiceConfirm.BY_VOICE.includes(p.action) ? PaiVoiceConfirm.spoken(p.confirmText) : 'Press Confirm on the screen to go ahead.');
    }
    // "Take a note": once Aeva has said "Go ahead", write down what is said next.
    const dictate = !ev.stopped && msg.actions.some((x) => x.action === 'dictate' && x.ok);
    if (dictate) afterSpeech(startDictation);
    // "Open a new chat": once the answer has been spoken, the same as the new-chat button.
    else if (!ev.stopped && msg.actions.some((x) => x.action === 'new_chat' && x.ok)) afterSpeech(() => $('#btn-new').onclick());
    // Conversation mode: after a spoken answer to a spoken question, listen for the reply.
    // At most MAX_FOLLOW_UPS replies in a row without a button or the wake word: then she stops
    // listening by herself, so talk around her can never keep a chat going on its own.
    else if (c.byVoice && !ev.stopped && settings.conversation !== false && followRun < MAX_FOLLOW_UPS) afterSpeech(() => listenFor('conversation'));
    else if (c.byVoice && !ev.stopped && followRun >= MAX_FOLLOW_UPS) pai.voiceLog(`voice chat ended after ${followRun} replies without a button`);
    if (msg.memory.some((x) => x.ok)) {
      renderVault();
      const saved = msg.memory.filter((x) => x.ok && x.kind === 'save').length;
      const kept = msg.memory.filter((x) => x.ok && x.kind === 'remember' && !x.duplicate).length;
      if (saved || kept) toast([kept ? `Remembered ${kept} thing${kept > 1 ? 's' : ''}` : '', saved ? `saved ${saved} note${saved > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ') + ' in your vault', 'ok', 3000);
    }
  }
  updateSend();
  scrollDown(false);
});

// ---------- voice input ----------
// One listener handles the mic button, push-to-talk, conversation mode, interrupting and
// the wake word (see listen.js).
let wakeMicError = '';
let wakeMicWarned = false;
const wakeReady = () => Boolean(settings.wakeWord && app.phase === 'ready' && app.features && (app.features.voice || sttOn()) && app.wake && app.wake.ready);
const listener = new PaiListen.Listener({
  wantWake: wakeReady,
  isSpeaking: () => document.body.classList.contains('speaking'),
  bargeIn: () => settings.bargeIn !== false,
  // Reduce background noise (mic-clean-worklet.js): read when the microphone opens.
  denoise: () => settings.noiseReduction !== false,
  onDenoiseError: (e) => { pai.voiceLog(`noise reduction could not start: ${e.message}`); },
  outputLevel: () => speaker.outputLevel(),
  onLevel: (rms, threshold, heard) => showMicLevel(rms, threshold, heard),
  wakeAudio: (samples, at) => pai.wakeAudio(samples, at),
  wakeReset: () => pai.wakeReset(),
  onState: (st) => {
    document.body.classList.toggle('listening', st === 'listening');
    document.body.classList.toggle('mic-standby', st === 'standby');
    const btn = $('#btn-mic');
    btn.classList.toggle('recording', st === 'listening');
    btn.setAttribute('aria-label', st === 'listening' ? 'Stop listening' : 'Ask by voice');
    btn.title = st === 'listening' ? 'Listening… it sends when you stop talking. Click to stop (or, once you have spoken, to send now).' : 'Ask by voice';
    if (st !== 'listening') showMicLevel(0, 1, false);
    else if (sttOn()) pai.sttWarm();
    // Listening ended without a question (cancelled, nothing heard): the box as it was.
    const ended = st !== 'listening' && wasListening;
    wasListening = st === 'listening';
    if (ended && liveInfo) {
      const li = liveInfo;
      setTimeout(() => { if (!li.delivered && !li.liveDone) liveWords(li, null, true); }, 400);
    }
  },
  onBargeIn: (lv) => {
    // What the user heard of the answer, for the model (see onQuestion).
    interruption = { heard: speaker.spokenSoFar(), at: Date.now() };
    lastBargeAt = Date.now();
    // Logged with the levels, so a false start (her own voice, a cough) can be told apart later.
    const f = (x) => (x == null ? '-' : Number(x).toFixed(3));
    pai.voiceLog(`talked over: stopped her, mic ${f(lv && lv.rms)} needed ${f(lv && lv.th)} her voice ${f(lv && lv.out)} coupling ${f(lv && lv.coupling)} room ${f(lv && lv.floor)}`);
    interrupt();
  },
  onNoSpeech: (info) => {
    if (info && info.source === 'interrupt') falseBargeIn('no speech followed');
    if (info && info.source === 'dictation' && dictation) endDictation(dictation);
    if (info && info.source === 'enroll' && typeof enrollNoSpeech === 'function') enrollNoSpeech();
  },
  onError: (e) => toast(micHelp(e), 'error', 9000),
  // The wake word couldn't open the microphone. With no microphone at all that is normal
  // (a Mac mini has none built in), so it is only shown in Settings → Voice; other
  // problems (blocked, in use) also show once as a message.
  onBackgroundError: (e) => {
    const was = wakeMicError;
    wakeMicError = e ? micHelp(e) : '';
    if (e && settings.wakeWord && !wakeMicWarned && e.name !== 'NotFoundError' && e.name !== 'OverconstrainedError') { wakeMicWarned = true; toast(wakeMicError, 'error', 9000); }
    if (was !== wakeMicError && !$('#sheet-settings').hidden) refreshSettings();
  },
  onQuestion: (samples, info) => {
    info.delivered = true;
    // Whatever happens next, the box doesn't stay showing the spoken words.
    if (info.liveStarted) setTimeout(() => { if (!info.liveDone) liveWords(info, null, true); }, 30000);
    if (info.source === 'dictation') { dictationPiece(samples); return; }
    if (info.source === 'enroll') { if (typeof enrollPiece === 'function') enrollPiece(samples); return; }
    const secs = Math.max(1, Math.round(info.seconds));
    const label = info.source === 'wake' ? `🎤 “Aeva…” · ${secs} s` : `🎤 ${secs} s`;
    // Picked up without a button press (the wake word, listening after an answer, talking
    // over her): the model is told, and replies <ignore/> to a TV, noise or someone talking
    // to another person (nothing is shown then).
    const followUp = info.source === 'conversation' || info.source === 'interrupt';
    const mode = info.source === 'wake' ? 'wake' : followUp ? 'follow' : false;
    // How loud the speech was. A reply after an answer should be about as loud as the user's own
    // question was; people talking in another room or a TV are much quieter at the microphone.
    const level = PaiVoiceConfirm.speechLevel(samples);
    const hears = Boolean(app.features && app.features.voice);
    const gen = voiceGen;
    const timing = { spokeEnd: info.speechEndAt, closed: performance.now() };
    // Talked over her: the model is told what the user heard of its answer before stopping it.
    const cut = info.source === 'interrupt' && interruption && Date.now() - interruption.at < 60000 ? interruption : null;
    interruption = null;
    const note = cut ? [{ type: 'text', text: cut.heard ? `[The user interrupted your previous answer while you were speaking. They heard it up to: "${cut.heard}" and not the rest.]` : '[The user interrupted your previous answer as you started speaking; they heard none of it.]' }] : [];
    const recording = () => [{ type: 'audio', data: PaiMedia.encodeWav(samples, PaiListen.RATE) }];
    // The words speech-to-text wrote down are the question. The model gets the recording only
    // when there are no words (speech-to-text off or failed), or with the fast speech-to-text
    // (Moonshine) as well as the words, to correct them. Sent the recording alone, Gemma 4 E4B
    // misheard "open a new chat" that Parakeet wrote down right, and said it didn't understand
    // the language.
    let withAudio = false;
    const sendNow = (text) => {
      // Picked up without a button (the wake word, a reply): the recording goes too, so the model
      // can hear whether it is the user talking to her or other people or a TV.
      withAudio = hears && (!text || (app.stt && app.stt.kind) === 'fast' || Boolean(mode));
      const sent = withAudio ? send([...note, ...recording()], label, true, mode, text || undefined) : send(note.length ? note : null, label, true, mode, text);
      if (sent) { timing.sent = performance.now(); current.timing = timing; voiceTiming = timing; }
      return sent;
    };
    // Words that mean "don't answer": no words at all (noise, a cough), or "stop" / "never
    // mind" (and "thanks, that's all" after an answer).
    const dropReason = (text) => {
      if (PaiSpeech.isNoiseTranscript(text)) return 'noise';
      if (PaiSpeech.stopPhrase(text, followUp)) return 'stop';
      return '';
    };
    const dropped = (why) => {
      PaiListen.chime('end');
      if (why === 'stop') { endVoice(); toast(followUp ? 'Voice chat ended.' : 'OK, cancelled.', 'info', 2500); }
      else if (!followUp) toast('I didn\'t catch that. Try again a little closer to the microphone.', 'info', 3500);
    };
    if (!sttOn()) { if (hears) whenIdle(() => { if (gen === voiceGen) sendNow(null); }); return; }
    // Written down before it is sent, so noise and "stop" are never sent. To keep this quick,
    // the phrases before each pause were already written down while the user was still
    // talking (onSegment); only the last one is left now.
    // The last piece (after the last pause) is left out when it is only a breath or room noise
    // (PaiListen.weakPiece), or when all it says is a filler that speech-to-text invents for those.
    const loudest = PaiListen.peakOf(samples);
    const tailWeak = Boolean(info.parts && info.parts.length && info.tail && PaiListen.weakPiece(info.tail, loudest));
    const pieces = info.parts && info.tail ? [...info.parts, ...(tailWeak ? [] : [pai.transcribe(info.tail)])] : [pai.transcribe(samples)];
    const writing = Promise.all(pieces).then((rs) => {
      timing.written = performance.now();
      const bad = rs.find((r) => !r || r.error);
      if (bad) return bad || { error: 'no answer' };
      let texts = rs.map((r) => String(r.text || '').trim()).filter(Boolean);
      if (texts.length > 1 && !tailWeak && PaiSpeech.isFillerPiece(texts[texts.length - 1])) texts = texts.slice(0, -1);
      if (tailWeak) pai.voiceLog('the last piece was only quiet sound: left out');
      return { text: texts.join(' ') };
    });
    showHearing(true);
    writing.then(async (r) => {
      showHearing(false);
      // The words shown while talking give way to what was written down properly.
      liveWords(info, r && !r.error ? String(r.text || '').trim() : null, true);
      if (gen !== voiceGen) return; // stopped meanwhile
      if (!r || r.error) {
        if (hears) { whenIdle(() => { if (gen === voiceGen) sendNow(null); }); return; } // the model can still hear it
        toast(`Couldn't write down what you said: ${r ? r.error : 'no answer'}`, 'error');
        return;
      }
      const text = String(r.text || '').trim();
      // "Yes" / "no" to the Confirm card of the last answer: pressed, not sent as a question.
      const vd = voiceDecision(text);
      if (vd) { answerByVoice(vd); return; }
      const why = dropReason(text);
      if (why === 'noise' && info.source === 'interrupt') { falseBargeIn('only noise followed'); return; }
      if (why) { dropped(why); return; }
      // Picked up while listening for a reply or talking over her, but far quieter than the user's
      // own voice (9 dB or more): someone else, another room, a TV. Not sent; the voice chat ends.
      if (followUp && PaiVoiceConfirm.tooFar(level, directLevel)) {
        pai.voiceLog(`a reply was dropped: ${PaiVoiceConfirm.dbBelow(level, directLevel)} dB quieter than the user's question`);
        PaiListen.chime('end');
        endVoice();
        toast('Voice chat ended: what I heard sounded far away (someone else, or a TV).', 'info', 3500);
        return;
      }
      if (!followUp && level > 0) directLevel = level; // the user's own voice, close to the mic
      // Only answer my voice (lib/speaker.js): picked up without a button, it must sound like the
      // owner. If the check can't run, it doesn't block (the other guards still apply).
      if (mode && settings.voiceOnlyMe !== false && app.speaker && app.speaker.enrolled) {
        // The first 20 s is plenty (the check uses up to 10 s of speech); less to send.
        const v = await pai.speaker('verify', Array.from(samples.subarray(0, 16000 * 20)));
        if (v && v.enrolled && v.match === false) {
          pai.voiceLog(`not the owner's voice: dropped (match ${Math.round(v.score * 100)}%, needs ${Math.round(v.threshold * 100)}%)`);
          PaiListen.chime('end');
          if (followUp) endVoice();
          return;
        }
        if (v && v.error) pai.voiceLog(`voice check didn't run: ${v.error}`);
      }
      followRun = followUp ? followRun + 1 : 0;
      whenIdle(() => {
        if (gen !== voiceGen) return;
        const sent = sendNow(text);
        if (sent && withAudio) addTranscript(sent, text);
      });
    });
  },
  // A pause in the middle of a question: the phrase so far is written down now, while the
  // user goes on talking (see onQuestion).
  onSegment: (seg, info) => {
    if (info.source === 'dictation' || !sttOn()) return;
    // A piece much quieter than the speech so far (a breath, a click) isn't written down.
    info.loudest = Math.max(info.loudest || 0, PaiListen.peakOf(seg));
    if (info.parts && info.parts.length && PaiListen.weakPiece(seg, info.loudest)) return;
    const p = pai.transcribe(seg);
    (info.parts || (info.parts = [])).push(p);
    // Shown as soon as it is written down; the words being spoken now come after it.
    const i = info.parts.length - 1;
    (info.partTexts || (info.partTexts = []))[i] = null;
    info.interim = '';
    p.then((r) => { info.partTexts[i] = r && !r.error ? String(r.text || '').trim() : ''; liveWords(info); });
  },
  // While the user talks: the words so far, written into the message box as they are spoken.
  onProgress: (piece, info) => {
    if (info.source === 'dictation' || info.source === 'enroll' || !sttOn() || settings.liveDictation === false || info.liveBusy) return;
    info.liveBusy = true;
    const parts = (info.parts || []).length;
    pai.transcribeLive(Array.from(piece)).then((r) => {
      info.liveBusy = false;
      if (!r || r.busy || r.error || info.liveDone) return;
      if ((info.parts || []).length !== parts) return; // a pause came meanwhile: that piece is written down properly
      info.interim = String(r.text || '').trim();
      liveWords(info);
    }).catch(() => { info.liveBusy = false; });
  },
  // Someone may be starting to talk over her: her voice goes quieter at once, and back up if
  // it was nothing (interrupting needs 300 ms of it).
  onDuck: (on) => speaker.duck(on),
});

// ---------- dictation ("Aeva, take a note") ----------
// The model answers "Go ahead." with <do action="dictate"/>. Then each spoken piece (up to
// a 1.5 s pause) is written down word for word by the main process into Documents/Aeva
// Notes (lib/notes.js), while the next piece is already being recorded. About 8 s of quiet,
// "stop", Esc or the mic button ends it; the note then opens (TextEdit, Notepad…).
let dictation = null;

async function startDictation() {
  if (dictation || !canListen()) return;
  const s = await pai.notes('start');
  if (!s || !s.id) return;
  const wrap = el('div', 'msg assistant enter dictation');
  const bubble = el('div', 'bubble');
  const head = el('div', 'dict-head', '📝 Taking a note. Pause or say “stop” to finish.');
  const body = el('div', 'dict-body');
  bubble.append(head, body);
  wrap.append(bubble);
  messagesEl.append(wrap);
  scrollDown(true);
  dictation = { id: s.id, file: s.file, head, body, chain: Promise.resolve(), words: 0, ended: false };
  dictateNext(true);
}

async function dictateNext(first = false) {
  const d = dictation;
  if (!d || d.ended || listener.listening) return;
  await listener.listen({ source: 'dictation', endMs: 1500, noSpeechMs: first ? 10000 : 8000, maxMs: 30000, preRollMs: 300, chimeOn: first });
  // The microphone couldn't be opened (the reason was shown): don't wait for words.
  if (!listener.listening && first && !d.ended && !d.words) endDictation(d);
}

function dictationPiece(samples) {
  const d = dictation;
  if (!d) return;
  const data = PaiMedia.encodeWav(samples, PaiListen.RATE);
  const plain = app.features && app.features.voice ? null : Array.from(samples); // Basic mode: speech-to-text
  dictateNext(); // keep listening while this piece is written down
  d.chain = d.chain.then(async () => {
    const r = await pai.notes('add', { id: d.id, data, samples: plain });
    if (!r || !r.ok) { toast(`Couldn't write that down: ${(r && r.error) || 'no answer'}`, 'error', 6000); return; }
    if (r.text) {
      d.body.append(el('p', null, r.text));
      d.words += r.text.split(/\s+/).length;
      scrollDown(false);
    }
    if (r.stop) endDictation(d, false); // what was recorded after "stop" is dropped
  }).catch(() => {});
}

// Ends the dictation. keep: what is being said right now is still written down.
async function endDictation(d, keep = true) {
  if (!d || d.ended) return;
  d.ended = true;
  const cap = listener.capture;
  if (cap && cap.info && cap.info.source === 'dictation') { if (keep) listener.finish(); else listener.cancel(); }
  await d.chain;
  await new Promise((r) => setTimeout(r, 0));
  await d.chain; // the piece handed over by finish()
  const r = await pai.notes('finish', d.id);
  if (dictation === d) dictation = null;
  const name = String(d.file || '').split(/[\\/]/).pop();
  if (r && r.wrote) {
    d.head.textContent = `📝 Saved in Documents › Aeva Notes › ${name} (${d.words} word${d.words === 1 ? '' : 's'})${r.error ? `. It couldn't be opened: ${r.error}` : ''}`;
    if (settings.speakVoiceReplies !== false) speaker.speakText('Note saved.');
  } else {
    d.head.textContent = '📝 Nothing was said, so no note was saved.';
  }
  listener.refresh().catch(() => {});
}

// ---------- Incognito mode ----------
// On: the chat on screen is put aside (not saved, not lost) and a new one starts; nothing in it
// is saved, remembered or learned (main.js). Off: the incognito chat is dropped and the one put
// aside comes back. A restart always starts with it off.
let chatBeforeIncognito = null;
function showIncognito(on) {
  document.body.classList.toggle('incognito', on);
  const bar = document.getElementById('incognito-bar');
  if (bar) bar.hidden = !on;
}
async function setIncognito(on, byVoice = false) {
  const tell = (t) => { if (byVoice && settings.speakVoiceReplies !== false) speaker.enqueue(t); toast(t, 'info', 3500); };
  if (on === Boolean(app.incognito)) { tell(on ? 'Incognito mode is already on.' : 'Incognito mode is already off.'); return; }
  if (current) pai.stop(current.id);
  speaker.stop();
  if (on) {
    await pai.setIncognito(true);
    chatBeforeIncognito = history;
    history = [];
    closeEarlier();
    pending = [];
    renderPending();
    renderWelcome();
    showIncognito(true);
    tell('Incognito mode on. Nothing from now on is saved, remembered or learned.');
  } else {
    history = chatBeforeIncognito || [];
    chatBeforeIncognito = null;
    await pai.setIncognito(false);
    showIncognito(false);
    renderHistory();
    pai.saveChat(history);
    tell('Incognito mode off. The incognito chat is gone.');
  }
  if (byVoice && settings.conversation !== false) afterSpeech(() => listenFor('conversation'));
}
document.getElementById('incognito-exit').onclick = () => setIncognito(false);

// A spoken "yes" or "no" that answers the Confirm card of the latest answer, or null.
function voiceDecision(text) {
  const said = PaiVoiceConfirm.answer(text);
  if (!said) return null;
  // Only the latest answer's card: the last message in the chat is that answer.
  const last = history[history.length - 1];
  const wrap = messagesEl.lastElementChild;
  if (current || !last || last.role !== 'assistant' || !wrap || !wrap.classList.contains('assistant')) return null;
  const card = [...wrap.querySelectorAll('.confirm-card.action-confirm')].find((x) => x.aevaDecide && x.querySelector('button:not([disabled])'));
  return card ? { card, yes: said === 'yes' } : null;
}
async function answerByVoice({ card, yes }) {
  PaiListen.chime('end');
  const res = yes && !PaiVoiceConfirm.BY_VOICE.includes(card.dataset.action)
    ? { ok: false, screenOnly: true, message: 'Press Confirm on the screen for this one.' }
    : await card.aevaDecide(yes, 'voice');
  const say = res.ok ? 'Done.' : res.cancelled ? 'Cancelled.' : String(res.message || 'That didn\'t work.');
  if (settings.speakVoiceReplies !== false) speaker.enqueue(say);
  else toast(say, res.ok ? 'ok' : 'info', 3000);
}

function sttOn() {
  return settings.speechToText !== false && Boolean(app.stt && app.stt.available);
}

// Shows what was said in a voice question, and keeps it for later questions (older
// recordings aren't sent again, so without it the model would lose the question).
function addTranscript(sent, text, byModel = false) {
  const { msg, el: msgEl } = sent;
  if (!history.includes(msg)) return; // the question was taken back
  if (msg.heardByModel && !byModel) return; // the model's own transcript is kept
  if (byModel) msg.heardByModel = true;
  msg.display = { ...msg.display, text };
  const i = msg.parts.findIndex((p) => p.type === 'text' && (p.text === 'Answer the question in this voice message.' || p.text.startsWith('Spoken question (written down by the app')));
  const note = `Spoken question (written down by the app; it may have small mistakes): "${text}"`;
  if (i >= 0) msg.parts[i] = { type: 'text', text: note };
  else msg.parts.push({ type: 'text', text: note });
  if (msgEl && msgEl.isConnected) {
    let b = msgEl.querySelector('.bubble');
    if (!b) { b = el('div', 'bubble'); msgEl.append(b); }
    b.textContent = text;
  }
  if (!current) pai.saveChat(history);
}

// What to do when the microphone can't be opened, for this computer.
function micHelp(e) {
  const name = (e && e.name) || '';
  const win = /Win/i.test(navigator.platform);
  const mac = /Mac/i.test(navigator.platform);
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return `No microphone found.${mac ? ' A Mac mini or Mac Studio has none built in: plug in a headset, AirPods or a USB microphone.' : ' Plug in a headset or a microphone.'}`;
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    if (win) return 'Windows is blocking the microphone. Open Settings > Privacy & security > Microphone and turn on "Let desktop apps access your microphone".';
    if (mac) return 'macOS is blocking the microphone. Open System Settings > Privacy & Security > Microphone and turn it on for Aeva (it may be listed as Electron).';
    return 'The microphone is blocked. Allow microphone access for this app in the system settings.';
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return `The microphone is in use by another app, or ${win ? 'its driver' : 'the system'} didn't start it. Close other apps that use it and try again.`;
  }
  return `The microphone couldn't be used: ${cleanErr(e && e.message)}`;
}

// The user ended the voice conversation: a follow-up that is waiting, or a recording being
// written down, is dropped.
let voiceGen = 0;
function endVoice() { voiceGen++; }
// The speech level of the user's last question asked with the button or the wake word.
let directLevel = 0;
// Replies in a row picked up without a button or the wake word (reset by either).
let followRun = 0;
const MAX_FOLLOW_UPS = 4;
let interruption = null; // { heard, at }: the answer the user just talked over
let lastBargeAt = 0; // when talking over her last stopped an answer
// Talking over her stopped the answer, but no question came of it (a cough, a click, her own
// voice through the speakers): say so, and offer to go on.
function falseBargeIn(why) {
  if (Date.now() - lastBargeAt > 60000) return;
  lastBargeAt = 0;
  pai.voiceLog(`talked over, but ${why}`);
  const t = el('div', 'toast info offer');
  t.innerHTML = `<svg class="t-ico" viewBox="0 0 24 24">${ICONS.info}</svg>`;
  t.append(el('span', null, 'I stopped because I heard a sound while speaking, but no question followed.'));
  const go = el('button', 'btn', 'Continue');
  const no = el('button', 'btn ghost', 'Dismiss');
  const close = () => t.remove();
  go.onclick = (e) => {
    e.stopPropagation();
    close();
    whenIdle(() => send(null, null, false, false, 'Please continue your previous answer from where you were stopped.'));
  };
  no.onclick = (e) => { e.stopPropagation(); close(); };
  const row = el('div', 'offer-actions');
  row.append(go, no);
  t.append(row);
  const host = $('#toasts');
  while (host.children.length >= 3) host.firstChild.remove();
  host.append(t);
  setTimeout(close, 60000);
}

// How quickly a spoken question was answered, from when the user stopped talking: logged
// (numbers only) to aeva.log, so slow steps can be found. Kept on window for the tests.
let voiceTiming = null;
function logVoiceTiming(t) {
  if (!t || t.logged || !t.spokeEnd) return;
  t.logged = true;
  const at = (x) => (x ? `${Math.round(x - t.spokeEnd)} ms` : '-');
  window.lastVoiceTiming = { closed: t.closed - t.spokeEnd, written: t.written ? t.written - t.spokeEnd : null, sent: t.sent - t.spokeEnd, words: t.words ? t.words - t.spokeEnd : null, sound: t.sound ? t.sound - t.spokeEnd : null };
  pai.voiceLog(`after the user stopped talking: recording closed ${at(t.closed)}, written down ${at(t.written)}, sent ${at(t.sent)}, first words ${at(t.words)}, first sound ${at(t.sound)}`);
}
window.addEventListener('aeva-first-sound', () => {
  if (voiceTiming && !voiceTiming.sound) { voiceTiming.sound = performance.now(); logVoiceTiming(voiceTiming); }
});


// While a recording is being written down: the mic button shows it (it used to look idle).
// The words being spoken, in the message box as the user talks (like dictation): the phrases
// already written down, then a first guess at the one being spoken. The box is read-only meanwhile;
// when the question is sent, what was in the box before comes back.
// final: the words as finally written down (shown a moment, then the question is sent); done: end.
let liveInfo = null;
let wasListening = false;
function liveWords(info, final = null, done = false) {
  if (!info || info.source === 'dictation' || info.source === 'enroll' || settings.liveDictation === false) return;
  if (info.liveDone) return;
  if (!info.liveStarted) {
    if (done) return;
    info.liveStarted = true;
    liveInfo = info;
    info.boxBefore = input.value;
    input.readOnly = true;
    $('#composer').classList.add('live-dictation');
  }
  const said = final != null ? final : [...(info.partTexts || []).filter((t) => t), info.interim || ''].filter(Boolean).join(' ');
  const before = info.boxBefore ? `${info.boxBefore.replace(/\s+$/, '')} ` : '';
  input.value = `${before}${said}`;
  input.scrollTop = input.scrollHeight;
  autoSize();
  if (done) {
    info.liveDone = true;
    setTimeout(() => {
      input.readOnly = false;
      $('#composer').classList.remove('live-dictation');
      if (input.value === `${before}${said}`) input.value = info.boxBefore || '';
      autoSize();
      updateSend();
    }, final ? 350 : 0);
  }
}

function showHearing(on) {
  document.body.classList.toggle('transcribing', on);
  const b = $('#btn-mic');
  b.classList.toggle('hearing', on);
  if (on) b.title = 'Writing down what you said…';
  else if (!listener.listening) b.title = 'Ask by voice';
}

// The microphone's level while listening, on the mic button and the orb: it moves when Aeva
// hears you, and turns solid once she has heard speech.
let micLevelFrame = 0;
let micLevelValue = 0;
function showMicLevel(rms, threshold, heard) {
  micLevelValue = Math.max(0, Math.min(1, (rms / Math.max(threshold, 1e-4) - 0.5) / 3));
  document.body.classList.toggle('heard-speech', Boolean(heard));
  if (micLevelFrame) return;
  micLevelFrame = requestAnimationFrame(() => {
    micLevelFrame = 0;
    document.body.style.setProperty('--mic-level', micLevelValue.toFixed(3));
  });
}

// Stops Aeva: the voice, and the answer if it is still being written.
function interrupt() {
  speaker.stop();
  if (current) pai.stop(current.id);
}

// Runs fn once the previous answer has finished (an interrupted answer takes a moment).
function whenIdle(fn, tries = 40) {
  if (!current) { fn(); return; }
  if (tries > 0) setTimeout(() => whenIdle(fn, tries - 1), 100);
}

// Runs fn when Aeva has finished speaking (or straight away if she isn't). Not after the
// user stopped her (the stop-voice button, Esc, the mic button): stopping her voice ended
// "speaking" too, so it used to start listening again.
function afterSpeech(fn) {
  const start = Date.now();
  const gen = voiceGen;
  const check = () => {
    if (gen !== voiceGen) return; // the user stopped the conversation
    if (current || listener.listening) return; // something else started
    if (document.body.classList.contains('speaking') && Date.now() - start < 5 * 60 * 1000) { setTimeout(check, 150); return; }
    fn();
  };
  setTimeout(check, 300); // the last sentence may still be on its way to the voice
}

function canListen() {
  return app.phase === 'ready' && app.features && (app.features.voice || sttOn());
}

function listenFor(source) {
  if (!canListen() || listener.listening) return;
  const follow = source === 'conversation';
  // In a conversation there is no chime between turns: the ring on the mic and the orb show
  // that she listens, as a person would just wait for the reply.
  listener.listen({ source, noSpeechMs: follow ? 7000 : 10000, preRollMs: 300, chimeOn: !follow });
}

// The mic button and the push-to-talk key: start listening, or send what was said.
function talk(source = 'button') {
  if (dictation) { endDictation(dictation); return; }
  if (listener.listening) {
    // Once she has heard speech, the button sends it now; before that, it stops listening
    // (it used to send the silence or noise recorded so far).
    if (listener.heardSpeech) listener.finish();
    else { listener.cancel(); endVoice(); }
    return;
  }
  if (!canListen()) {
    if (app.phase === 'ready') toast('Voice questions need Standard or Full mode, or speech-to-text (Settings → Voice).', 'info', 3500);
    return;
  }
  if (document.body.classList.contains('speaking') || current) interrupt();
  listenFor(source);
}
const toggleMic = () => talk('button');

pai.onWake((m) => {
  if (!canListen() || !settings.wakeWord) return;
  if (document.body.classList.contains('speaking') || current) interrupt();
  listener.wake(m);
});
window.addEventListener('aeva-speaking', () => listener.refresh().catch(() => {}));

// ---------- settings: a list of topics, each with its own page ----------
const navStack = ['root'];

// Settings are locked with the Aeva password while the vault is locked (main.js ADMIN_CALLS):
// the vault's unlock screen is shown first, then Settings open where they were asked for.
let settingsAfterUnlock = null;
const settingsLockedNow = () => settings.settingsLock !== false && Boolean(app.vault && app.vault.exists && !app.vault.unlocked);
// While locked, the general settings stay open to anyone (main.js BASIC_SETTINGS): the list shows
// only those, with Unlock and Quit; asking for any other page shows the password screen.
const OPEN_WHEN_LOCKED = ['root', 'voice', 'appearance'];
async function openSettings(page) {
  settings = await pai.getSettings();
  const locked = settingsLockedNow();
  if (locked && page && !OPEN_WHEN_LOCKED.includes(page)) {
    settingsAfterUnlock = page;
    openVault();
    return;
  }
  $('#sheet-settings').classList.toggle('limited', locked);
  navStack.length = 1;
  if (typeof clearSettingsSearch === 'function') clearSettingsSearch();
  if (page && page !== 'root') navStack.push(page);
  refreshSettings();
  showPage(navStack[navStack.length - 1]);
  openSheet('#sheet-settings');
}

function showPage(name, dir) {
  for (const p of $$('#sheet-settings .page')) {
    const on = p.dataset.page === name;
    p.classList.toggle('current', on);
    p.classList.remove('push', 'pop');
    if (on && dir) { void p.offsetWidth; p.classList.add(dir); }
    if (on) p.scrollTop = 0;
  }
  const page = $(`#sheet-settings .page[data-page="${name}"]`);
  $('#nav-title').textContent = page.dataset.title;
  const prev = navStack.length > 1 ? $(`#sheet-settings .page[data-page="${navStack[navStack.length - 2]}"]`) : null;
  $('#nav-back').style.visibility = prev ? 'visible' : 'hidden'; // keeps its space so the title stays centred
  if (prev) $('#nav-back span').textContent = prev.dataset.title;
  renderPage(name);
}

function goTo(name) {
  navStack.push(name);
  showPage(name, 'push');
}

function goBack() {
  if (navStack.length < 2) return;
  navStack.pop();
  showPage(navStack[navStack.length - 1], 'pop');
}

// passive: a background update; it refreshes the summary values and the device page,
// but never a page with a field the user may be editing.
function refreshSettings(passive = false) {
  const v = app.vault || {};
  const p = app.plan;
  $('#v-device').textContent = p ? `${p.tier.label} · ${p.model.name}` : '';
  $('#v-vault').textContent = !v.exists ? 'Set up' : v.unlocked ? 'Unlocked' : 'Locked';
  const acc = app.accounts || {};
  $('#v-accounts').textContent = acc.gmail && acc.calendar ? 'Gmail · Calendar' : acc.gmail ? 'Gmail' : acc.calendar ? 'Calendar' : 'Not set up';
  const voice = PaiSpeech.VOICES.find(([id]) => id === settings.voiceName);
  $('#v-voice').textContent = settings.voiceName === 'system' ? 'Computer' : voice ? voice[1] : 'Heart';
  const l = app.live || {};
  $('#v-location').textContent = !settings.liveInternet && !settings.manualLocation ? 'Off' : l.location ? l.location.short : '';
  $('#v-answers').textContent = [settings.thinking && (app.features || {}).thinking ? 'Think longer' : 'Standard', settings.webSearch !== false ? 'web' : ''].filter(Boolean).join(' + ');
  $('#v-safety').textContent = (app.safety || {}).stopped ? 'Stopped' : 'On';
  $('#v-shortcuts').textContent = prettyKey(settings.toggleHotkey);
  const r = app.remote || {};
  $('#v-remote').textContent = !settings.remoteAccess ? 'Off' : r.on ? `${(r.devices || []).length} paired` : 'Not running';
  $('#v-appearance').textContent = { auto: 'Automatic', full: 'Full motion', reduced: 'Subtle', off: 'No motion' }[settings.motion || 'auto'];
  const page = navStack[navStack.length - 1];
  if (!passive || page === 'device' || page === 'remote') renderPage(page);
}

function renderPage(name) {
  if (name === 'device') renderDevice();
  if (name === 'voice') { renderVoiceSetting(); if (typeof renderSpeakerBox === 'function') renderSpeakerBox(); }
  if (name === 'templates') renderTemplatesPage();
  if (name === 'skills' && typeof renderSkillsPage === 'function') renderSkillsPage();
  if (name === 'automations' && typeof renderAutomationsPage === 'function') renderAutomationsPage();
  if (name === 'safety' && typeof renderSafetyPage === 'function') renderSafetyPage();
  if (name === 'activity' && typeof renderActivityPage === 'function') renderActivityPage();
  if (name === 'selftest' && typeof renderSelfTestPage === 'function') renderSelfTestPage();
  if (name === 'backup' && typeof renderBackupPage === 'function') renderBackupPage();
  if (name === 'devices' && typeof renderDevicesPage === 'function') renderDevicesPage();
  if (name === 'location') renderLocationSetting();
  if (name === 'remote') renderRemoteSetting();
  if (name === 'accounts') renderAccountsPage();
  if (name === 'network') renderNetworkPage();
  if (name === 'browser' && typeof renderBrowserPage === 'function') renderBrowserPage();
  if (name === 'cloud' && typeof renderCloudPage === 'function') renderCloudPage();
  if (name === 'library' && typeof renderLibraryPage === 'function') renderLibraryPage();
  if (name === 'answers') {
    const f = app.features || {};
    $('#set-thinking').checked = Boolean(settings.thinking);
    $('#set-thinking').disabled = !f.thinking;
    $('#thinking-note').textContent = f.thinking ? 'Better answers to hard questions, but slower.' : 'Available in Full mode, on a more capable computer.';
    $('#set-websearch').checked = settings.webSearch !== false;
    $('#set-factcheck').checked = settings.factCheck !== false;
    $('#set-compact-chats').checked = settings.compactChats !== false;
    $('#set-factcheck').disabled = settings.webSearch === false;
    renderTorSetting();
    $('#set-actions').checked = settings.computerActions !== false;
    $('#set-confirm-small').checked = settings.confirmSmall === true;
    $('#set-awareness').checked = settings.awareness !== false;
    $('#set-screen-access').value = ['allow', 'off'].includes(settings.screenAccess) ? settings.screenAccess : 'ask';
    $('#set-headsup').checked = settings.headsUp !== false;
    $('#set-suggest').checked = settings.suggestHabits !== false;
    $('#set-links-aeva').checked = settings.linksInAeva !== false;
    if (document.activeElement !== $('#set-prefs')) $('#set-prefs').value = settings.preferences || '';
  }
  if (name === 'shortcuts') {
    $('#set-toggle').value = settings.toggleHotkey || '';
    $('#set-screen').value = settings.screenHotkey || '';
    $('#set-talk').value = settings.talkHotkey || '';
    renderHotkeyStatus();
  }
  if (name === 'appearance') {
    setSegmented('#set-motion', settings.motion || 'auto');
    setSegmented('#set-font', settings.font || 'terminal');
    $('#set-opacity').value = settings.opacity;
    const level = motionLevel();
    $('#motion-note').textContent = (settings.motion || 'auto') === 'auto'
      ? `Automatic picks ${{ full: 'full motion', reduced: 'subtle motion', off: 'no motion' }[level]} for this device${reduceMotion.matches ? ' (your computer asks for reduced motion)' : ''}. Weaker devices get fewer animations, so they stay fast.`
      : '';
  }
}

function setSegmented(sel, value) {
  for (const b of $$(`${sel} button`)) {
    const on = b.dataset.value === value;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('role', 'radio');
  }
}

const cell = (label, value, cls = '') => {
  const c = el('div', `cell kv ${cls}`);
  c.append(el('span', 'label', label));
  if (value != null) c.append(el('span', 'value', value));
  return c;
};

function renderDevice() {
  const body = $('#device-body');
  body.replaceChildren();
  const hw = app.hw;
  if (!hw) { body.append(el('p', 'empty', 'Still checking this device…')); return; }
  const b = hw.budget;
  const p = app.plan;

  const hero = el('div', 'hero');
  hero.append(el('div', 'big', hw.identity.name));
  hero.append(el('div', 'muted', `${hw.osName} · ${hw.identity.chip || hw.cpuModel}`));
  if (p) {
    const badge = el('span', `mode-badge ${p.tierId}`, `${p.tier.label} mode`);
    const holder = el('div');
    holder.style.marginTop = '10px';
    holder.append(badge);
    hero.append(holder);
  }
  body.append(hero);
  if (p) {
    const summary = el('p', 'footnote', p.tier.summary);
    summary.style.margin = '-8px 14px 18px';
    summary.style.textAlign = 'center';
    body.append(summary);
  }

  // Heat comes first when it matters.
  const t = app.thermal;
  if (t) {
    body.append(el('p', 'group-title', 'Temperature'));
    const g = el('div', 'group');
    g.append(cell('Status', t.label));
    for (const [k, v] of t.readings || []) g.append(cell(k, v));
    body.append(g);
    body.append(el('p', 'footnote', t.note || ''));
    // What the model did in the last hour (lib/modelwork.js): its work is what makes the heat.
    if (t.work) body.append(el('p', 'footnote', t.work));
  }

  // Keep it cool: less load before the computer gets warm (main.js, lib/engine.js).
  const gc = el('div', 'group');
  const coolRow = el('label', 'cell');
  const coolSw = el('input', 'switch');
  coolSw.type = 'checkbox';
  coolSw.id = 'set-cool';
  coolSw.checked = Boolean(settings.coolMode);
  coolSw.onchange = (e) => saveSetting({ coolMode: e.target.checked });
  coolRow.append(el('span', 'label', 'Keep it cool'), coolSw);
  gc.append(coolRow);
  body.append(gc, el('p', 'footnote', 'Puts less load on the computer, so it should stay cooler and quieter (not measured), and answers come a bit slower: the AI uses fewer processor threads and smaller batches, waits 5 s between answers, and takes 10 s breaks while making the morning summary. The 12B models are used only if you choose one below; otherwise Gemma 4 E4B. Turning it on or off reloads the model.'));

  // Compact conversation memory (lib/engine.js COMPACT): the KV cache at 8 bits.
  const gm = el('div', 'group');
  const memRow = el('label', 'cell');
  const memSw = el('input', 'switch');
  memSw.type = 'checkbox';
  memSw.id = 'set-compact';
  memSw.checked = settings.compactMemory !== false;
  memSw.onchange = (e) => saveSetting({ compactMemory: e.target.checked });
  memRow.append(el('span', 'label', 'Compact conversation memory'), memSw);
  gm.append(memRow);
  const cm = app.plan && app.plan.compact;
  const cmState = cm ? (cm.on ? ' In use now.' : cm.why && cm.why !== 'turned off in Settings' ? ` Not in use: ${cm.why}.` : '') : '';
  body.append(gm, el('p', 'footnote', `The conversation the AI keeps in memory while it answers is stored at 8 bits instead of 16, about half the memory, so long chats and documents need less RAM. The quality difference is usually too small to notice; turn it off if answers seem worse. Turning it on or off reloads the model.${cmState}`));

  // Free the memory when unused (lib/engine.js sleep).
  const gz = el('div', 'group');
  const zRow = el('label', 'cell');
  const zSel = el('select');
  zSel.id = 'set-free-memory';
  for (const [v, t] of [[5, 'After 5 minutes'], [10, 'After 10 minutes'], [30, 'After 30 minutes'], [60, 'After 1 hour'], [0, 'Never']]) { const o = el('option', null, t); o.value = String(v); zSel.append(o); }
  zSel.value = String(settings.freeMemoryMinutes == null ? 10 : settings.freeMemoryMinutes);
  zSel.onchange = () => saveSetting({ freeMemoryMinutes: Number(zSel.value) });
  zRow.append(el('span', 'label', 'Free the memory when unused'), zSel);
  gz.append(zRow);
  const capped = app.plan && app.plan.contextCapped ? ` On this ${app.hw && app.hw.totalRamGB ? `${app.hw.totalRamGB} GB ` : ''}computer the ${app.plan.model.name} also gets a smaller conversation room (8,192 tokens) to use less memory; long chats are summarized instead.` : '';
  body.append(gz, el('p', 'footnote', `The model takes most of the memory Aeva uses (the 12B about 9–10 GB, shown by macOS as “wired memory”). After this long with no questions or background work, it is unloaded so other apps get the memory back; the next question loads it again first (a few seconds to half a minute from the drive). The wake word keeps working.${capped}`));

  // Reuse words from the chat (lib/engine.js LOOKUP): guesses from text already in the chat.
  const gl = el('div', 'group');
  const lkRow = el('label', 'cell');
  const lkSw = el('input', 'switch');
  lkSw.type = 'checkbox';
  lkSw.id = 'set-reuse-words';
  lkSw.checked = settings.reuseWords !== false;
  lkSw.onchange = (e) => saveSetting({ reuseWords: e.target.checked });
  lkRow.append(el('span', 'label', 'Reuse words from the chat'), lkSw);
  gl.append(lkRow);
  const lk = p && p.lookup;
  const lkState = lk ? (lk.on ? ' In use now.' : lk.why && lk.why !== 'turned off in Settings' ? ` Not in use: ${lk.why}.` : '') : '';
  body.append(gl, el('p', 'footnote', 'When an answer repeats text already in the chat (code being edited, a rewrite, a quote, a summary), the AI checks several of those words at once instead of one by one, so it writes faster. '
    + `The answers are the same: every word is still checked by the model. It needs no extra model and about 16 MB of memory; ordinary chat is about as fast as before. Turning it on or off reloads the model.${lkState}`));

  // Faster answers (main.js draftFor): a small helper model drafts, the big one checks.
  const gf = el('div', 'group');
  const fastRow = el('label', 'cell');
  const fastSw = el('input', 'switch');
  fastSw.type = 'checkbox';
  fastSw.id = 'set-fast';
  fastSw.checked = Boolean(settings.fastAnswers);
  fastSw.onchange = (e) => saveSetting({ fastAnswers: e.target.checked });
  fastRow.append(el('span', 'label', 'Faster answers (helper model)'), fastSw);
  gf.append(fastRow);
  const d = p && p.draft;
  const fastStatus = !settings.fastAnswers ? '' : !d ? 'Starts with the next model load.'
    : d.active ? `In use: ${d.name} drafts, ${p.model.name} checks.` : `Not in use: ${d.why}.`;
  body.append(gf, el('p', 'footnote', `${fastStatus ? `${fastStatus} ` : ''}For Gemma 4 12B and 26B: the smallest Gemma 4 on the drive guesses the next words and the big model checks several at once, so answers can come faster with the same quality. `
    + 'It needs memory for both models and reloads the model when switched. How much faster on this computer isn\'t known until tried: run Check everything before and after.'));

  body.append(el('p', 'group-title', 'Hardware'));
  const accel = { metal: 'Apple GPU (Metal)', gpu: b.gpuName || 'Graphics card', cpu: 'Processor only' }[b.accel];
  const g1 = el('div', 'group');
  g1.append(cell('Processor', `${hw.cpuThreads} threads`));
  g1.append(cell('Memory', `${hw.totalRamGB} GB`));
  g1.append(cell('AI runs on', accel));
  if (hw.gpus.length) g1.append(cell('Graphics', hw.gpus.map((x) => `${x.name} · ${(x.totalMiB / 1024).toFixed(1)} GB`).join(', ')));
  g1.append(cell('Room for the model', `about ${b.budgetGB} GB`));
  // What the engine actually did when it loaded the model (from its log).
  const pl = p && p.placement;
  // This engine's log doesn't say it on a Mac: then nothing is shown, not "Processor".
  if (pl && app.phase === 'ready' && (pl.layers || pl.devices.length)) {
    const gpuUsed = pl.devices.filter((d) => !/^CPU/i.test(d.id));
    let where;
    if (pl.layers && pl.layers.onGpu > 0 && gpuUsed.length) where = `${gpuUsed.map((d) => d.name).join(' + ')} · ${pl.layers.onGpu} of ${pl.layers.total} layers`;
    else if (pl.layers && pl.layers.onGpu > 0) where = `Graphics card · ${pl.layers.onGpu} of ${pl.layers.total} layers`;
    else if (pl.layers || !gpuUsed.length) where = 'Processor (no graphics card in use)';
    else where = gpuUsed.map((d) => d.name).join(' + ');
    g1.append(cell('Model is running on', where));
  }
  body.append(g1);
  if (app.phase === 'ready' && hw.platform === 'win32' && !(hw.gpus || []).length) {
    body.append(el('p', 'footnote', 'The AI engine found no graphics card it can use, so it runs on the processor. It uses graphics cards through Vulkan, which comes with current NVIDIA, AMD and Intel drivers: updating the graphics driver from the maker\'s website usually fixes this. Then restart Aeva.'));
  } else if (pl && app.phase === 'ready' && hw.platform === 'win32' && pl.layers && pl.layers.onGpu > 0) {
    body.append(el('p', 'footnote', 'To see the graphics card working in Task Manager, open Performance › GPU and switch one of the graphs from "3D" to "Compute" (or watch "Dedicated GPU memory"). The 3D graph stays near zero during AI work.'));
  }
  if (pl && app.phase === 'ready' && pl.layers && pl.layers.onGpu === 0 && (hw.gpus || []).some((x) => x.kind === 'discrete')) {
    body.append(el('p', 'footnote', 'A graphics card was found, but the model is on the processor, usually because it does not fit in the card\'s memory. A smaller model (below) may fit and be faster.'));
  }

  if (p) {
    body.append(el('p', 'group-title', 'Models on this drive'));
    const g2 = el('div', 'group');
    for (const o of p.options) {
      const isCur = o.id === p.model.id;
      const row = el(isCur ? 'div' : 'button', `cell${isCur ? '' : ' link'}`);
      const lab = el('span', 'label');
      lab.append(el('span', null, o.name));
      lab.append(el('span', 'sub', `${o.tier[0].toUpperCase()}${o.tier.slice(1)} · ${o.sizeGB} GB`));
      if (o.note) lab.append(el('span', 'sub', o.note));
      row.append(lab);
      row.append(el('span', `badge ${isCur ? 'cur' : o.fits ? 'ok' : 'no'}`, isCur ? 'In use' : o.fits ? 'Runs well' : 'Too big'));
      if (!isCur) {
        row.title = o.fits ? `Use ${o.name}` : `${o.name} is larger than this device handles well; it may be slow`;
        row.onclick = () => switchModel(o.id === p.automatic ? null : o.id);
      }
      g2.append(row);
    }
    if (p.overridden) {
      const auto = el('button', 'cell accent');
      auto.append(el('span', 'label', 'Go back to the automatic choice'));
      auto.onclick = () => switchModel(null);
      g2.append(auto);
    }
    body.append(g2);
    body.append(el('p', 'footnote', p.overridden
      ? (p.fitsDevice ? 'You chose this model.' : 'You chose a model that is larger than this device handles well, so it may be slow.')
      : 'Chosen automatically for this device. Bigger models are smarter but slower.'));
  }
}

async function switchModel(id) {
  closeSheets();
  if (current) pai.stop(current.id);
  await pai.useModel(id);
}

function renderVoiceSetting() {
  const v = app.voice || {};
  const sel = $('#set-voice');
  // Every Kokoro voice ships in one file, so list them even while the voice is still loading.
  const missing = v.available === false && v.error;
  const ids = (v.ready || v.asleep) && v.voices && v.voices.length ? v.voices : PaiSpeech.VOICES.map(([id]) => id);
  const options = missing ? [] : PaiSpeech.femaleVoices(ids).map((x) => [x.id, x.label]);
  options.push(['system', 'This computer\'s voice']);
  const want = settings.voiceName || 'af_heart';
  sel.replaceChildren(...options.map(([id, label]) => { const o = el('option', null, label); o.value = id; return o; }));
  sel.value = options.some(([id]) => id === want) ? want : options[0][0];
  $('#set-voice-speed').value = settings.voiceSpeed || 1;
  $('#set-voicereply').checked = settings.speakVoiceReplies !== false;
  $('#set-speak').checked = Boolean(settings.speakAnswers);
  let status;
  if (v.ready) status = 'A natural voice that runs offline on this computer.';
  else if (v.asleep && !v.starting) status = 'A natural voice that runs offline on this computer. Unloaded after 10 minutes unused to free memory; it loads again (a few seconds) when Aeva next speaks.';
  else if (v.starting || (v.available !== false && !v.error)) status = 'The natural voice is loading…';
  else status = `The natural voice isn't available${v.error ? ` (${v.error})` : ''}, so this computer's voice is used.`;
  $('#voice-status').textContent = status;
  $('#set-stt').checked = settings.speechToText !== false;
  const st = app.stt || {};
  const kinds = st.kinds || [];
  // The Mac's own speech recognition (lib/macspeech.js): a choice on a Mac, set up once.
  const apple = st.apple || {};
  $('#stt-apple-option').hidden = !apple.supported;
  $('#stt-model-cell').hidden = kinds.length < 2 && !apple.supported;
  $('#set-stt-model').value = settings.sttModel === 'fast' ? 'fast' : settings.sttModel === 'apple' && apple.supported ? 'apple' : 'accurate';
  const appleOn = settings.sttModel === 'apple' && apple.supported;
  $('#apple-speech').hidden = !appleOn;
  if (appleOn) {
    $('#apple-speech-build').hidden = Boolean(apple.installed) || Boolean(apple.building);
    $('#apple-speech-note').textContent = apple.building
      ? 'Setting it up on this Mac… (a minute or two)'
      : !apple.installed
        ? 'Uses the speech recognition behind your Mac\'s Dictation, on this Mac only (nothing goes to Apple). It needs a one-time setup that builds a small helper, "Aeva Speech", with Apple\'s free Command Line Tools; if they aren\'t installed, macOS offers to install them. Until then, Aeva\'s own speech-to-text is used.'
        : `In use: your Mac's own speech recognition, on this Mac only. The first time, macOS asks to allow Speech Recognition for "Aeva Speech". If it doesn't work for a recording, Aeva's own speech-to-text is used for that one.${apple.error ? ` Last problem: ${apple.error}` : ''}`;
  }
  $('#stt-note').textContent = !st.available
    ? 'Speech-to-text isn\'t on this drive. Run the drive setup again to add it (about 0.8 GB).'
    : `Writes down what you said, offline, in English (${st.model}). A recording with no words in it isn't sent, and saying “stop” or “never mind” cancels. The model gets the written-down question${(app.features || {}).voice ? ' (with the fast model, your recording too, so it can correct the words)' : ''}.${kinds.length === 1 && kinds[0] === 'fast' ? ' For better accuracy (especially with accents), run the drive setup again: it adds the accurate model (661 MB).' : ''}${!appleOn && settings.sttModel !== 'fast' && kinds.includes('accurate') && st.accurateFits === false ? ` Using the fast one: with ${(app.plan && app.plan.model && app.plan.model.name) || 'this model'} loaded, this computer doesn't have enough memory free for the accurate one, which needs about 1 GB more. A smaller model (Settings → This device) or an online AI leaves room for it.` : ''}${!appleOn ? ' It is unloaded after 3 minutes unused and loads again when you start talking.' : ''}`;
  $('#set-conversation').checked = settings.conversation !== false;
  $('#set-shortvoice').checked = settings.shortVoice !== false;
  $('#set-bargein').checked = settings.bargeIn !== false;
  $('#set-denoise').checked = settings.noiseReduction !== false;
  $('#set-wake').checked = Boolean(settings.wakeWord);
  setSegmented('#set-wake-sens', settings.wakeSensitivity || 'normal');
  const h = (app.hotkeys && app.hotkeys.talk) || {};
  $('#talk-note').textContent = `Press ${prettyKey(h.accel || settings.talkHotkey || 'Alt+Space')} in any app, ask your question, and Aeva sends it when you stop talking. `
    + 'After she answers, she listens for your reply for a few seconds. Esc stops listening. Talking over her works best with headphones.';
  const w = app.wake || {};
  const f = app.features || {};
  let ws;
  if (!f.voice && !sttOn() && app.phase === 'ready') ws = 'The wake word needs Standard or Full mode, or speech-to-text.';
  else if (w.error) ws = `The wake word isn't working: ${w.error}`;
  else if (settings.wakeWord && wakeMicError) ws = `Not listening: ${wakeMicError}`;
  else if (settings.wakeWord && w.ready) ws = 'Listening for "Aeva". If the name is heard by mistake, Aeva checks whether you were talking to her and stays quiet if not. The microphone stays on while this is turned on; the sound never leaves this computer.';
  else if (settings.wakeWord) ws = 'Starting…';
  else ws = 'Say "Aeva" (or "Hey Aeva") and your question. The microphone stays on while this is turned on; the sound never leaves this computer.';
  $('#wake-status').textContent = ws;
}

function renderLocationSetting() {
  const l = app.live || {};
  const manual = Boolean(settings.manualLocation);
  $('#set-live').checked = Boolean(settings.liveInternet);
  setSegmented('#set-unit', settings.tempUnit || 'auto');
  let text;
  if (l.location) text = `${l.location.name}${manual ? '' : ' (approximate)'}`;
  else if (!settings.liveInternet) text = 'Not set. Search for your city below.';
  else text = 'Not detected yet. Is the computer online?';
  if (l.weather) text += `\n${l.weather.short}`;
  $('#loc-current').textContent = text;
  $('#loc-current').style.whiteSpace = 'pre-line';
  $('#btn-loc-auto').hidden = !manual;
}

// ---------- Phone & iPad ----------
let remoteBusy = false;
// Tailscale from the drive (lib/tailnet.js): no install; its keys are encrypted with the vault.
async function tailnetDriveSection() {
  const t = await window.pai.remote('tailnetInfo');
  const out = [el('p', 'group-title', 'From anywhere: Tailscale from the drive')];
  const g = el('div', 'group');
  const note = (text) => el('p', 'footnote', text);
  const stepsList = (items) => { const ol = el('ol', 'steps'); items.forEach((x) => ol.append(el('li', null, x))); return ol; };
  const button = (text, cls, fn) => { const b = el('button', `cell ${cls}`); b.append(el('span', 'label', text)); b.onclick = fn; return b; };
  const setOn = async (on) => { await window.pai.remote('tailnetDrive', on); renderRemoteSetting(); };
  if (!t || !t.available) {
    g.append(el('div', 'cell', 'Not included for this computer.'));
    out.push(g);
    return { parts: out, on: false };
  }
  if (!t.on) {
    g.append(button('Use Tailscale from the drive', 'accent', () => setOn(true)));
    out.push(g, note('Your phones reach Aeva from anywhere, on any computer you plug the drive into, with nothing installed there. The drive joins your Tailscale network as its own device; its keys are encrypted with your vault password, so it starts after you unlock the vault. You need a free Tailscale account and the Tailscale app on your phones; no other Tailscale setting is needed.'));
    return { parts: out, on: false };
  }
  const stop = () => button('Turn off', 'danger', () => setOn(false));
  if (t.vault === 'none') {
    g.append(el('div', 'cell', 'Set up the vault first: the drive\'s Tailscale keys are kept encrypted with it.'), button('Set up the vault', 'accent', () => openVault()), stop());
  } else if (t.vault === 'locked' && !t.running) {
    g.append(el('div', 'cell', 'Unlock the vault to start it.'), button('Unlock', 'accent', () => openVault()), stop());
  } else if (t.error && !t.running) {
    g.append(el('div', 'cell', `Couldn't start: ${t.error}`), stop());
  } else if (t.state === 'NeedsLogin') {
    g.append(el('div', 'cell', 'Sign in once, so this drive joins your Tailscale network.'));
    const sign = button('Sign in to Tailscale', 'accent', async () => { const r = await window.pai.remote('tailnetSignIn'); if (r && r.error) toast(r.error, 'error'); });
    sign.disabled = !t.signIn;
    g.append(sign, stop());
    out.push(g, note(t.signIn ? 'Tailscale\'s page opens in your browser. Sign in with the account your phones use and approve the device "aeva".' : 'Waiting for Tailscale… (this needs the internet)'));
    return { parts: out, on: true };
  } else if (t.ready) {
    const r = el('div', 'cell');
    r.append(el('span', 'label', 'Address'), el('span', 'value remote-value', t.url.replace(/^https?:\/\//, '')));
    g.append(r, stop(), button('Forget this drive\'s Tailscale sign-in', 'danger', async () => {
      if (!window.confirm('Forget the sign-in? To use it again, sign in to Tailscale again. Also remove the device "aeva" in the Tailscale admin console.')) return;
      await window.pai.remote('tailnetForget');
      renderRemoteSetting();
    }));
    out.push(g, note('On: your phones reach Aeva over Tailscale (encrypted, your devices only). The QR code above uses this address. It keeps running while Aeva is open, even after the vault locks. If you lose the drive, remove the device "aeva" in the Tailscale admin console; without your vault password the drive can\'t rejoin.'));
    if (!t.secure) {
      // Works as it is; HTTPS only adds the microphone on the phone page.
      const f = el('div', 'footnote');
      f.append('Optional, for talking to Aeva from the phone (browsers allow the microphone only on secure pages):', stepsList([
        'Open login.tailscale.com/admin/dns.', 'Turn on MagicDNS, then HTTPS Certificates.', 'Aeva switches to the secure address by itself within a minute.',
      ]));
      out.push(f);
    }
    return { parts: out, on: true };
  } else if (t.problem === 'magicdns-off' || t.problem === 'https-off') {
    g.append(el('div', 'cell', `Signed in as ${t.name || 'aeva'}. One tailnet setting is missing.`), stop());
    out.push(g);
    const f = el('div', 'footnote');
    f.append('Turn on HTTPS for your tailnet (the secure address and the phone microphone need it):', stepsList([
      'Open login.tailscale.com/admin/dns.', 'Turn on MagicDNS, then HTTPS Certificates.', 'Aeva tries again by itself every 20 seconds.',
    ]));
    out.push(f);
    return { parts: out, on: true };
  } else {
    g.append(el('div', 'cell', t.problemText ? `Tailscale: ${t.problemText}` : 'Starting Tailscale…'), stop());
  }
  out.push(g);
  return { parts: out, on: true };
}

// From anywhere: Tailscale (lib/tailscale.js). Says exactly what is missing, step by step.
async function tailscaleSection(info) {
  const out = [el('p', 'group-title', 'Or: Tailscale installed on this computer')];
  let ts;
  try { ts = await window.pai.remote('tailscale'); } catch { ts = { installed: false }; }
  const g = el('div', 'group');
  const note = (text) => el('p', 'footnote', text);
  const stepsList = (items) => { const ol = el('ol', 'steps'); items.forEach((t) => ol.append(el('li', null, t))); return ol; };
  const button = (text, cls, fn) => { const b = el('button', `cell ${cls}`); b.append(el('span', 'label', text)); b.onclick = fn; return b; };
  if (!ts || !ts.installed) {
    g.append(el('div', 'cell', 'Tailscale isn\'t installed on this computer.'));
    out.push(g);
    const f = el('div', 'footnote');
    f.append('To use Aeva from your phones anywhere (not only on this Wi-Fi):', stepsList([
      'Install Tailscale on this computer (tailscale.com/download, or the Mac App Store) and sign in.',
      'Install the Tailscale app on each phone and sign in with the same account.',
      'Come back here.',
    ]));
    out.push(f);
    return out;
  }
  if (!ts.running) {
    g.append(el('div', 'cell', ts.problem ? `Tailscale: ${ts.problem}` : 'Tailscale is installed but not connected. Open it and sign in.'));
    out.push(g);
    return out;
  }
  if (!ts.https) {
    g.append(el('div', 'cell', `Connected as ${ts.name || 'this computer'}. One setting is missing.`));
    out.push(g);
    const f = el('div', 'footnote');
    f.append('Turn on HTTPS for your tailnet (needed for the secure address and the phone microphone):', stepsList([
      'Open login.tailscale.com/admin/dns.',
      'Turn on MagicDNS, then HTTPS Certificates.',
      'Come back here.',
    ]));
    out.push(f);
    return out;
  }
  if (!ts.serving) {
    g.append(button('Use Aeva from anywhere', 'accent', async () => {
      const r = await window.pai.remote('anywhere', true);
      if (r && r.error) toast(r.error, 'error', 9000); else toast('Your phones can now reach Aeva from anywhere.', 'ok');
      renderRemoteSetting();
    }));
    out.push(g, note(`Gives Aeva the private address https://${ts.name}, which only devices signed in to your Tailscale account can open. Phones still need to pair.`));
    return out;
  }
  const r = el('div', 'cell');
  r.append(el('span', 'label', 'Address'), el('span', 'value remote-value', ts.url.replace(/^https:\/\//, '')));
  g.append(r, button('Stop using from anywhere', 'danger', async () => {
    const x = await window.pai.remote('anywhere', false);
    if (x && x.error) toast(x.error, 'error', 9000);
    renderRemoteSetting();
  }));
  out.push(g, note('On: your phones reach Aeva over Tailscale (encrypted, your devices only), with the microphone. The QR code above uses this address; a phone paired over Wi-Fi needs to pair once more through it. This computer must stay on and awake, with Aeva running.'));
  return out;
}

async function renderRemoteSetting() {
  $('#set-remote').checked = Boolean(settings.remoteAccess);
  $('#set-main-phone').checked = settings.mainChatPhone !== false;
  const body = $('#remote-body');
  if (!settings.remoteAccess) { body.replaceChildren(); return; }
  if (remoteBusy) return;
  remoteBusy = true;
  let info;
  try { info = await window.pai.remote('info'); } finally { remoteBusy = false; }
  if (!info) return;
  const parts = [];
  if (!info.on) {
    parts.push(el('p', 'footnote remote-error', info.error ? `Couldn't start: ${info.error}` : 'Starting…'));
    body.replaceChildren(...parts);
    return;
  }
  if (!info.urls.length && !info.anywhere) {
    parts.push(el('p', 'footnote remote-error', 'This computer isn\'t connected to a network. Connect it to the same Wi-Fi as your phone.'));
  } else {
    parts.push(el('p', 'group-title', 'Pair a phone or iPad'));
    const g = el('div', 'group');
    const c = el('div', 'cell stack remote-pair');
    const qr = el('div', 'remote-qr');
    qr.innerHTML = info.qrSvg || ''; // made in the main process from our own address and code
    c.append(qr, el('div', 'remote-steps', 'Scan with your phone\'s camera and tap the link.'));
    g.append(c);
    // Or by hand: the address and the code, as label and value rows.
    const row = (label, value, cls) => {
      const r = el('div', 'cell');
      r.append(el('span', 'label', label), el('span', `value remote-value ${cls || ''}`, value));
      return r;
    };
    g.append(row('Address', (info.anywhere || info.urls[0]).replace(/^https?:\/\//, '')), row('Code', info.code, 'code'));
    const again = el('button', 'cell accent');
    again.append(el('span', 'label', 'New code'));
    again.onclick = async () => { await window.pai.remote('newCode'); renderRemoteSetting(); };
    g.append(again);
    parts.push(g);
    const mins = Math.max(1, Math.round((info.codeExpires - Date.now()) / 60000));
    const other = info.urls.slice(info.anywhere ? 0 : 1).join(', ');
    if (info.local === 'tailscale-only') parts.push(el('p', 'footnote', 'While Tailscale serves Aeva, the Wi-Fi addresses are off: the phone server only listens on this computer, and Tailscale passes your devices\' requests to it.'));
    parts.push(el('p', 'footnote', `No camera? Open the address in Safari or Chrome on the phone and type the code. Each code pairs one device and expires in ${mins} minute${mins === 1 ? '' : 's'}.${other ? ` Other addresses of this computer: ${other.replace(/http:\/\//g, '')}.` : ''} If the computer asks whether Aeva may accept incoming connections, choose Allow${/Win/i.test(navigator.platform) ? ' (Windows calls it "Electron"; allow it on private networks)' : ''}.`));
  }
  const drive = await tailnetDriveSection();
  parts.push(...drive.parts);
  if (!drive.on) parts.push(...await tailscaleSection(info));
  parts.push(el('p', 'group-title', 'Paired devices'));
  const list = el('div', 'group');
  if (!info.devices.length) list.append(el('div', 'cell muted', 'No devices paired yet'));
  for (const d of info.devices) {
    const row = el('div', 'cell');
    const seen = d.lastSeen ? new Date(d.lastSeen).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
    const label = el('span', 'label', d.name);
    row.append(label, el('span', 'value', seen ? `Last used ${seen}` : ''));
    const rm = el('button', 'pill', 'Remove');
    rm.onclick = async () => { await window.pai.remote('removeDevice', d.id); toast(`${d.name} removed`, 'ok', 2000); renderRemoteSetting(); };
    row.append(rm);
    list.append(row);
  }
  parts.push(list);
  parts.push(el('p', 'footnote', 'Only paired devices can use Aeva. The connection stays on your local network but isn\'t encrypted, so use it on networks you trust, like your home Wi-Fi. Your phone can chat, send photos and hear answers. Voice questions from the phone aren\'t available, because phone browsers only allow the microphone on encrypted connections.'));
  body.replaceChildren(...parts);
}

async function searchPlace() {
  const q = $('#loc-query').value.trim();
  const box = $('#loc-results');
  if (!q) return;
  box.replaceChildren(cell('Searching…', null, 'muted'));
  try {
    const results = await pai.searchPlace(q);
    box.replaceChildren();
    if (!results.length) box.append(cell('No places found with that name. Try the city\'s official or local name, or a bigger town nearby.'));
    for (const r of results) {
      const b = el('button', 'cell link');
      b.append(el('span', 'label', r.name));
      b.onclick = async () => {
        box.replaceChildren(cell(`Using ${r.name}…`));
        await pai.setLocation(r);
        settings = await pai.getSettings();
        box.replaceChildren();
        $('#loc-query').value = '';
        renderLocationSetting();
        toast(`Location set to ${r.name}`, 'ok', 2500);
      };
      box.append(b);
    }
  } catch (e) {
    box.replaceChildren(cell(`Search needs the internet: ${cleanErr(e.message)}`));
  }
}

function renderHotkeyStatus() {
  const h = app.hotkeys || {};
  const bad = Object.values(h).filter((x) => x.accel && !x.ok).map((x) => x.accel);
  $('#hotkey-status').textContent = bad.length
    ? `Couldn't use ${bad.join(', ')}: another app may already use it.`
    : `Shortcuts work from any app. Write them like ${isMac ? 'CommandOrControl+Shift+Space' : 'Ctrl+Shift+Space'}.`;
}

async function saveSetting(patch) {
  settings = await pai.setSettings(patch);
  listener.refresh().catch(() => {});
  applyMotion();
  if (Object.keys(patch).some((k) => /^cloud|^geminiModel$/.test(k))) refreshCloudButton();
  setTimeout(() => { renderHotkeyStatus(); refreshSettings(true); if (!$('#sheet-settings').hidden && navStack[navStack.length - 1] === 'appearance') renderPage('appearance'); }, 50);
}

// ---------- sheets ----------
function openSheet(sel) {
  for (const s of $$('.sheet')) if (`#${s.id}` !== sel) s.hidden = true;
  const sheet = $(sel);
  sheet.classList.remove('out');
  sheet.hidden = false;
}

function closeSheets() {
  const open = $$('.sheet').filter((s) => !s.hidden);
  const viewer = $('#vault-viewer');
  if (viewer) viewer.hidden = true;
  for (const s of open) {
    if (!animated()) { s.hidden = true; continue; }
    s.classList.add('out');
    // Reopened before the animation ended (openSheet removes 'out'): it stays open.
    setTimeout(() => { if (!s.classList.contains('out')) return; s.hidden = true; s.classList.remove('out'); }, 190);
  }
}

// ---------- window behaviour ----------
function openPanelAndFocus() {
  pai.setMode('panel');
  setTimeout(() => input.focus(), 60);
}

// Shrinks back to the orb, with a short animation first when motion is on.
function collapse() {
  if (!animated()) { pai.setMode('orb'); return; }
  document.body.classList.add('closing');
  setTimeout(() => { pai.setMode('orb'); document.body.classList.remove('closing'); }, 160);
}

const orb = $('#orb');
let drag = null;
orb.addEventListener('pointerdown', (e) => {
  orb.setPointerCapture(e.pointerId);
  orb.classList.add('squish');
  drag = { x: e.screenX, y: e.screenY, moved: false };
  pai.dragStart(e.screenX, e.screenY);
});
orb.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.screenX - drag.x, e.screenY - drag.y) < 4) return;
  drag.moved = true;
  document.body.classList.add('q-hmph');
  pai.dragMove(e.screenX, e.screenY);
});
orb.addEventListener('pointerup', () => {
  orb.classList.remove('squish');
  setTimeout(() => document.body.classList.remove('q-hmph'), 700);
  if (!drag) return;
  const moved = drag.moved;
  drag = null;
  pai.dragEnd();
  if (!moved) openPanelAndFocus();
});
orb.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') openPanelAndFocus(); });
// Only the orb itself takes clicks; the clear margin around it lets them through.
orb.addEventListener('pointerenter', () => pai.clickThrough(false));
orb.addEventListener('pointerleave', () => { if (!drag) pai.clickThrough(true); });
orb.addEventListener('lostpointercapture', () => orb.classList.remove('squish'));

// Aeva herself, in the orb: she blinks now and then, and her eyes follow the pointer. Only while
// she is minimised, visible and animations are on; the pointer is asked for 5 times a second.
// The moving weather is drawn again for every frame, with blurs: it took half of a processor core or
// more all the time the home screen was open. It moves while the user is at the window, and
// stands still 15 seconds after the last key or pointer move, or when they go to another app.
let calmTimer = null;
function calmDown() { clearTimeout(calmTimer); document.body.classList.add('calm'); }
function stirUp() {
  if (!document.hasFocus()) return;
  document.body.classList.remove('calm');
  clearTimeout(calmTimer);
  calmTimer = setTimeout(calmDown, 15 * 1000);
}
for (const ev of ['pointermove', 'pointerdown', 'keydown', 'focus']) window.addEventListener(ev, stirUp, { passive: true });
window.addEventListener('blur', calmDown);
if (document.hasFocus()) stirUp(); else calmDown();

const orbAwake = () => document.body.classList.contains('mode-orb') && animated() && !document.hidden;
// She is also in the title bar while the panel is open: blinks and idle moments there too.
const aevaAwake = () => animated() && !document.hidden;
(function blinkLater() {
  setTimeout(() => {
    if (aevaAwake()) {
      const blink = () => { document.body.classList.add('blink'); setTimeout(() => document.body.classList.remove('blink'), 130); };
      blink();
      if (Math.random() < 0.25) setTimeout(blink, 260); // sometimes a double blink
    }
    blinkLater();
  }, 2500 + Math.random() * 4000);
})();
// What she shows is decided by mood.js from what she is doing:
//   body[data-doing]  while she answers: searching, reading, writing, coding, drawing, a mail,
//                     a reminder, an action, files, a memory, looking at the screen, cooling down
//   body[data-idle]   while she waits, a short thing she picks by the time of day and how long
//                     nobody needed her (side-eye, eye-roll, wink, humming, coffee, yawns, a nap…)
//   body[data-waking] while the AI model starts: asleep, then looking around, then coffee
// On hover the tooltip has a little sass (the screen-reader label stays plain).
const IDLE_MS = { side: 1500, roll: 1300, wink: 1000, look: 2400, hum: 3200, stretch: 1500, yawn: 2200, coffee: 4500, fan: 4000, alarm: 4000 };
let lastNeeded = Date.now(); // the last time someone used her
const orbIdle = () => aevaAwake() && document.body.classList.contains('phase-ready')
  && !['busy', 'transcribing', 'listening', 'speaking', 'q-hmph'].some((c) => document.body.classList.contains(c));
let idleTimer = 0;
function doIdle(name, ms = IDLE_MS[name] || 1500) {
  clearTimeout(idleTimer);
  document.body.dataset.idle = name;
  if (name !== 'nap') idleTimer = setTimeout(() => { if (document.body.dataset.idle === name) delete document.body.dataset.idle; }, ms);
}
function needed() { // someone used her: wake up from a nap with a stretch
  lastNeeded = Date.now();
  if (document.body.dataset.idle === 'nap') doIdle('stretch');
}
(function idleLater() {
  setTimeout(() => {
    if (orbIdle() && document.body.dataset.quirks !== 'off' && document.body.dataset.idle !== 'nap') {
      const thermal = ['warm', 'hot', 'critical'].find((t) => document.body.classList.contains(`thermal-${t}`)) || '';
      doIdle(PaiMood.idle({ hour: new Date().getHours(), idleMin: (Date.now() - lastNeeded) / 60000, thermal }));
    }
    idleLater();
  }, 9000 + Math.random() * 12000);
})();
let wasBusy = false;
new MutationObserver(() => {
  const b = document.body.classList;
  const busy = b.contains('busy');
  if (busy || b.contains('listening') || b.contains('mode-panel')) needed();
  if (busy && document.body.dataset.idle) { clearTimeout(idleTimer); delete document.body.dataset.idle; }
  if (wasBusy && !busy) setTimeout(() => { if (orbIdle()) doIdle('wink', 900); }, 300); // answer done: a smug wink
  wasBusy = busy;
}).observe(document.body, { attributes: true, attributeFilter: ['class'] });
// While she answers: what the answer is doing now (the tag being written, a status, the skill).
let taskNow = { id: null, status: '', checking: false };
function setDoing(what) {
  if (what) document.body.dataset.doing = what; else delete document.body.dataset.doing;
}
pai.onChat((ev) => {
  if (!current || ev.id !== current.id) { if (!current) setDoing(null); return; }
  if (taskNow.id !== ev.id) taskNow = { id: ev.id, status: '', checking: false };
  if (ev.type === 'status') taskNow.status = String(ev.message || '');
  else if (ev.type === 'checking') taskNow.checking = true;
  else if (ev.type === 'delta' && ev.content) taskNow.status = '';
  else if (!['skill', 'sources', 'step', 'screen'].includes(ev.type)) return;
  setDoing(PaiMood.activity({ text: current.text, status: taskNow.status, skill: current.skill, checking: taskNow.checking && !current.text.trim() }));
});
new MutationObserver(() => { if (!document.body.classList.contains('busy') && document.body.dataset.doing) setDoing(null); })
  .observe(document.body, { attributes: true, attributeFilter: ['class'] });
// Aeva in the title bar: a copy of the orb's drawing (its own clip id), so every face, prop and
// idle moment shows there too. Inside the panel her eyes follow the pointer without asking main.
const titleAeva = $('#title-aeva');
if (titleAeva) {
  const copy = orb.querySelector('.mascot').cloneNode(true);
  copy.querySelector('clipPath').id = 'd-home-title';
  copy.querySelector('[clip-path]').setAttribute('clip-path', 'url(#d-home-title)');
  titleAeva.append(copy);
  let lookFrame = 0;
  document.addEventListener('pointermove', (e) => {
    if (lookFrame || !document.body.classList.contains('mode-panel') || !animated()) return;
    lookFrame = requestAnimationFrame(() => {
      lookFrame = 0;
      const r = titleAeva.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy);
      const k = d < 2 ? 0 : (Math.min(1, d / 160) * 1.8) / d;
      titleAeva.style.setProperty('--lx', `${(dx * k).toFixed(2)}px`);
      titleAeva.style.setProperty('--ly', `${(dy * k * 0.8).toFixed(2)}px`);
    });
  });
  titleAeva.addEventListener('pointerenter', () => { needed(); titleAeva.title = sassLine(); });
}
input.addEventListener('keydown', () => needed()); // typing to her counts as needing her
const SASS = {
  idle: ['Oh, you need me again?', 'Click me. I dare you.', 'Yes, I\u2019m cute. Click already.', 'I was napping, but fine.', 'Busy being adorable.', 'Go on, ask me anything.', 'Took you long enough.'],
  busy: ['Shh. Genius at work.', 'Thinking. Don\u2019t rush me.', 'Hold on, I\u2019m cooking.'],
  listening: ['I\u2019m all ears. Well, no ears.', 'Go on, I\u2019m listening.'],
  speaking: ['Let me finish, darling.'],
  starting: ['Five more minutes\u2026', 'Waking up. Be patient.'],
  error: ['Don\u2019t look at me like that.', 'Okay, that one\u2019s not my fault.'],
  hot: ['Is it hot in here, or is it just me?'],
};
function sassLine() {
  const b = document.body.classList;
  const mood = b.contains('phase-error') ? 'error' : !b.contains('phase-ready') ? 'starting'
    : b.contains('busy') || b.contains('transcribing') ? 'busy' : b.contains('listening') ? 'listening' : b.contains('speaking') ? 'speaking'
      : b.contains('thermal-hot') || b.contains('thermal-critical') ? 'hot' : 'idle';
  const lines = SASS[mood];
  return lines[Math.floor(Math.random() * lines.length)];
}
orb.addEventListener('pointerenter', () => {
  needed();
  orb.title = `${sassLine()}\n${orb.getAttribute('aria-label') || ''}`.trim();
});
let lookBusy = false;
setInterval(async () => {
  if (lookBusy || !pai.pointer) return;
  if (!orbAwake() || drag) { orb.style.removeProperty('--lx'); orb.style.removeProperty('--ly'); return; }
  lookBusy = true;
  try {
    const p = await pai.pointer();
    if (!p) return;
    const d = Math.hypot(p.dx, p.dy);
    const k = d < 2 ? 0 : (Math.min(1, d / 160) * 1.8) / d; // up to 1.8 units: the eyes stay on her face
    orb.style.setProperty('--lx', `${(p.dx * k).toFixed(2)}px`);
    orb.style.setProperty('--ly', `${(p.dy * k * 0.8).toFixed(2)}px`);
  } catch { /* the window is closing */ } finally { lookBusy = false; }
}, 200);

// Orb <-> panel without a visible jump: hidden while the window changes size (main.js
// whileHidden); shown again once the new mode is drawn at the new size.
const afterPaint = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn));
let revealTimer = 0;
if (pai.onHide) {
  pai.onHide((n) => {
    clearTimeout(revealTimer);
    document.documentElement.classList.add('swapping');
    afterPaint(() => pai.hidden(n));
    revealTimer = setTimeout(() => document.documentElement.classList.remove('swapping'), 1500); // never stay hidden
  });
}
function reveal(width, height) {
  let frames = 0;
  const check = () => {
    // Wait until the window really has its new size (a few frames at most), then show.
    const sized = !width || (Math.abs(window.innerWidth - width) <= 1 && Math.abs(window.innerHeight - height) <= 1);
    if (sized || ++frames > 20) afterPaint(() => { clearTimeout(revealTimer); document.documentElement.classList.remove('swapping'); });
    else requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
}

pai.onMode((m) => {
  const mode = typeof m === 'string' ? m : m.mode;
  const anchor = (m && m.anchor) || {};
  const b = document.body;
  b.classList.toggle('anchor-left', anchor.right === false);
  b.classList.toggle('anchor-top', anchor.bottom === false);
  b.classList.toggle('anchor-bottom', anchor.bottom !== false);
  b.classList.toggle('mode-panel', mode === 'panel');
  b.classList.toggle('mode-orb', mode !== 'panel');
  if (mode === 'panel') setTimeout(() => input.focus(), 40);
  if (document.documentElement.classList.contains('swapping')) reveal(m && m.width, m && m.height);
});
if (pai.onCollapse) pai.onCollapse(() => collapse());

// A timer or reminder is due: sound, voice and a toast, even with the panel closed.
pai.onTimer((t) => {
  const said = t.kind === 'timer' ? `Your ${t.label ? `${t.label} ` : ''}timer is done.` : `${t.reason ? `${t.reason} ` : ''}${t.missed ? 'Missed reminder' : 'Reminder'}: ${t.text || 'it is time'}.`;
  toast(said, 'info', 15000);
  PaiListen.chime('alarm');
  if (typeof doIdle === 'function') { needed(); doIdle('alarm'); }
  setTimeout(() => { if (!current) speaker.speakText(said); else speaker.enqueue(said); }, 900);
});

// A heads-up Aeva gives by herself (lib/headsup.js): a meeting soon, a low battery.
// An offer ("You usually open Spotify now. Want me to?") has a Do it button; "yes" works too.
// Research ready (lib/research.js): Show puts "show me what you found" in the chat.
function offerToast(n) {
  const research = n.kind === 'research';
  const t = el('div', 'toast info offer');
  t.innerHTML = `<svg class="t-ico" viewBox="0 0 24 24">${ICONS.info}</svg>`;
  t.append(el('span', null, n.body));
  const go = el('button', 'btn', research ? 'Show' : 'Do it');
  const no = el('button', 'btn ghost', research ? 'Later' : 'Not now');
  const close = () => t.remove();
  go.onclick = async (e) => {
    e.stopPropagation();
    if (research) {
      if (current) { toast('Wait for this answer to finish, then press Show again.', 'info'); return; }
      close();
      openPanelAndFocus();
      input.value = 'show me what you found';
      send();
      return;
    }
    close();
    const r = await pai.acceptOffer(n.offerId);
    toast(r.message, r.ok ? 'ok' : 'error');
  };
  no.onclick = (e) => { e.stopPropagation(); close(); };
  const row = el('div', 'offer-actions');
  row.append(go, no);
  t.append(row);
  const host = $('#toasts');
  while (host.children.length >= 3) host.firstChild.remove();
  host.append(t);
  setTimeout(close, 3 * 60 * 1000);
}
if (pai.onHeadsUp) pai.onHeadsUp((n) => {
  if (n.kind === 'offer' || n.kind === 'research') offerToast(n);
  else toast(`${n.title}. ${n.body}`, 'info', n.kind === 'welcome' ? 30000 : 20000);
  if (!n.speak) return;
  PaiListen.chime('note');
  // Several at once (back at the computer: the welcome, a heads-up kept while locked, a "when I'm
  // back" reminder): each waits for the one before instead of cutting it off.
  setTimeout(() => { if (current || speaker.pending > 0) speaker.enqueue(n.said); else speaker.speakText(n.said); }, 600);
});

// The screen guide (main.js, lib/guide.js): each step as a card with Next and Stop, said aloud.
let guideCard = null;
function guideCardShow(title, text, { busy = false, final = false } = {}) {
  if (!guideCard || !guideCard.isConnected) {
    guideCard = el('div', 'toast guide-card');
    guideCard.setAttribute('role', 'status');
    $('#toasts').append(guideCard);
  }
  guideCard.replaceChildren();
  const head = el('div', 'guide-head');
  head.append(el('strong', null, title));
  if (busy) head.append(el('span', 'guide-busy', 'Looking…'));
  guideCard.append(head, el('div', 'guide-text', text));
  const row = el('div', 'offer-actions');
  if (!final) {
    const next = el('button', 'btn', 'Next');
    next.onclick = () => pai.guide('next');
    const stop = el('button', 'btn ghost', 'Stop');
    stop.onclick = () => pai.guide('stop');
    row.append(next, stop);
  } else {
    const ok = el('button', 'btn ghost', 'Close');
    ok.onclick = () => { guideCard.remove(); guideCard = null; };
    row.append(ok);
    setTimeout(() => { if (guideCard) { guideCard.remove(); guideCard = null; } }, 20000);
  }
  guideCard.append(row);
}
if (pai.onGuide) pai.onGuide((g) => {
  if (g.type === 'thinking') { if (g.n > 1) guideCardShow(`Step ${g.n}`, 'Looking at the screen…', { busy: true }); return; }
  if (g.type === 'paused') { guideCardShow(`Step ${g.n}`, 'Paused. Say "next" or press Next when you\'re ready.'); return; }
  if (g.type === 'ended') { if (guideCard) { guideCard.remove(); guideCard = null; } return; }
  if (g.type !== 'step') return;
  guideCardShow(g.done ? 'Guide finished' : `Step ${g.n}`, g.say, { final: g.done });
  // Said aloud: the user is looking at the other app, not at Aeva.
  if (settings.speakAnswers !== false || settings.speakVoiceReplies !== false) {
    if (current || speaker.pending > 0) speaker.enqueue(g.say); else speaker.speakText(g.say);
  }
});

// Typing or clicking here means the user is signed in (main.js: the lock state, lib/lockstate.js).
let activeSent = 0;
for (const ev of ['keydown', 'pointerdown']) {
  window.addEventListener(ev, () => { if (Date.now() - activeSent > 5000 && pai.userActive) { activeSent = Date.now(); pai.userActive(); } }, { capture: true, passive: true });
}

pai.onShortcut((s) => {
  if (s.name === 'talk') talk('hotkey');
  if (s.name === 'screen') addScreenshot(s.shot);
  if (s.name === 'error') toast(s.message, 'error');
});

// ---------- controls ----------
function autoSize() {
  // Not on screen (the panel is closed): nothing can be measured, so leave the box at its natural
  // one-line height; it is sized again when it shows (the observer below).
  if (!input.getClientRects().length) { input.style.height = ''; input.style.overflowY = 'hidden'; return; }
  input.style.height = 'auto';
  const h = input.scrollHeight;
  input.style.height = `${Math.min(140, h)}px`;
  input.style.overflowY = h > 140 ? 'auto' : 'hidden';
}
// Size the box again when it appears or its width changes (panel opened, window resized), so text
// put in while it was hidden or at another width isn't cut off.
let lastBoxWidth = -1;
new ResizeObserver(() => {
  const w = input.parentElement.clientWidth;
  if (w !== lastBoxWidth) { lastBoxWidth = w; autoSize(); }
}).observe(input.parentElement);
input.addEventListener('input', () => { autoSize(); updateSend(); });
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
input.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData && e.clipboardData.files || [])];
  if (files.length) { e.preventDefault(); files.forEach(addFile); }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (dictation) { endDictation(dictation); return; }
  if (listener.listening) { listener.cancel(); endVoice(); }
  else if (document.body.classList.contains('speaking')) { speaker.stop(); endVoice(); }
  else if (!$('#vault-viewer').hidden) closeViewer();
  else if (!$('#sheet-settings').hidden && navStack.length > 1) goBack();
  else if ($$('.sheet').some((s) => !s.hidden)) closeSheets();
  else collapse();
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const files = [...(e.dataTransfer && e.dataTransfer.files || [])];
  if (vaultDrop(files)) return;
  files.forEach(addFile);
});

// ---------- vault lock and unlock ----------
async function onVaultUnlocked() {
  if (settingsAfterUnlock) {
    const page = settingsAfterUnlock;
    settingsAfterUnlock = null;
    setTimeout(() => { closeSheets(); setTimeout(() => openSettings(page), 260); }, 600);
  }
  if (!history.length && !current) {
    history = (await pai.loadChat()) || [];
    renderHistory();
  } else {
    // A new chat was started while locked: keep the saved one in Chats before replacing it.
    const saved = (await pai.loadChat()) || [];
    if (settings.saveChats && saved.some((m) => m.role === 'assistant')) await pai.vault('archive', saved);
    pai.saveChat(history);
  }
  if (!history.length) renderWelcome();
}

// Older plain files were moved into the vault (main.js moveLeftoversIntoVault): show them.
pai.onVaultMoved(async () => {
  if (!history.length && !current) { history = (await pai.loadChat()) || []; renderHistory(); }
  if (typeof loadWork === 'function') loadWork();
});

function onVaultLocked(reason) {
  // Settings close when the vault locks (they need the password again).
  if (!$('#sheet-settings').hidden && settingsLockedNow()) closeSheets();
  // The chat is saved in the vault; take it off the screen so nobody else can read it.
  if (current) pai.stop(current.id);
  history = [];
  arrived = [];
  closeEarlier();
  pending = [];
  renderPending();
  closeViewer();
  renderWelcome();
  if (reason) toast(`The vault locked because ${reason}. Unlock it to see your chat again.`, 'info', 6000);
}

// Using the app counts as activity, so the vault doesn't lock while you're working.
let lastPing = 0;
const ping = () => { const now = Date.now(); if (now - lastPing > 15000) { lastPing = now; pai.activity(); } };
document.addEventListener('keydown', ping, true);
document.addEventListener('pointerdown', ping, true);
// Typing a question while the model is unloaded: it loads meanwhile.
input.addEventListener('input', () => { if (app.engineAsleep) pai.wakeAhead(); });

$('#btn-send').onclick = () => (current && !input.value.trim() && !pending.length ? pai.stop(current.id) : send());
$('#btn-collapse').onclick = () => collapse();
// "Send to back" (main.js applyLevel): the header button, Settings → Appearance and the tray agree.
function showSendToBack(on) {
  const b = $('#btn-back');
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Aeva stays behind your other windows. Click to keep her on top' : 'Send to back: stay behind my other windows until I call you';
  $('#set-back').checked = on;
}
async function sendToBack(on) { settings = await pai.sendToBack(on); showSendToBack(settings.sendToBack === true); }
$('#btn-back').onclick = () => sendToBack($('#btn-back').getAttribute('aria-pressed') !== 'true');
$('#set-back').onchange = (e) => sendToBack(e.target.checked);
pai.onSendToBack((on) => { settings = { ...settings, sendToBack: on }; showSendToBack(on); });
pai.getSettings().then((s) => showSendToBack(s.sendToBack === true)).catch(() => {});
$('#btn-new').onclick = async () => {
  const v = app.vault || {};
  const hasAnswer = history.some((m) => m.role === 'assistant');
  if (hasAnswer && settings.saveChats && v.exists && !v.unlocked
    && !window.confirm('The vault is locked, so this chat can\'t be kept. Start a new chat anyway?')) return;
  if (current) pai.stop(current.id);
  speaker.stop();
  if (hasAnswer && v.unlocked && !app.incognito) {
    await pai.vault('archive', history);
    if (settings.saveChats) toast('Chat saved in your vault', 'ok', 2200);
  }
  history = [];
  closeEarlier(); // opened again, it starts with the chat just saved
  pending = [];
  renderPending();
  pai.saveChat(history);
  renderWelcome();
  input.focus();
};
$('#mode-line').onclick = () => openSettings('device');
$('#btn-settings').onclick = () => openSettings();
$('#btn-vault').onclick = () => openVault();
$('#row-vault').onclick = () => openVault();
$('#viewer-close').onclick = () => closeViewer();
$('#nav-back').onclick = () => goBack();
$$('[data-close]').forEach((b) => { b.onclick = closeSheets; });
$$('[data-goto]').forEach((b) => { b.onclick = () => goTo(b.dataset.goto); });
$('#btn-screen').onclick = async () => {
  try { addScreenshot(await pai.captureScreen()); } catch (e) { toast(cleanErr(e.message), 'error'); }
};
$('#btn-attach').onclick = () => $('#file-input').click();
$('#file-input').onchange = (e) => { [...e.target.files].forEach(addFile); e.target.value = ''; };
$('#btn-mic').onclick = toggleMic;
$('#btn-hush').onclick = () => { speaker.stop(); endVoice(); };
$('#btn-cloud').onclick = () => {
  if (settings.cloudDefault === true) { toast(`Every question goes to ${cloudLabel}. Change it in Settings → Online AI.`, 'info', 3500); return; }
  cloudOn = !cloudOn;
  refreshCloudButton();
  toast(cloudOn ? `Questions now go to ${cloudLabel} (online).` : 'Questions go to the model on this computer again.', 'info', 2500);
};
$('#btn-speak').onclick = async () => {
  const on = !settings.speakAnswers;
  await saveSetting({ speakAnswers: on });
  updateSpeakButton();
  if (on) {
    toast('Answers will be read aloud', 'ok', 2200);
    // Read the last answer now, so the voice can be heard straight away.
    const last = [...history].reverse().find((m) => m.role === 'assistant');
    if (last && last.display && last.display.text && !current) speaker.speakText(last.display.text);
  } else {
    speaker.stop();
    toast('Voice off', 'info', 1800);
  }
};
$('#btn-retry').onclick = () => pai.useModel(app.plan && app.plan.overridden ? app.plan.model.id : null);
$('#btn-logs').onclick = () => pai.openLogs();
$('#btn-open-logs').onclick = () => pai.openLogs();
$('#btn-quit').onclick = () => pai.quit();
$('#btn-quit-limited').onclick = () => pai.quit();
$('#btn-unlock-settings').onclick = () => { settingsAfterUnlock = 'root'; openVault(); };
$('#set-toggle').onchange = (e) => saveSetting({ toggleHotkey: e.target.value.trim() });
$('#set-screen').onchange = (e) => saveSetting({ screenHotkey: e.target.value.trim() });
$('#set-talk').onchange = (e) => saveSetting({ talkHotkey: e.target.value.trim() });
$('#set-conversation').onchange = (e) => saveSetting({ conversation: e.target.checked });
$('#set-shortvoice').onchange = (e) => saveSetting({ shortVoice: e.target.checked });
$('#set-stt').onchange = (e) => saveSetting({ speechToText: e.target.checked });
$('#set-stt-model').onchange = (e) => saveSetting({ sttModel: e.target.value });
$('#apple-speech-build').onclick = async () => {
  $('#apple-speech-build').disabled = true;
  $('#apple-speech-note').textContent = 'Setting it up on this Mac… (a minute or two)';
  try {
    const r = await pai.appleSpeech('build');
    toast(r.message, r.ok ? 'ok' : 'warn', 12000);
  } finally {
    $('#apple-speech-build').disabled = false;
    refreshSettings(true);
  }
};
$('#set-bargein').onchange = (e) => saveSetting({ bargeIn: e.target.checked });
// The microphone is opened again so the change takes effect at once.
$('#set-denoise').onchange = (e) => { listener.closeMic(); saveSetting({ noiseReduction: e.target.checked }); };
$('#set-wake').onchange = async (e) => {
  await saveSetting({ wakeWord: e.target.checked });
  setTimeout(() => listener.refresh().catch(() => {}), 600);
};
for (const b of $$('#set-wake-sens button')) b.onclick = () => { setSegmented('#set-wake-sens', b.dataset.value); saveSetting({ wakeSensitivity: b.dataset.value }); };
$('#set-opacity').oninput = (e) => saveSetting({ opacity: Number(e.target.value) });
$('#set-speak').onchange = async (e) => { await saveSetting({ speakAnswers: e.target.checked }); updateSpeakButton(); };
$('#set-voicereply').onchange = (e) => saveSetting({ speakVoiceReplies: e.target.checked });
$('#set-voice').onchange = (e) => saveSetting({ voiceName: e.target.value });
$('#set-voice-speed').onchange = (e) => saveSetting({ voiceSpeed: Number(e.target.value) });
$('#btn-voice-test').onclick = async () => {
  const name = app.hw && app.hw.identity ? app.hw.identity.name : 'computer';
  await saveSetting({ voiceName: $('#set-voice').value, voiceSpeed: Number($('#set-voice-speed').value) });
  speaker.speakText(`Hi! This is how I sound. I'm running privately on this ${name}.`);
};
$('#set-thinking').onchange = (e) => saveSetting({ thinking: e.target.checked });
$('#set-remote').onchange = async (e) => { await saveSetting({ remoteAccess: e.target.checked }); setTimeout(renderRemoteSetting, 400); };
$('#set-websearch').onchange = (e) => { saveSetting({ webSearch: e.target.checked }); $('#set-factcheck').disabled = !e.target.checked; };
$('#set-factcheck').onchange = (e) => saveSetting({ factCheck: e.target.checked });
$('#set-main-phone').onchange = (e) => saveSetting({ mainChatPhone: e.target.checked });
$('#set-compact-chats').onchange = (e) => saveSetting({ compactChats: e.target.checked });
$('#set-hideip').onchange = async (e) => { await saveSetting({ hideIp: e.target.checked }); renderTorSetting(); };
$('#set-actions').onchange = (e) => saveSetting({ computerActions: e.target.checked });
$('#set-confirm-small').onchange = (e) => saveSetting({ confirmSmall: e.target.checked });
$('#set-awareness').onchange = (e) => saveSetting({ awareness: e.target.checked });
$('#set-screen-access').onchange = (e) => saveSetting({ screenAccess: e.target.value });
$('#set-headsup').onchange = (e) => saveSetting({ headsUp: e.target.checked });
$('#set-suggest').onchange = (e) => saveSetting({ suggestHabits: e.target.checked });
$('#set-links-aeva').onchange = (e) => saveSetting({ linksInAeva: e.target.checked });
$('#set-prefs').onchange = (e) => saveSetting({ preferences: e.target.value });
$('#btn-prefs-reset').onclick = async () => {
  await saveSetting({ preferences: null });
  $('#set-prefs').value = settings.preferences || '';
  toast('Preferences reset', 'ok', 2000);
};
$('#set-live').onchange = (e) => saveSetting({ liveInternet: e.target.checked });
for (const b of $$('#set-unit button')) b.onclick = () => { setSegmented('#set-unit', b.dataset.value); saveSetting({ tempUnit: b.dataset.value }); };
for (const b of $$('#set-font button')) b.onclick = () => { setSegmented('#set-font', b.dataset.value); saveSetting({ font: b.dataset.value }); };
for (const b of $$('#set-motion button')) b.onclick = () => { setSegmented('#set-motion', b.dataset.value); saveSetting({ motion: b.dataset.value }); };
$('#btn-loc-search').onclick = searchPlace;
$('#loc-query').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchPlace(); } });
$('#btn-loc-auto').onclick = async () => {
  await pai.setLocation(null);
  settings = await pai.getSettings();
  renderLocationSetting();
};

// ---------- start ----------
(async () => {
  settings = await pai.getSettings();
  history = (await pai.loadChat()) || [];
  refreshCloudButton();
  pai.onState(applyState);
  applyState(await pai.getState());
  renderHistory();
})();
