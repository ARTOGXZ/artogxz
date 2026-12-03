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
