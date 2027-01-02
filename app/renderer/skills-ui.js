'use strict';
/* global pai, $, el, toast, cleanErr, settings, saveSetting, history, openSettings, loadTemplates */
// Settings → Skills (app/lib/skills.js), and the cards under an answer for templates and
// skills Aeva drafted (renderer/drafttags.js): nothing is saved until Save is pressed.

const SKILL_ACTIONS = [
  ['find_file', 'Find files'], ['open_file', 'Open files'], ['open_app', 'Open apps'], ['open_url', 'Open web pages'],
  ['timer', 'Timers'], ['remind', 'Reminders'], ['cancel_timer', 'Cancel timers'], ['media', 'Music'], ['volume', 'Volume'],
  ['copy', 'Copy to clipboard'], ['shortcut', 'Run Shortcuts'], ['wifi', 'Wi-Fi'], ['dark_mode', 'Dark mode'], ['lock_screen', 'Lock the screen'],
  ['dictate', 'Take a note (dictation)'], ['screen_read', 'Look at the screen'], ['calendar_list', 'Read the calendar'], ['calendar_add', 'Add events'],
  ['calendar_move', 'Move events'], ['calendar_delete', 'Delete events'],
];
const actionLabel = (a) => (SKILL_ACTIONS.find(([id]) => id === a) || [a, a])[1];

let skillsCache = [];
let editingSkill = null; // the skill being edited, or a new one

async function renderSkillsPage() {
  const body = $('#skill-body');
  if (!body) return;
  try { skillsCache = (await pai.skills('list')) || []; } catch { skillsCache = []; }
  body.replaceChildren();
  if (editingSkill) { body.append(skillForm(editingSkill)); return; }

  const g0 = el('div', 'group');
  const auto = el('label', 'cell');
  const sw = el('input', 'switch');
  sw.type = 'checkbox';
  sw.id = 'set-skills-auto';
  sw.checked = settings.skillsAuto !== false;
  sw.onchange = (e) => saveSetting({ skillsAuto: e.target.checked });
  auto.append(el('span', 'label', 'Use skills by themselves'), sw);
  g0.append(auto);
  body.append(g0, el('p', 'footnote', 'When a question matches what a skill is for, Aeva follows it and shows "Using skill" above the answer. '
    + 'It compares your question with each skill\'s name and "Use it when" by meaning (with the note-search model), or by shared words. '
    + 'Not with a template chosen. You can also pick a skill yourself: type / in the message box.'));

  const g = el('div', 'group');
  for (const s of skillsCache) {
    const row = el('div', 'cell tpl-row');
    const lab = el('span', 'label');
    lab.append(el('span', null, `${s.icon} ${s.name}${s.on ? '' : ' (off)'}`));
    lab.append(el('span', 'sub', `Use it ${s.when}`));
    lab.append(el('span', 'sub', s.actions.length ? `Commands: ${s.actions.map(actionLabel).join(', ')}` : 'No computer commands'));
    const editBtn = el('button', 'pill', 'Edit');
    editBtn.onclick = () => { editingSkill = { ...s }; renderSkillsPage(); };
    const del = el('button', 'pill danger-text', 'Delete');
    del.onclick = async () => {
      if (!window.confirm(`Delete the skill "${s.name}"?`)) return;
      await pai.skills('remove', s.id);
      renderSkillsPage();
    };
    row.append(lab, editBtn, del);
    g.append(row);
  }
  if (!skillsCache.length) g.append(el('div', 'cell', 'No skills.'));
  body.append(el('p', 'group-title', 'Your skills'), g);

  const g2 = el('div', 'group');
  const add = el('button', 'cell accent');
  add.append(el('span', 'label', 'New skill'));
  add.onclick = () => { editingSkill = { icon: '🧩', name: '', when: '', instructions: '', exampleIn: '', exampleOut: '', actions: [], on: true }; renderSkillsPage(); };
  const reset = el('button', 'cell');
  reset.append(el('span', 'label', 'Restore the starter skills'));
  reset.onclick = async () => {
    if (!window.confirm('Replace all skills with the starter ones? Your own skills will be removed.')) return;
    await pai.skills('reset');
    renderSkillsPage();
  };
  g2.append(add, reset);
  body.append(g2, el('p', 'footnote', 'Or ask Aeva: "make a skill for …", or "save this as a skill" after a chat. She writes a draft and you choose whether to save it. '
    + 'Skills are saved on the drive without encryption, like templates.'));
}

