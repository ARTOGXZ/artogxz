'use strict';
/* global pai, $, $$, el, input, pending, renderPending, toast, app, cleanErr, addScreenshot, openSettings, goTo, setSegmented */
// Templates in the chat: "/" at the start of the message box (or the template button)
// lists them; the chosen one shows as a chip and applies to the next question, typed or
// spoken. Settings → Templates edits them. See app/lib/templates.js.

let templateList = [];
let skillList = []; // skills can be chosen here too (kind: 'skill'); see skills-ui.js
let chosenTemplate = null;
let menuIndex = 0;

async function loadTemplates() {
  try { templateList = (await pai.templates('list')) || []; } catch { templateList = []; }
  try { skillList = ((await pai.skills('list')) || []).map((x) => ({ ...x, kind: 'skill' })); } catch { skillList = []; }
  return templateList;
}

// The chosen template, cleared: called when a question is sent.
function takeTemplate() {
  const t = chosenTemplate;
  chosenTemplate = null;
  return t;
}

// The chip shown with the attachments.
function templateChip() {
  if (!chosenTemplate) return null;
  const a = el('div', 'att tpl');
  a.append(el('span', 'name', `${chosenTemplate.icon} ${chosenTemplate.name}`));
  const x = el('button', null, '×');
  x.setAttribute('aria-label', `Don't use ${chosenTemplate.name}`);
  x.onclick = () => { chosenTemplate = null; renderPending(); input.focus(); };
  a.append(x);
  return a;
}

async function chooseTemplate(t) {
  chosenTemplate = t;
  closeTemplateMenu();
  if (/^\/\S*$/.test(input.value.trim())) input.value = '';
  renderPending();
  input.focus();
  // A screen template takes the screenshot now, so the question is about what is showing.
  if (t.screen && app.features && app.features.screen && !pending.some((p) => p.kind === 'screen')) {
    try { addScreenshot(await pai.captureScreen()); } catch (e) { toast(cleanErr(e.message), 'error'); }
  }
}

function templateMenu() { return $('#tpl-menu'); }

function closeTemplateMenu() {
  const m = templateMenu();
  if (m) m.hidden = true;
}

async function openTemplateMenu(filter = '') {
  if (!filter) await loadTemplates(); // skills or templates may have been saved from a chat
  const m = templateMenu();
  const q = filter.toLowerCase();
  const items = [...templateList, ...skillList].filter((t) => !q || t.name.toLowerCase().includes(q));
  m.replaceChildren();
  if (!items.length) {
    m.append(el('div', 'tpl-empty', templateList.length || skillList.length ? 'No template or skill with that name' : 'No templates yet'));
  }
  menuIndex = Math.min(menuIndex, Math.max(0, items.length - 1));
  items.forEach((t, i) => {
    const b = el('button', `tpl-item${i === menuIndex ? ' on' : ''}`);
    b.append(el('span', 'tpl-icon', t.icon), el('span', 'tpl-name', t.name));
    if (t.screen) b.append(el('span', 'tpl-tag', 'screen'));
    if (t.kind === 'skill') b.append(el('span', 'tpl-tag', 'skill'));
    b.onmousedown = (e) => e.preventDefault(); // keep the focus in the message box
    b.onclick = () => chooseTemplate(t);
    m.append(b);
  });
  const edit = el('button', 'tpl-item tpl-edit', 'Edit templates…');
  const editSkills = el('button', 'tpl-item tpl-edit', 'Edit skills…');
  editSkills.onmousedown = (e) => e.preventDefault();
  editSkills.onclick = () => { closeTemplateMenu(); openSettings('skills'); };
  edit.onmousedown = (e) => e.preventDefault();
  edit.onclick = () => { closeTemplateMenu(); openSettings('templates'); };
  m.append(edit, editSkills);
  m.hidden = false;
  m.items = items;
}

