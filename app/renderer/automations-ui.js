'use strict';
/* global pai, $, el, toast, cleanErr, answerHtml, openSettings */
// Settings → Automations (app/lib/automations.js): digests on topics, scheduled mails, routines.
// Lists them with Run now / on-off / Delete, the mails waiting for approval, the recent digests,
// and forms to add each kind.

function autoInput(type, placeholder, value = '') {
  const i = el('input', 'field');
  i.type = type;
  i.placeholder = placeholder;
  i.value = value;
  i.autocomplete = 'off';
  return i;
}

let autoForm = null;     // 'digest' | 'mail' | 'routine' | null
let autoDigest = null;   // the digest being read
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function autoField(label, input, note) {
  const c = el('label', 'cell stack');
  c.append(el('span', 'label', label), input);
  if (note) c.append(el('span', 'muted small', note));
  return c;
}

function daysPicker(selected = [0, 1, 2, 3, 4, 5, 6]) {
  const row = el('div', 'auto-days');
  const chosen = new Set(selected);
  DAY_NAMES.forEach((d, i) => {
    const b = el('button', `pill${chosen.has(i) ? ' on' : ''}`, d);
    b.type = 'button';
    b.onclick = () => { if (chosen.has(i)) chosen.delete(i); else chosen.add(i); b.classList.toggle('on', chosen.has(i)); };
    row.append(b);
  });
  row.value = () => [...chosen].sort();
  return row;
}

