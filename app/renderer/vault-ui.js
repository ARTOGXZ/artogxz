'use strict';
/* global pai, $, el, svg, ICONS, renderMarkdown, toast, addFile, openSheet, closeSheets, settings, saveSetting, app,
   openPanelAndFocus, setSegmented, animated */
// The private vault: create, unlock, recover, and browse files, memories, notes and chats.

let vaultTab = 'files';    // files | memory | chats | settings
let vaultFolder = '';      // the folder shown inside Files
let vaultMode = 'normal';  // normal | recover
let recoveryCode = null;   // shown once, right after the vault is created
let vaultBusy = false;
let renderSeq = 0;         // only the latest render may fill the panel

const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const vcall = async (name, ...args) => {
  const r = await pai.vault(name, ...args);
  if (r && r.error) throw new Error(r.error);
  return r;
};
const button = (label, cls, onclick, title) => {
  const b = el('button', cls || 'btn ghost', label);
  if (title) { b.title = title; b.setAttribute('aria-label', title); }
  b.onclick = onclick;
  return b;
};
const field = (type, placeholder, autocomplete) => {
  const i = el('input', 'field');
  i.type = type;
  i.placeholder = placeholder;
  if (autocomplete) i.autocomplete = autocomplete;
  return i;
};
const vaultBody = () => $('#vault-body');
const MINI = {
  share: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13"/>',
  save: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19.5h14"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>',
  x: '<path d="M7 7l10 10M17 7L7 17"/>',
};
const miniBtn = (icon, title, onclick, cls = '') => {
  const b = el('button', `mini ${cls}`);
  b.innerHTML = `<svg viewBox="0 0 24 24">${MINI[icon]}</svg>`;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.onclick = (e) => { e.stopPropagation(); onclick(); };
  return b;
};

function openVault() {
  openSheet('#sheet-vault');
  renderVault();
}

let lastVaultView = '';

// passive: a background update. Only re-draws when the vault's screen would change,
// so a password being typed is never wiped.
function renderVault(opts = {}) {
  const v = app.vault || {};
  const view = `${v.exists}|${v.unlocked}|${vaultMode}|${Boolean(recoveryCode)}`;
  if (opts.passive && view === lastVaultView) return;
  lastVaultView = view;
  renderSeq++;
  if ($('#sheet-vault').hidden) { lastVaultView = ''; return; }
  if (recoveryCode) return renderRecoveryCode();
  if (!v.exists) return renderSetup();
  if (!v.unlocked) return vaultMode === 'recover' ? renderRecover() : renderLocked();
  return renderVaultMain();
}

// The same rules the vault enforces (pwrules.js).
function strength(pw) {
  const why = PaiPwRules.problem(pw);
  if (why) return [1, why];
  return PaiPwRules.strength(pw) >= 3 ? [3, 'Strong'] : [2, 'OK. A short sentence is stronger'];
}

function passwordPair(onSubmit, label) {
  const box = el('div', 'form');
  const p1 = field('password', 'Password', 'new-password');
  const meter = el('div', 'strength');
  meter.innerHTML = '<i></i><i></i><i></i>';
  const hint = el('div', 'small muted', ' ');
  const p2 = field('password', 'Type it again', 'new-password');
  const err = el('div', 'error-text');
  p1.oninput = () => {
    const [s, t] = strength(p1.value);
    meter.className = `strength${p1.value ? ` s${s}` : ''}`;
    hint.textContent = p1.value ? t : ' ';
  };
  const go = button(label, 'btn wide', async () => {
    err.textContent = '';
    const why = PaiPwRules.problem(p1.value);
    if (why) { err.textContent = why; return; }
    if (p1.value !== p2.value) { err.textContent = 'The two passwords are different.'; return; }
    go.disabled = true;
    try { await onSubmit(p1.value, err); } finally { go.disabled = false; }
  });
  p2.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
  box.append(p1, meter, hint, p2, go, err);
  return { box, first: p1 };
}

function lockIcon(open = false) {
  const i = el('div', 'lock-icon');
  i.innerHTML = open
    ? '<svg viewBox="0 0 24 24"><rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.8-1.2"/></svg>'
    : `<svg viewBox="0 0 24 24">${ICONS.lock}</svg>`;
  return i;
}