function skillForm(s) {
  const box = document.createDocumentFragment();
  const g = el('div', 'group');
  const field = (label, node) => { const c = el('label', 'cell stack'); c.append(el('span', 'label', label), node); return c; };
  const input = (value, max, placeholder, cls = 'field bare') => { const i = el('input', cls); i.value = value || ''; i.maxLength = max; i.placeholder = placeholder || ''; return i; };
  const area = (value, max, rows, placeholder) => { const t = el('textarea', 'field prefs'); t.value = value || ''; t.maxLength = max; t.rows = rows; t.placeholder = placeholder; return t; };
  const icon = input(s.icon || '🧩', 4);
  icon.style.width = '4em';
  const name = input(s.name, 40, 'For example: Weekly plan');
  const when = area(s.when, 200, 2, 'when I ask for my plan for the week');
  const instr = area(s.instructions, 2000, 6, '1. First step\n2. Next step\n3. …');
  const exIn = area(s.exampleIn, 1000, 2, 'Optional: an example question');
  const exOut = area(s.exampleOut, 1000, 2, 'Optional: the answer you would want');
  g.append(field('Icon', icon), field('Name', name), field('Use it when', when), field('Instructions (steps work best)', instr),
    field('Example: question', exIn), field('Example: the answer you want', exOut));
  box.append(g);

  box.append(el('p', 'group-title', 'Computer commands it may use'));
  const g2 = el('div', 'group');
  const chosen = new Set(s.actions || []);
  for (const [id, label] of SKILL_ACTIONS) {
    const c = el('label', 'cell');
    const cb = el('input', 'switch');
    cb.type = 'checkbox';
    cb.checked = chosen.has(id);
    cb.onchange = () => { if (cb.checked) chosen.add(id); else chosen.delete(id); };
    c.append(el('span', 'label', label), cb);
    g2.append(c);
  }
  box.append(g2, el('p', 'footnote', 'When you choose this skill with /, Aeva can use only these commands. When she picks it by herself, they are a guide, because the pick can be wrong. '
    + 'Commands work only if "Computer actions" is on in Settings → Answers, and calendar changes still ask you first.'));

  const g3 = el('div', 'group');
  const onRow = el('label', 'cell');
  const onSw = el('input', 'switch');
  onSw.type = 'checkbox';
  onSw.checked = s.on !== false;
  onRow.append(el('span', 'label', 'Aeva may pick it by herself'), onSw);
  g3.append(onRow);
  box.append(g3);

  const g4 = el('div', 'group');
  const save = el('button', 'cell accent');
  save.append(el('span', 'label', 'Save'));
  save.onclick = async () => {
    try {
      await pai.skills('save', { id: s.id, icon: icon.value, name: name.value, when: when.value, instructions: instr.value, exampleIn: exIn.value, exampleOut: exOut.value, actions: [...chosen], on: onSw.checked });
      editingSkill = null;
      renderSkillsPage();
    } catch (e) {
      toast(cleanErr(e.message), 'error');
    }
  };
  const cancel = el('button', 'cell');
  cancel.append(el('span', 'label', 'Cancel'));
  cancel.onclick = () => { editingSkill = null; renderSkillsPage(); };
  g4.append(save, cancel);
  box.append(g4);
  return box;
}

// Under an answer: each template or skill Aeva drafted, with Save and Don't save.
function draftCards(wrap, msg) {
  for (const d of msg.drafts || []) {
    const card = el('div', 'confirm-card draft-card');
    const kind = d.kind === 'skill' ? 'skill' : 'template';
    const it = d.item || {};
    if (!d.pending) {
      // Decided already (or the draft couldn't be used): show the outcome only.
      card.append(el('div', d.ok ? 'confirm-done' : 'confirm-text', `${d.ok ? '✓' : d.cancelled ? '✗' : '⚠️'} ${d.message || ''}`));
      wrap.append(card);
      continue;
    }
    card.append(el('div', 'confirm-title', `${it.icon || ''} New ${kind}: ${it.name}`));
    if (kind === 'skill') {
      card.append(el('div', 'confirm-text', `Use it ${it.when}`));
      card.append(el('div', 'draft-sub', it.actions && it.actions.length ? `Commands: ${it.actions.map(actionLabel).join(', ')}` : 'No computer commands'));
    } else {
      card.append(el('div', 'draft-sub', `${{ short: 'Short', normal: 'Normal length', long: 'Long' }[it.length] || 'Normal length'} answers`));
    }
    card.append(el('div', 'draft-body', it.instructions || ''));
    const row = el('div', 'confirm-actions');
    const yes = el('button', 'btn', 'Save');
    const no = el('button', 'btn ghost', 'Don\'t save');
    const decide = async (save) => {
      yes.disabled = true; no.disabled = true;
      const res = await pai.decideDraft(d.draftId, save);
      d.pending = false;
      d.ok = Boolean(res.ok);
      d.cancelled = Boolean(res.cancelled);
      d.message = res.message;
      card.replaceChildren(el('div', res.ok ? 'confirm-done' : 'confirm-text', `${res.ok ? '✓' : res.cancelled ? '✗' : '⚠️'} ${res.message}`));
      if (res.ok) {
        const edit = el('button', 'btn ghost', 'Edit in Settings');
        edit.onclick = () => openSettings(kind === 'skill' ? 'skills' : 'templates');
        card.append(edit);
        if (typeof loadTemplates === 'function') loadTemplates();
      }
      try { pai.saveChat(history); } catch { /* not saved */ }
    };
    yes.onclick = () => decide(true);
    no.onclick = () => decide(false);
    row.append(yes, no);
    card.append(row);
    wrap.append(card);
  }
}

Object.assign(window, { renderSkillsPage, draftCards });