async function renderAutomationsPage() {
  const body = $('#automations-body');
  if (!body) return;
  if (autoDigest) { body.replaceChildren(digestView(autoDigest)); return; }
  if (autoForm) { body.replaceChildren(automationForm(autoForm)); return; }
  let data;
  try { data = await pai.automations('list'); } catch (e) { body.replaceChildren(el('p', 'footnote', cleanErr(e.message))); return; }
  body.replaceChildren();

  // Mails written on schedule, waiting for the user to read them and press Send.
  for (const p of data.pending) {
    body.append(el('p', 'group-title', 'A scheduled mail to check'));
    const g = el('div', 'group');
    const c = el('div', 'cell stack');
    const text = el('textarea', 'field prefs');
    text.rows = 8;
    text.value = p.body;
    const always = el('input', 'switch');
    always.type = 'checkbox';
    const alwaysRow = el('label', 'cell');
    alwaysRow.append(el('span', 'label', 'Send the next ones by themselves'), always);
    const send = el('button', 'btn', 'Send');
    const skip = el('button', 'btn ghost', 'Don\'t send');
    const decide = async (yes) => {
      send.disabled = true; skip.disabled = true;
      const r = await pai.automations('decide', p.id, yes, always.checked, text.value);
      toast(r.ok ? r.message : `Didn't work: ${r.message}`, r.ok ? 'ok' : 'error', 3500);
      renderAutomationsPage();
    };
    send.onclick = () => decide(true);
    skip.onclick = () => decide(false);
    const row = el('div', 'confirm-actions');
    row.append(send, skip);
    c.append(el('span', 'label', `To ${p.to.join(', ')} · ${p.subject}`), text, row);
    g.append(c, alwaysRow);
    body.append(g);
  }

  body.append(el('p', 'group-title', 'Your automations'));
  const g = el('div', 'group');
  if (!data.items.length) g.append(el('div', 'cell', el('span', 'muted', 'None yet. Add one below, or ask Aeva: “Give me a daily digest on AR/VR at 8 am.”')));
  for (const a of data.items) {
    const row = el('div', 'cell stack auto-row');
    const top = el('div', 'auto-top');
    const sw = el('input', 'switch');
    sw.type = 'checkbox';
    sw.checked = a.on;
    sw.onchange = async () => { await pai.automations('toggle', a.id, sw.checked); };
    top.append(el('span', 'label', `${a.kind === 'digest' ? '📰' : a.kind === 'mail' ? '✉️' : '🔁'} ${a.name}`), sw);
    const last = a.running ? 'Running now…' : a.lastRun ? `Last run ${new Date(a.lastRun).toLocaleString()}: ${a.lastResult === 'ok' ? 'done' : a.lastResult}` : 'Not run yet';
    const btns = el('div', 'confirm-actions');
    const run = el('button', 'btn ghost', 'Run now');
    run.onclick = async () => {
      run.disabled = true;
      run.textContent = 'Running…';
      const r = await pai.automations('run', a.id);
      toast(r.ok ? r.message : `Didn't work: ${r.message}`, r.ok ? 'ok' : 'error', 4000);
      if (r.digestId) { autoDigest = await pai.automations('digest', r.digestId); }
      renderAutomationsPage();
    };
    const del = el('button', 'btn danger', 'Delete');
    del.onclick = async () => { if (window.confirm(`Delete “${a.name}”?`)) { await pai.automations('remove', a.id); renderAutomationsPage(); } };
    btns.append(run, del);
    const what = a.kind === 'digest' ? `Topics: ${a.topics.join(', ')}${a.papers ? ' · with new papers' : ''}${a.mailMe ? ' · mailed to you' : ''}`
      : a.kind === 'mail' ? `To ${a.to.join(', ')} · ${a.subject}${a.approved ? ' · sent by itself' : ' · you check the first one'}`
        : a.steps.map((s) => s.say).join(' → ');
    row.append(top, el('span', 'muted small', `${a.schedule}. ${what}`), el('span', 'muted small', last), btns);
    g.append(row);
  }
  body.append(g);

  const add = el('div', 'confirm-actions auto-add');
  for (const [k, label] of [['digest', '+ Digest'], ['mail', '+ Scheduled mail'], ['routine', '+ Routine']]) {
    const b = el('button', 'btn ghost', label);
    b.onclick = () => { autoForm = k; renderAutomationsPage(); };
    add.append(b);
  }
  body.append(add);

  if (data.digests.length) {
    body.append(el('p', 'group-title', 'Recent digests'));
    const dg = el('div', 'group');
    for (const d of data.digests.slice(0, 10)) {
      const b = el('button', 'cell link');
      b.append(el('span', 'label', d.name), el('span', 'value', new Date(d.at).toLocaleString()));
      b.onclick = async () => { autoDigest = await pai.automations('digest', d.id); renderAutomationsPage(); };
      dg.append(b);
    }
    body.append(dg);
  }
  body.append(el('p', 'footnote', 'Automations run while Aeva is running. Digests search the web (through Tor when Hide my IP is on) and, if you ask, arXiv for new papers; the local model writes them, with sources. Scheduled mails are written by the local model from your instruction and sent from your Gmail (Mail & Calendar) only to the addresses you typed; you read and send the first one yourself. Routine steps run without asking, because you set them up.'));
  if (!data.gmail) body.append(el('p', 'footnote', 'Gmail isn\'t connected, so mails can\'t be sent yet (Settings → Mail & Calendar).'));
}

function digestView(d) {
  const box = el('div');
  const back = el('button', 'btn ghost', '‹ Automations');
  back.onclick = () => { autoDigest = null; renderAutomationsPage(); };
  box.append(back, el('p', 'group-title', `${d.name} · ${new Date(d.at).toLocaleString()}`));
  const card = el('div', 'group');
  const inner = el('div', 'cell stack digest-body');
  inner.innerHTML = answerHtml(d.markdown, null, d.sources, false, [], false, []).html;
  card.append(inner);
  box.append(card);
  if (d.problems && d.problems.length) box.append(el('p', 'footnote', `Not everything could be looked up: ${d.problems.join('; ')}`));
  return box;
}