function renderSetup() {
  const body = vaultBody();
  const screen = el('div', 'lockscreen');
  screen.append(lockIcon());
  screen.append(el('h3', null, 'Your private vault'));
  screen.append(el('p', null, 'Keep private files, what the AI remembers about you, its notes and your chats encrypted on this drive. Anyone else who plugs it in sees only scrambled files.'));
  const { box, first } = passwordPair(async (pw, err) => {
    try {
      const r = await vcall('create', pw);
      recoveryCode = r.recovery;
      renderVault();
    } catch (e) { err.textContent = e.message; }
  }, 'Create vault');
  screen.append(box);
  screen.append(el('p', 'small', 'You will also get a recovery code. Without the password or the code, nobody can open the vault, including you.'));
  body.replaceChildren(screen);
  first.focus();
}

function renderRecoveryCode() {
  const body = vaultBody();
  const screen = el('div', 'lockscreen');
  screen.append(lockIcon(true));
  screen.append(el('h3', null, 'Save your recovery code'));
  screen.append(el('p', null, 'If you forget your password, this code is the only way back in. Write it down and keep it somewhere safe, not on this drive. It is shown only once.'));
  screen.append(el('div', 'recovery-code', recoveryCode));
  const copy = button('Copy code', 'btn ghost', async () => {
    try { await navigator.clipboard.writeText(recoveryCode); copy.textContent = 'Copied'; } catch { copy.textContent = 'Copy failed'; }
  });
  const ok = el('label', 'check-row');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.className = 'switch';
  ok.append(cb, el('span', null, 'I have written it down'));
  const done = button('Continue', 'btn wide', () => { recoveryCode = null; renderVault(); });
  done.disabled = true;
  cb.onchange = () => { done.disabled = !cb.checked; };
  const form = el('div', 'form');
  form.append(copy, ok, done);
  screen.append(form);
  body.replaceChildren(screen);
}

function renderLocked() {
  const body = vaultBody();
  const screen = el('div', 'lockscreen');
  const icon = lockIcon();
  screen.append(icon);
  // Asked for by Settings (app.js openSettings): they are locked with the same password.
  const forSettings = typeof settingsAfterUnlock !== 'undefined' && settingsAfterUnlock;
  screen.append(el('h3', null, forSettings ? 'Settings are locked' : 'Vault locked'));
  screen.append(el('p', null, forSettings ? 'Enter your Aeva password to change Aeva\'s settings. Anyone can still chat with Aeva.' : app.vault && app.vault.lockedBecause ? `It locked because ${app.vault.lockedBecause}.` : 'Enter your password to open it.'));
  const pw = field('password', 'Password', 'current-password');
  const err = el('div', 'error-text');
  const go = button('Unlock', 'btn wide', async () => {
    if (!pw.value || vaultBusy) return;
    vaultBusy = true;
    go.disabled = true;
    go.textContent = 'Unlocking…';
    err.textContent = '';
    try {
      await vcall('unlock', pw.value);
    } catch (e) {
      err.textContent = e.message;
      icon.classList.remove('shake');
      void icon.offsetWidth;
      icon.classList.add('shake');
      pw.select();
    } finally {
      vaultBusy = false;
      go.disabled = false;
      go.textContent = 'Unlock';
    }
  });
  pw.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
  const form = el('div', 'form');
  form.append(pw, go, err);
  screen.append(form);
  screen.append(button('Forgot your password?', 'linkish', () => { vaultMode = 'recover'; renderVault(); }));
  // Quit is in Settings, which are locked now: offer it here too. Quitting needs no password
  // (it only closes Aeva; everything stays locked on the drive).
  const quit = button('Quit Aeva', 'linkish quit-link', () => pai.quit());
  quit.id = 'lock-quit';
  screen.append(quit);
  body.replaceChildren(screen);
  pw.focus();
}

