'use strict';
/* global pai, $, el, toast */
// Settings → Check everything (main.js, lib/selftest.js): runs every check on this computer,
// shows ✓ / ! / ✗ with the reason, and gives a report to copy (no private details in it).

let selfTest = { running: false, results: [], text: '', progress: null };

// What only the window can see: microphones and their permission (nothing is recorded).
async function microphoneInfo() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications').length;
    let permission = '';
    try { permission = (await navigator.permissions.query({ name: 'microphone' })).state; } catch { /* not supported */ }
    return { inputs, permission };
  } catch (e) {
    return { error: e.message };
  }
}

function selfTestRow(r) {
  const row = el('div', 'cell st-row');
  const icon = r.skip ? '–' : !r.ok ? '✗' : r.warn ? '!' : '✓';
  row.append(el('span', `st-mark ${r.skip ? 'skip' : !r.ok ? 'bad' : r.warn ? 'warn' : 'good'}`, icon));
  const lab = el('span', 'label');
  lab.append(el('span', null, r.name));
  if (r.detail) lab.append(el('span', 'sub', r.detail));
  row.append(lab);
  return row;
}

function renderSelfTestPage() {
  const body = $('#selftest-body');
  if (!body) return;
  body.replaceChildren();
  const g = el('div', 'group');
  const run = el('button', 'cell accent');
  run.id = 'btn-selftest';
  run.disabled = selfTest.running;
  run.append(el('span', 'label', selfTest.running
    ? `Checking… ${selfTest.progress ? `${selfTest.progress.index + (selfTest.progress.running ? 1 : 0)} of ${selfTest.progress.total}: ${selfTest.progress.name}` : ''}`
    : selfTest.results.length ? 'Check again' : 'Check everything'));
  run.onclick = startSelfTest;
  g.append(run);
  body.append(g, el('p', 'footnote', 'Tries each part of Aeva on this computer: the model and how fast it answers, whether it writes commands, searches and skill drafts correctly (nothing is carried out), skills, Tor, web search, weather, the voice, the microphone, speech-to-text, the wake word, the vault backup, free space and phone access. Takes one to three minutes.'));

  if (!selfTest.results.length) return;
  let group = null;
  let box = null;
  for (const r of selfTest.results) {
    if (r.group !== group) {
      group = r.group;
      body.append(el('p', 'group-title', group));
      box = el('div', 'group');
      body.append(box);
    }
    box.append(selfTestRow(r));
  }
  if (selfTest.text) {
    const g2 = el('div', 'group');
    const copy = el('button', 'cell accent');
    copy.append(el('span', 'label', 'Copy the report'));
    copy.onclick = async () => { await pai.copySelfTest(selfTest.text); toast('Copied. Paste it in your message to Claude.', 'ok', 3000); };
    const show = el('button', 'cell');
    show.append(el('span', 'label', 'Show the report file'));
    show.onclick = () => pai.openSelfTestReport();
    g2.append(copy, show);
    body.append(g2, el('p', 'footnote', 'The report lists only results like these: no searches, file names, mail, notes or chats. It is also saved as Aeva System/data/logs/selftest.txt.'));
  }
}

async function startSelfTest() {
  if (selfTest.running) return;
  selfTest = { running: true, results: [], text: '', progress: null };
  renderSelfTestPage();
  try {
    const r = await pai.selfTest({ mic: await microphoneInfo() });
    selfTest = { running: false, results: r.results, text: r.text, progress: null };
    const s = r.summary;
    toast(`${s.passed} passed${s.warnings ? `, ${s.warnings} with a warning` : ''}${s.failed ? `, ${s.failed} failed` : ''}`, s.failed ? 'warn' : 'ok', 5000);
  } catch (e) {
    selfTest = { running: false, results: selfTest.results, text: selfTest.text, progress: null };
    toast(`The check stopped: ${e.message}`, 'error');
  }
  renderSelfTestPage();
}

pai.onSelfTestProgress((p) => {
  if (!selfTest.running) return;
  selfTest.progress = p;
  selfTest.results = p.results || [];
  if ($('#selftest-body') && $('#selftest-body').isConnected) renderSelfTestPage();
});

Object.assign(window, { renderSelfTestPage, startSelfTest });

// ---------- Settings → Vault backup (main.js, lib/backup.js) ----------
async function renderBackupPage(extraError) {
  const body = $('#backup-body');
  if (!body) return;
  const b = await pai.backup('info');
  body.replaceChildren();
  const g = el('div', 'group');
  const where = el('div', 'cell');
  const lab = el('span', 'label');
  lab.append(el('span', null, 'Backup folder'));
  lab.append(el('span', 'sub', b.folder ? `${b.folder}${b.reachable ? '' : ' (not found on this computer)'}` : 'None chosen'));
  where.append(lab);
  g.append(where);
  const last = el('div', 'cell');
  last.append(el('span', 'label', 'Last backup'), el('span', 'value', b.running ? 'Backing up…' : b.last ? new Date(b.last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Never'));
  g.append(last);
  body.append(g);
  const err = extraError || b.error;
  if (err) body.append(el('p', 'footnote warn-text', err));

  const g2 = el('div', 'group');
  const choose = el('button', 'cell accent');
  choose.append(el('span', 'label', b.folder ? 'Choose another folder' : 'Choose a backup folder'));
  choose.onclick = async () => { const r = await pai.backup('choose'); renderBackupPage(r && r.error); };
  g2.append(choose);
  if (b.folder) {
    const now = el('button', 'cell accent');
    now.disabled = b.running || !b.reachable || !b.vault;
    now.append(el('span', 'label', b.running ? 'Backing up…' : 'Back up now'));
    now.onclick = async () => {
      now.disabled = true;
      const r = await pai.backup('now');
      if (r.ok) toast(`Backed up (${(r.bytes / 1e6).toFixed(1)} MB)`, 'ok', 3000);
      renderBackupPage(r.error);
    };
    const show = el('button', 'cell');
    show.append(el('span', 'label', `Show the backups${b.backups.length ? ` (${b.backups.length})` : ''}`));
    show.disabled = !b.reachable;
    show.onclick = () => pai.backup('show');
    const off = el('button', 'cell danger');
    off.append(el('span', 'label', 'Stop backing up'));
    off.onclick = async () => { if (window.confirm('Stop making backups? Backups already made are kept.')) { await pai.backup('off'); renderBackupPage(); } };
    g2.append(now, show, off);
  }
  body.append(g2);
  body.append(el('p', 'footnote', 'Your vault (memories, notes, chats and your own files) exists only on this drive. A backup is a copy of the encrypted vault folder: it can be opened only with your vault password or recovery code, so it is safe in iCloud Drive or Dropbox. '
    + 'Aeva makes one every week while the vault is locked, keeps the newest 3, and skips it on computers where the folder isn\'t there.'));
  body.append(el('p', 'footnote', 'To restore: quit Aeva, rename "AI Vault" on the drive (for example to "AI Vault old"), then copy a backup folder to the drive and name it "AI Vault".'));
}
Object.assign(window, { renderBackupPage });