function automationForm(kind) {
  const box = el('div');
  const back = el('button', 'btn ghost', '‹ Automations');
  back.onclick = () => { autoForm = null; renderAutomationsPage(); };
  box.append(back, el('p', 'group-title', kind === 'digest' ? 'New digest' : kind === 'mail' ? 'New scheduled mail' : 'New routine'));
  const g = el('div', 'group');
  const name = autoInput('text', 'Name (optional)');
  const time = autoInput('time', '08:00', kind === 'routine' ? '' : '08:00');
  const days = daysPicker(kind === 'mail' ? [1, 2, 3, 4, 5] : undefined);
  const out = { kind };
  let steps = [];
  if (kind === 'digest') {
    const topics = el('textarea', 'field');
    topics.rows = 3;
    topics.placeholder = '3D design, AR/VR, spatial design, research on Gaussian splatting';
    const papers = el('input', 'switch'); papers.type = 'checkbox'; papers.checked = true;
    const mailMe = el('input', 'switch'); mailMe.type = 'checkbox';
    const pr = el('label', 'cell'); pr.append(el('span', 'label', 'Include new research papers (arXiv)'), papers);
    const mr = el('label', 'cell'); mr.append(el('span', 'label', 'Also mail it to me'), mailMe);
    g.append(autoField('Topics, separated by commas (up to 8)', topics), pr, mr);
    Object.assign(out, { get topics() { return topics.value; }, get papers() { return papers.checked; }, get mailMe() { return mailMe.checked; } });
  } else if (kind === 'mail') {
    const to = autoInput('text', 'name@example.com, other@example.com');
    const subject = autoInput('text', 'Subject');
    const instruction = el('textarea', 'field');
    instruction.rows = 4;
    instruction.placeholder = 'Remind the team that the design review is on Friday at 3 pm, and ask for their slides by Thursday.';
    g.append(autoField('To', to, 'Only these addresses; Aeva never adds others.'), autoField('Subject', subject), autoField('What the mail should say', instruction, 'Aeva writes it fresh each time. You read and send the first one yourself.'));
    Object.assign(out, { get to() { return to.value; }, get subject() { return subject.value; }, get instruction() { return instruction.value; } });
  } else {
    const phrase = autoInput('text', 'good morning');
    const lines = el('textarea', 'field');
    lines.rows = 5;
    lines.placeholder = 'open Spotify\nset the volume to 30\nmake my AR/VR digest\nopen YouTube';
    const shown = el('div', 'muted small');
    const check = el('button', 'btn ghost', 'Check the steps');
    check.onclick = async () => {
      check.disabled = true;
      shown.textContent = 'Checking…';
      steps = [];
      const parts = [];
      for (const say of lines.value.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 10)) {
        const r = await pai.automations('understand', say);
        if (r && r.action) { steps.push({ say, action: r.action }); parts.push(`✓ ${say} → ${r.label}`); } else parts.push(`✗ ${say}: ${(r && r.error) || 'not understood'}`);
      }
      shown.textContent = parts.join('\n');
      shown.style.whiteSpace = 'pre-line';
      check.disabled = false;
    };
    g.append(autoField('Phrase that starts it (optional)', phrase, 'Say or type it on its own, e.g. “Aeva, good morning”.'),
      autoField('Steps, one per line, in your own words', lines, 'Press “Check the steps” to see what each will do; only steps Aeva understood are saved.'), check, shown);
    Object.assign(out, { get phrase() { return phrase.value; }, get steps() { return steps; } });
  }
  g.append(autoField(kind === 'routine' ? 'Time (optional)' : 'Time', time), autoField('Days', days));
  box.append(g);
  const save = el('button', 'btn', 'Save');
  save.onclick = async () => {
    const x = { ...out, kind, name: name.value, time: time.value, days: days.value() };
    for (const k of ['topics', 'papers', 'mailMe', 'to', 'subject', 'instruction', 'phrase', 'steps']) if (k in out) x[k] = out[k];
    const r = await pai.automations('save', x);
    if (r.error) { toast(r.error, 'error', 4000); return; }
    toast(`Saved: ${r.item.name}`, 'ok', 2500);
    autoForm = null;
    renderAutomationsPage();
  };
  g.prepend(autoField('Name', name));
  box.append(save);
  return box;
}

// A notification was clicked: show Automations (and the digest, if it was one).
pai.onAutomationsShow(async (m) => {
  autoForm = null;
  autoDigest = m && m.digest ? await pai.automations('digest', m.digest) : null;
  openSettings('automations');
});

Object.assign(window, { renderAutomationsPage });