function renderRecover() {
  const body = vaultBody();
  const screen = el('div', 'lockscreen');
  screen.append(lockIcon());
  screen.append(el('h3', null, 'Reset your password'));
  screen.append(el('p', null, 'Enter the recovery code you saved when you created the vault, then choose a new password.'));
  const code = field('text', 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX');
  code.classList.add('mono');
  const form = el('div', 'form');
  form.append(code);
  screen.append(form);
  const { box } = passwordPair(async (pw, err) => {
    try {
      await vcall('recover', code.value, pw);
      vaultMode = 'normal';
      toast('Password changed. Your vault is unlocked.', 'ok');
    } catch (e) { err.textContent = e.message; }
  }, 'Reset and unlock');
  screen.append(box);
  screen.append(button('Back', 'linkish', () => { vaultMode = 'normal'; renderVault(); }));
  body.replaceChildren(screen);
  code.focus();
}

// ---------- the open vault ----------

async function renderVaultMain() {
  const body = vaultBody();
  const seq = renderSeq;
  let o;
  try { o = await vcall('overview'); } catch (e) { if (seq === renderSeq) body.replaceChildren(el('p', 'error-text', e.message)); return; }
  if (seq !== renderSeq) return; // a newer render took over

  const frag = document.createDocumentFragment();
  const status = el('div', 'status-line');
  const statusText = el('span', null, lockStatusText());
  statusText.id = 'vault-lock-status';
  status.append(el('span', 'dot'), statusText);
  status.append(button('Lock now', 'linkish', () => vcall('lock')));
  frag.append(status);

  const top = el('div', 'vault-top');
  const seg = el('div', 'segmented');
  seg.id = 'vault-tabs';
  for (const [id, label] of [['files', 'Files'], ['memory', 'Memory'], ['chats', 'Chats'], ['settings', 'Settings']]) {
    const b = el('button', null, label);
    b.dataset.value = id;
    b.onclick = () => { vaultTab = id; renderVault(); };
    seg.append(b);
  }
  top.append(seg);
  frag.append(top);

  if (vaultTab === 'files') frag.append(filesTab(o));
  if (vaultTab === 'memory') frag.append(memoryTab(o));
  if (vaultTab === 'chats') frag.append(chatsTab(o));
  if (vaultTab === 'settings') frag.append(settingsTab());
  body.replaceChildren(frag);
  setSegmented('#vault-tabs', vaultTab);
}

function filesTab(o) {
  const box = document.createDocumentFragment();
  const crumbs = el('div', 'crumbs');
  const parts = vaultFolder ? vaultFolder.split('/') : [];
  crumbs.append(button('Files', 'linkish', () => { vaultFolder = ''; renderVault(); }));
  parts.forEach((p, i) => {
    crumbs.append(el('span', 'sep', '›'));
    crumbs.append(button(p, 'linkish', () => { vaultFolder = parts.slice(0, i + 1).join('/'); renderVault(); }));
  });
  box.append(crumbs);

  const bar = el('div', 'toolbar');
  bar.append(button('Add files', 'btn', async () => {
    try {
      const r = await vcall('addFiles', vaultFolder);
      if (r.added && r.added.length) addedToast(r.added.length);
      renderVault();
    } catch (e) { toast(e.message, 'error'); }
  }));
  bar.append(button('New folder', 'btn ghost', () => showInlineInput('Folder name', async (value) => {
    try { await vcall('newFolder', vaultFolder ? `${vaultFolder}/${value}` : value); renderVault(); } catch (e) { toast(e.message, 'error'); }
  })));
  box.append(bar);
  box.append(el('div', 'inline-input-slot'));

  const prefix = `Files/${vaultFolder ? `${vaultFolder}/` : ''}`;
  const subfolders = new Set();
  const files = [];
  for (const f of o.files) {
    if (!f.rel.startsWith(prefix)) continue;
    const rest = f.rel.slice(prefix.length).split('/');
    if (rest.length > 1) subfolders.add(rest[0]);
    else if (rest[0] !== '.folder') files.push(f);
  }
  if (!subfolders.size && !files.length) {
    const empty = el('div', 'empty');
    empty.append(el('div', 'big-ico', '🗂'), el('div', null, vaultFolder ? 'This folder is empty.' : 'Add passports, contracts, statements or anything private. Drag files here or click Add files.'));
    box.append(empty);
  } else {
    const group = el('div', 'group');
    for (const name of [...subfolders].sort((a, b) => a.localeCompare(b))) {
      const row = el('button', 'cell link file-cell');
      row.append(el('span', 'ficon', '📁'), el('span', 'name', name));
      row.onclick = () => { vaultFolder = vaultFolder ? `${vaultFolder}/${name}` : name; renderVault(); };
      group.append(row);
    }
    for (const f of files.sort((a, b) => a.rel.localeCompare(b.rel))) group.append(fileRow(f));
    box.append(group);
    box.append(el('p', 'footnote', 'Files are stored encrypted. The original stays where it was, so delete it yourself if it should only be here.'));
  }
  return box;
}

const iconFor = (type, name) => (/^image\//.test(type) ? '🖼' : /pdf/.test(type) ? '📕' : /^video\//.test(type) ? '🎬' : /^audio\//.test(type) ? '🎵'
  : /^text\/|json|markdown/.test(type) || /\.(md|txt)$/i.test(name) ? '📄' : '📦');

function fileRow(f) {
  const name = f.rel.split('/').pop();
  const row = el('div', 'cell file-cell');
  row.tabIndex = 0;
  row.setAttribute('role', 'button');
  row.style.cursor = 'pointer';
  row.onclick = () => openVaultItem(f.rel);
  row.onkeydown = (e) => { if (e.key === 'Enter') openVaultItem(f.rel); };
  row.append(el('span', 'ficon', iconFor(f.type, name)), el('span', 'name', name));
  const tools = el('span', 'tools');
  if (/^image\/|^text\/|json|markdown|^video\/|^audio\//.test(f.type)) tools.append(miniBtn('share', 'Ask the AI about this file', () => askAiAbout(f.rel)));
  tools.append(miniBtn('save', 'Save a decrypted copy', () => exportItem(f.rel)));
  tools.append(miniBtn('trash', 'Delete', async () => {
    if (!window.confirm(`Delete "${name}" from the vault? This can't be undone.`)) return;
    await vcall('remove', f.rel);
    toast(`Deleted ${name}`, 'ok', 2500);
    renderVault();
  }, 'danger'));
  row.append(tools, el('span', 'size', fmtSize(f.size)));
  return row;
}

function memoryTab(o) {
  const box = document.createDocumentFragment();
  box.append(el('p', 'group-title', 'What the AI remembers about you'));
  const facts = o.about.filter((s) => s.facts.length);
  if (!facts.length) {
    box.append(el('div', 'empty', 'Nothing yet. Try: "Remember that I prefer minimal designs".'));
  } else {
    for (const s of facts) {
      box.append(el('p', 'section-label', s.name));
      const group = el('div', 'group');
      for (const f of s.facts) {
        const row = el('div', 'cell fact-cell');
        row.append(el('span', 'label', f));
        row.append(miniBtn('x', 'Forget this', async () => { await vcall('forget', f); toast('Forgotten', 'ok', 1800); renderVault(); }));
        group.append(row);
      }
      box.append(group);
    }
  }
  box.append(el('p', 'group-title', 'Notes saved by the AI'));
  if (!o.folders.length) {
    box.append(el('div', 'empty', 'No notes yet. Try: "Save this as a note".'));
  } else {
    const group = el('div', 'group');
    for (const f of o.folders) {
      for (const n of f.notes) {
        const row = el('button', 'cell link');
        const lab = el('span', 'label');
        lab.append(el('span', null, n.title), el('span', 'sub', f.name));
        row.append(lab);
        row.onclick = () => openVaultItem(n.rel);
        group.append(row);
      }
    }
    box.append(group);
  }
  return box;
}

let showAllChats = false;

// Saved chats, newest first. Each can be opened or deleted; "Delete all" clears them.
function chatsTab(o) {
  const box = document.createDocumentFragment();
  if (!o.chats.length) {
    box.append(el('div', 'empty', settings.saveChats ? 'Each chat is kept here when you start a new one.' : 'Saving chats is turned off in the vault settings.'));
    return box;
  }
  const group = el('div', 'group');
  const shown = showAllChats ? o.chats : o.chats.slice(0, 50);
  for (const c of shown) {
    const m = c.title.match(/^(\d{4}-\d{2}-\d{2}) (\d{2})-(\d{2}) (.*)$/);
    const title = m ? m[4] : c.title;
    const row = el('div', 'cell file-cell chat-cell');
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.style.cursor = 'pointer';
    row.onclick = () => openVaultItem(c.rel);
    row.onkeydown = (e) => { if (e.key === 'Enter') openVaultItem(c.rel); };
    const lab = el('span', 'label name');
    lab.append(el('span', null, title));
    if (m) lab.append(el('span', 'sub', `${new Date(`${m[1]}T${m[2]}:${m[3]}`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · ${m[2]}:${m[3]}`));
    const tools = el('span', 'tools');
    tools.append(miniBtn('trash', 'Delete this chat', async () => {
      if (!window.confirm(`Delete the chat "${title}"? This can't be undone.`)) return;
      const r = await vcall('remove', c.rel);
      if (r) toast('Chat deleted', 'ok', 2000);
      renderVault();
    }, 'danger'));
    row.append(lab, tools);
    group.append(row);
  }
  box.append(group);
  if (o.chats.length > shown.length) {
    const more = el('button', 'cell accent');
    more.append(el('span', 'label', `Show ${o.chats.length - shown.length} older chats`));
    more.onclick = () => { showAllChats = true; renderVault(); };
    const g = el('div', 'group');
    g.append(more);
    box.append(g);
  }
  const g2 = el('div', 'group');
  const all = el('button', 'cell danger');
  all.append(el('span', 'label', `Delete all ${o.chats.length} saved chat${o.chats.length > 1 ? 's' : ''}`));
  all.onclick = async () => {
    if (!window.confirm(`Delete all ${o.chats.length} saved chats from the vault? This can't be undone. Your files, memories and notes stay.`)) return;
    let n = 0;
    for (const c of o.chats) { try { const r = await vcall('remove', c.rel); if (r && r.ok) n++; } catch { /* locked meanwhile */ } }
    toast(`Deleted ${n} chat${n === 1 ? '' : 's'}`, 'ok', 2500);
    renderVault();
  };
  g2.append(all);
  box.append(g2);
  box.append(el('p', 'footnote', 'The chat on screen isn\'t affected. Deleted chats are removed from the drive and can\'t be recovered.'));
  return box;
}

function lockStatusText() {
  return settings.vaultAutoLockOn === false
    ? 'Unlocked · stays unlocked until you lock it or Aeva quits'
    : `Unlocked · locks after ${settings.vaultAutoLock || 15} min without use`;
}

function settingsTab() {
  const box = document.createDocumentFragment();
  const g1 = el('div', 'group');
  g1.append(switchCell('Let the AI remember things and save notes', settings.memoryEnabled, (v) => saveSetting({ memoryEnabled: v })));
  g1.append(switchCell('Keep each chat when I start a new one', settings.saveChats, (v) => saveSetting({ saveChats: v })));
  g1.append(switchCell('Learn from how I use Aeva', settings.learnHabits !== false, (v) => saveSetting({ learnHabits: v })));
  // Settings need this password while the vault is locked (main.js ADMIN_CALLS).
  g1.append(switchCell('Lock Settings with my password', settings.settingsLock !== false, (v) => saveSetting({ settingsLock: v })));
  box.append(g1);

  // What Aeva has noticed (lib/habits.js): the apps, sites, timers and music commands the user
  // asks for, and when. Kept in the vault; never in Incognito mode.
  box.append(el('p', 'group-title', 'What Aeva has noticed'));
  const habitsBox = el('div', 'group');
  const habitsList = el('div', 'cell stack');
  habitsList.append(el('span', 'muted small', 'Loading…'));
  habitsBox.append(habitsList);
  box.append(habitsBox);
  pai.habitsList().then((list) => {
    habitsList.replaceChildren();
    if (!list) { habitsList.append(el('span', 'muted small', 'Unlock the vault to see it.')); return; }
    if (!list.length) { habitsList.append(el('span', 'muted small', 'Nothing yet. After you ask for the same thing three times in a month (an app, a site, a timer, music), it shows here.')); return; }
    for (const t of list) habitsList.append(el('div', 'small', `• You ${t}`));
    const forget = el('button', 'btn ghost', 'Forget what Aeva noticed');
    forget.onclick = async () => {
      await pai.habitsForget();
      habitsList.replaceChildren(el('span', 'muted small', 'Forgotten.'));
    };
    habitsList.append(forget);
  }).catch(() => { habitsList.replaceChildren(el('span', 'muted small', 'Couldn\'t read it.')); });
  // What the user has taught Aeva by correcting her (lib/corrections.js), each with Remove.
  box.append(el('p', 'group-title', 'What you have taught Aeva'));
  const taughtBox = el('div', 'group');
  const taughtList = el('div', 'cell stack');
  taughtList.append(el('span', 'muted small', 'Loading…'));
  taughtBox.append(taughtList);
  box.append(taughtBox);
  const showTaught = () => pai.learnedList().then((list) => {
    taughtList.replaceChildren();
    if (!list) { taughtList.append(el('span', 'muted small', 'Unlock the vault to see it.')); return; }
    if (!list.length) { taughtList.append(el('span', 'muted small', 'Nothing yet. When you correct Aeva in a way that should last ("no, when I say music I mean Spotify", "call me Arto", "keep answers short from now on"), it shows here.')); return; }
    for (const x of [...list].reverse()) {
      const row = el('div', 'taught-row');
      const rm = el('button', 'btn ghost small', 'Remove');
      rm.onclick = async () => { rm.disabled = true; await pai.learnedRemove(x.id); showTaught(); };
      row.append(el('span', 'small', x.rule), rm);
      taughtList.append(row);
    }
  }).catch(() => { taughtList.replaceChildren(el('span', 'muted small', 'Couldn\'t read it.')); });
  showTaught();
  box.append(el('p', 'footnote', 'After you correct Aeva, the model decides whether it is something to remember (how you want things done) or a one-off fix of that answer; only the first is kept, as one short sentence, encrypted in this vault, and followed in later chats. "Learn from how I use Aeva" above turns this off too; nothing is learned in Incognito.'));
  box.append(el('p', 'footnote', 'Aeva keeps what you ask her to do on this computer (which app, which site, how long a timer, music and volume, devices) and when, encrypted in this vault, to understand "the usual" and pick sensible defaults. Never file names, searches, calendar events, pages or what you type. Say "Aeva, incognito mode" for a chat where nothing is saved, remembered or learned.'));

  // Lock automatically: on by default. Off, the vault stays open until "Lock now" or quitting.
  const autoOn = settings.vaultAutoLockOn !== false;
  const g0 = el('div', 'group');
  const after = el('div');
  const offNote = el('p', 'footnote warn-text', 'The vault stays unlocked until you press Lock now or quit Aeva. Anyone who uses this computer while Aeva is open can see your memories, notes and private files.');
  g0.append(switchCell('Lock automatically', autoOn, (v) => {
    saveSetting({ vaultAutoLockOn: v }).then(() => { const s = document.querySelector('#vault-lock-status'); if (s) s.textContent = lockStatusText(); });
    after.hidden = !v;
    offNote.hidden = v;
  }));
  box.append(g0, offNote);
  offNote.hidden = autoOn;
  after.hidden = !autoOn;
  box.append(after);
  after.append(el('p', 'group-title', 'Lock automatically after'));
  const seg = el('div', 'segmented');
  seg.id = 'vault-autolock';
  for (const m of [5, 15, 30, 60]) {
    const b = el('button', null, `${m} min`);
    b.dataset.value = String(m);
    b.onclick = () => { setSegmented('#vault-autolock', String(m)); saveSetting({ vaultAutoLock: m }).then(() => { const s = document.querySelector('#vault-lock-status'); if (s) s.textContent = lockStatusText(); }); };
    seg.append(b);
  }
  after.append(seg);
  after.append(el('p', 'footnote', 'It also locks when the computer locks or sleeps, and when Aeva quits.'));

  box.append(el('p', 'group-title', 'Change password'));
  const g2 = el('div', 'group');
  const inner = el('div', 'cell stack');
  const old = field('password', 'Current password', 'current-password');
  inner.append(old);
  const { box: pair } = passwordPair(async (pw, err) => {
    try {
      await vcall('changePassword', old.value, pw);
      err.textContent = '';
      old.value = '';
      toast('Password changed. Your recovery code still works.', 'ok');
      renderVault();
    } catch (e) { err.textContent = e.message; }
  }, 'Change password');
  pair.style.maxWidth = 'none';
  inner.append(pair);
  g2.append(inner);
  box.append(g2);
  box.append(el('p', 'footnote', `To back up the vault, copy the "AI Vault" folder from the drive; the copy stays encrypted.\n${app.vault.path}`));
  setTimeout(() => setSegmented('#vault-autolock', String(settings.vaultAutoLock || 15)), 0);
  return box;
}

function switchCell(label, value, onchange) {
  const row = el('label', 'cell');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.className = 'switch';
  cb.checked = Boolean(value);
  cb.onchange = () => onchange(cb.checked);
  row.append(el('span', 'label', label), cb);
  return row;
}

function showInlineInput(placeholder, onOk) {
  const slot = vaultBody().querySelector('.inline-input-slot');
  slot.replaceChildren();
  const group = el('div', 'group');
  const row = el('div', 'cell');
  const input = field('text', placeholder);
  input.classList.add('bare');
  const ok = button('Create', 'pill', () => { if (input.value.trim()) { onOk(input.value.trim()); slot.replaceChildren(); } });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') ok.click();
    if (e.key === 'Escape') { e.stopPropagation(); slot.replaceChildren(); }
  });
  row.append(input, ok);
  group.append(row);
  slot.append(group);
  input.focus();
}