// "/" typed at the start of the message box.
input.addEventListener('input', () => {
  const v = input.value;
  if (/^\/\S*$/.test(v)) openTemplateMenu(v.slice(1));
  else closeTemplateMenu();
});
input.addEventListener('keydown', (e) => {
  const m = templateMenu();
  if (!m || m.hidden || !m.items) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    e.stopImmediatePropagation();
    menuIndex = (menuIndex + (e.key === 'ArrowDown' ? 1 : -1) + m.items.length) % Math.max(1, m.items.length);
    openTemplateMenu(input.value.replace(/^\//, ''));
  } else if (e.key === 'Enter' && m.items.length) {
    e.preventDefault();
    e.stopImmediatePropagation();
    chooseTemplate(m.items[menuIndex]);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    closeTemplateMenu();
  }
}, true);
document.addEventListener('click', (e) => {
  const m = templateMenu();
  if (m && !m.hidden && !m.contains(e.target) && e.target.closest('#btn-template') == null) closeTemplateMenu();
});
$('#btn-template').onclick = () => {
  const m = templateMenu();
  if (!m.hidden) { closeTemplateMenu(); return; }
  menuIndex = 0;
  openTemplateMenu('');
  $('#input').focus(); // the arrow keys, Enter and Escape for the list are listened for there
};

// ---------- Settings → Templates ----------
let editing = null; // the template being edited, or {} for a new one

async function renderTemplatesPage() {
  const body = $('#tpl-body');
  if (!body) return;
  await loadTemplates();
  body.replaceChildren();
  if (editing) { body.append(templateForm(editing)); return; }
  const g = el('div', 'group');
  for (const t of templateList) {
    const row = el('div', 'cell tpl-row');
    const lab = el('span', 'label');
    lab.append(el('span', null, `${t.icon} ${t.name}`));
    lab.append(el('span', 'sub', `${{ short: 'Short', normal: 'Normal length', long: 'Long' }[t.length]}${t.screen ? ' · takes a screenshot' : ''}${t.exampleIn ? ' · with an example' : ''}`));
    const editBtn = el('button', 'pill', 'Edit');
    editBtn.onclick = () => { editing = { ...t }; renderTemplatesPage(); };
    const del = el('button', 'pill danger-text', 'Delete');
    del.onclick = async () => {
      if (!window.confirm(`Delete the template "${t.name}"?`)) return;
      await pai.templates('remove', t.id);
      renderTemplatesPage();
    };
    row.append(lab, editBtn, del);
    g.append(row);
  }
  if (!templateList.length) g.append(el('div', 'cell', 'No templates.'));
  body.append(g);
  const g2 = el('div', 'group');
  const add = el('button', 'cell accent');
  add.append(el('span', 'label', 'New template'));
  add.onclick = () => { editing = { icon: '📋', name: '', instructions: '', exampleIn: '', exampleOut: '', length: 'normal', screen: false }; renderTemplatesPage(); };
  const reset = el('button', 'cell');
  reset.append(el('span', 'label', 'Restore the starter templates'));
  reset.onclick = async () => {
    if (!window.confirm('Replace all templates with the starter ones? Your own templates will be removed.')) return;
    await pai.templates('reset');
    renderTemplatesPage();
  };
  g2.append(add, reset);
  body.append(g2);
  body.append(el('p', 'footnote', 'Type / in the message box, or use + → Template, to pick one for your next question, typed or spoken. '
    + 'Short instructions and one example work best with a small model. Templates are saved on the drive without encryption.'));
}

function templateForm(t) {
  const box = document.createDocumentFragment();
  const g = el('div', 'group');
  const field = (label, node) => { const c = el('label', 'cell stack'); c.append(el('span', 'label', label), node); return c; };
  const icon = el('input', 'field bare');
  icon.value = t.icon || '📋';
  icon.maxLength = 4;
  icon.style.width = '4em';
  const name = el('input', 'field bare');
  name.value = t.name || '';
  name.maxLength = 40;
  name.placeholder = 'For example: Meeting notes';
  const instr = el('textarea', 'field prefs');
  instr.rows = 5;
  instr.maxLength = 2000;
  instr.value = t.instructions || '';
  instr.placeholder = 'What Aeva should do, in a few sentences.';
  const exIn = el('textarea', 'field prefs');
  exIn.rows = 2;
  exIn.maxLength = 1000;
  exIn.value = t.exampleIn || '';
  exIn.placeholder = 'Optional: an example of what you give it';
  const exOut = el('textarea', 'field prefs');
  exOut.rows = 2;
  exOut.maxLength = 1000;
  exOut.value = t.exampleOut || '';
  exOut.placeholder = 'Optional: the answer you would want for it';
  g.append(field('Icon', icon), field('Name', name), field('Instructions', instr), field('Example: what you give it', exIn), field('Example: the answer you want', exOut));
  box.append(g);
  box.append(el('p', 'group-title', 'Answer length'));
  const seg = el('div', 'segmented');
  seg.id = 'tpl-length';
  let length = t.length || 'normal';
  for (const [v, l] of [['short', 'Short'], ['normal', 'Normal'], ['long', 'Long']]) {
    const b = el('button', null, l);
    b.dataset.value = v;
    b.onclick = () => { length = v; setSegmented('#tpl-length', v); };
    seg.append(b);
  }
  box.append(seg);
  const g2 = el('div', 'group');
  const sw = el('label', 'cell');
  const cb = el('input', 'switch');
  cb.type = 'checkbox';
  cb.checked = Boolean(t.screen);
  sw.append(el('span', 'label', 'Take a screenshot when chosen'), cb);
  g2.append(sw);
  box.append(g2);
  const g3 = el('div', 'group');
  const save = el('button', 'cell accent');
  save.append(el('span', 'label', 'Save'));
  save.onclick = async () => {
    try {
      await pai.templates('save', { id: t.id, icon: icon.value, name: name.value, instructions: instr.value, exampleIn: exIn.value, exampleOut: exOut.value, length, screen: cb.checked });
      editing = null;
      renderTemplatesPage();
    } catch (e) {
      toast(cleanErr(e.message), 'error');
    }
  };
  const cancel = el('button', 'cell');
  cancel.append(el('span', 'label', 'Cancel'));
  cancel.onclick = () => { editing = null; renderTemplatesPage(); };
  g3.append(save, cancel);
  box.append(g3);
  box.append(el('p', 'footnote', 'The example is used only when both parts are filled in.'));
  setTimeout(() => setSegmented('#tpl-length', length), 0);
  return box;
}