function addedToast(n) {
  toast(`Added ${n} file${n > 1 ? 's' : ''} to the vault, encrypted. The original${n > 1 ? 's are' : ' is'} still where ${n > 1 ? 'they were' : 'it was'}.`, 'ok');
}

async function exportItem(rel) {
  try {
    const r = await vcall('export', rel);
    if (r.ok) toast(`Saved a decrypted copy to ${r.path}. That copy is not protected.`, 'warn', 7000);
  } catch (e) { toast(e.message, 'error'); }
}

async function askAiAbout(rel) {
  try {
    const r = await vcall('attach', rel);
    const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
    await addFile(new File([bytes], r.name, { type: r.type }));
    closeSheets();
    openPanelAndFocus();
  } catch (e) { toast(e.message, 'error'); }
}

// ---------- viewer ----------

async function openVaultItem(rel) {
  if (!app.vault || !app.vault.unlocked) { openVault(); return; }
  let r;
  try { r = await vcall('read', rel); } catch (e) { toast(e.message, 'error'); return; }
  if ($('#sheet-vault').hidden) openSheet('#sheet-vault');
  const viewer = $('#vault-viewer');
  const bodyEl = $('#viewer-body');
  $('#viewer-name').textContent = r.name.replace(/\.md$/, '');
  $('#viewer-actions').replaceChildren(miniBtn('save', 'Save a decrypted copy', () => exportItem(rel)));
  bodyEl.replaceChildren();
  if (r.kind === 'text') {
    if (/\.md$/i.test(rel)) {
      const d = el('div', 'bubble');
      d.innerHTML = renderMarkdown(r.text);
      bodyEl.append(d);
    } else {
      bodyEl.append(el('pre', 'plain', r.text));
    }
  } else if (r.kind === 'image') {
    const img = el('img', 'viewer-img');
    img.src = r.dataUrl;
    img.alt = r.name;
    bodyEl.append(img);
  } else {
    const empty = el('div', 'empty');
    empty.append(el('div', 'big-ico', '📦'), el('div', null, `${r.name} · ${fmtSize(r.size)}`));
    bodyEl.append(empty);
    bodyEl.append(el('p', 'footnote', 'This kind of file opens in another app. Aeva makes a temporary decrypted copy on this computer and deletes it when the vault locks or the app quits.'));
    const open = button('Open with another app', 'btn wide', async () => {
      try { await vcall('openExternal', rel); } catch (e) { toast(e.message, 'error'); }
    });
    bodyEl.append(open);
  }
  viewer.hidden = false;
}

function closeViewer() { $('#vault-viewer').hidden = true; }

// Files dropped on the open vault go into the vault, not into the chat.
function vaultDrop(files) {
  if ($('#sheet-vault').hidden || !app.vault || !app.vault.unlocked) return false;
  const paths = files.map((f) => pai.pathForFile(f)).filter(Boolean);
  if (!paths.length) return true;
  vaultTab = 'files';
  vcall('addPaths', vaultFolder, paths).then((r) => { addedToast(r.added.length); renderVault(); }).catch((e) => toast(e.message, 'error'));
  return true;
}

// Highlights the vault while files are dragged over it.
document.addEventListener('dragenter', () => { if (!$('#sheet-vault').hidden && app.vault && app.vault.unlocked) $('#sheet-vault').classList.add('drop-target'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('#sheet-vault').classList.remove('drop-target'); });
document.addEventListener('drop', () => $('#sheet-vault').classList.remove('drop-target'), true);
