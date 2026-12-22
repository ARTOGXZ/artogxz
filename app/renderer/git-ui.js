'use strict';
/* global pai, $, el, toast, ws, projDocs, docPath, useProject, newDoc, saveWork, renderWork, renderProjects, moreMenu, setWorkSub, activeDoc, input, autoSize, splitPath, keepVersion */
// The Work tab's Git panel (lib/git.js): link a project's folder, see its branch and changes, open
// its files here, save them back (only by the user's click) and commit. Nothing is ever pushed.

let gitShown = false;
let gitInfo = { linked: false };
let gitFiles = null; // the project's files, read when the finder is first used
let gitMessage = '';

const gitDirty = (d) => Boolean(d.git && d.text !== d.git.base);

async function gitRefresh() {
  const before = JSON.stringify(gitInfo);
  const r = await pai.git('state').catch(() => null);
  gitInfo = r && r.ok ? r : { linked: Boolean(r && r.locked), locked: Boolean(r && r.locked), error: r && r.message };
  gitFiles = null;
  // Not while the user types a name or a search there, and not when nothing is new.
  const typing = document.activeElement && document.activeElement.matches('#work-projects input') && !document.activeElement.closest('.git-box');
  if (!typing && (gitShown || JSON.stringify(gitInfo) !== before)) renderProjects();
}

// A file of the project as a Work document, in a Work project with the repository's name. One
// already open with changes not saved yet is kept as it is.
function gitOpened(f) {
  if (!f || typeof f.text !== 'string') return null;
  useProject(f.root.split(/[\\/]/).pop());
  const text = f.text.replace(/\r\n/g, '\n');
  const git = { root: f.root, path: f.path, hash: f.hash, base: text, readOnly: Boolean(f.readOnly) };
  const { folder, name } = splitPath(f.path);
  let d = projDocs().find((x) => x.git && x.git.root === f.root && x.git.path === f.path);
  if (d && gitDirty(d)) toast(`${name} is already open with changes you haven't saved to the project.`, 'warn', 4000);
  else if (d) Object.assign(d, { text, git });
  else { d = newDoc('code', name, null, text, folder); d.git = git; }
  ws.active = d.id;
  setWorkSub('docs', false);
  saveWork(); renderWork();
  return d;
}

async function gitOpen(path) {
  const r = await pai.git('open', { path });
  if (r && r.ok) gitOpened(r.doc); else toast((r && r.message) || 'It couldn\'t be opened.', 'error', 5000);
}

async function gitSave(d) {
  const text = d.text;
  const r = await pai.git('save', { root: d.git.root, path: d.git.path, text, hash: d.git.hash });
  if (!r || !r.ok) { toast((r && r.message) || 'It couldn\'t be saved.', 'error', 6000); return; }
  Object.assign(d.git, { hash: r.hash, base: text });
  saveWork(); renderWork(); gitRefresh();
  toast(`Saved to ${d.git.path}`, 'ok', 2500);
}

function askAeva(text) { input.value = text; if (typeof autoSize === 'function') autoSize(); input.focus(); }

// The button in the project row, and the panel under it.
function renderGit(bar, row) {
  const b = el('button', `btn ghost small work-git${gitShown ? ' on' : ''}`, gitInfo.linked && gitInfo.branch ? `⎇ ${gitInfo.branch}${gitInfo.files.length ? ` · ${gitInfo.files.length}` : ''}` : 'Git…');
  b.type = 'button';
  b.title = gitInfo.linked && gitInfo.name ? `Git project “${gitInfo.name}”: ${(gitInfo.files || []).length} changed` : 'Link a code project (a git repository), so Aeva can read it';
  b.setAttribute('aria-expanded', String(gitShown));
  b.onclick = () => { gitShown = !gitShown; if (gitShown) gitRefresh(); else renderProjects(); };
  row.append(b);
  if (!gitShown) return;

  const box = el('div', 'git-box');
  bar.append(box);
  const line = (cls) => { const l = el('div', cls); box.append(l); return l; };
  const button = (to, label, title, fn, cls = '') => { const x = el('button', `btn ghost small ${cls}`.trim(), label); x.type = 'button'; x.title = title; x.onclick = fn; to.append(x); return x; };
  const choose = async () => {
    const r = await pai.git('choose');
    if (r && !r.ok) toast(r.message || r.error || 'That folder couldn\'t be linked.', 'error', 5000);
    gitRefresh();
  };
  if (gitInfo.locked) { box.append(el('p', 'git-note', 'Unlock the vault to use your git project.')); return; }
  if (!gitInfo.linked) {
    box.append(el('p', 'git-note', 'Choose your project\'s folder. Aeva then reads its code, changes and history when you ask about it. Commits wait for your Confirm, files are saved only when you press Save to project, and nothing is pushed. With an online AI, the code it needs goes to that service when you share your own things with it.'));
    button(line('git-line'), 'Choose folder…', 'Link a git repository on this computer', choose);
    return;
  }
  const top = line('git-line');
  top.append(el('b', null, gitInfo.name || 'Project'), el('span', 'git-dim', gitInfo.error || `on ${gitInfo.branch}`), el('span', 'git-space'));
  const more = moreMenu('Git project actions');
  more.item('Refresh', 'Read the project again', gitRefresh);
  more.item('Change project…', 'Link another project', choose);
  more.item('Unlink', 'Aeva stops reading this project (nothing is deleted)', async () => { await pai.git('unlink'); gitRefresh(); });
  top.append(more.wrap);
  if (gitInfo.error) return;

  const find = el('input', 'work-search git-find');
  find.type = 'search';
  find.placeholder = 'Open a file…';
  find.setAttribute('aria-label', 'Open a file of the project');
  const found = el('div', 'git-list');
  find.oninput = async () => {
    if (!gitFiles) { const r = await pai.git('files'); gitFiles = r && r.ok ? r.files : []; }
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    found.replaceChildren();
    if (!words.length) return;
    const hits = gitFiles.filter((f) => words.every((w) => f.toLowerCase().includes(w))).sort((a, c) => a.length - c.length).slice(0, 12);
    for (const f of hits) button(found, f, `Open ${f} in Work`, () => gitOpen(f), 'git-file');
    if (!hits.length) found.append(el('span', 'git-dim', 'No file with that name.'));
  };
  find.onkeydown = (e) => { if (e.key === 'Enter' && found.querySelector('button')) found.querySelector('button').click(); };
  box.append(find, found);

  const files = gitInfo.files || [];
  if (!files.length) { box.append(el('p', 'git-note', `Nothing changed since the last commit${gitInfo.log && gitInfo.log[0] ? `: ${gitInfo.log[0]}` : '.'}`)); return; }
  const list = line('git-list');
  for (const f of files.slice(0, 40)) {
    const gone = f.x === 'D' || f.y === 'D';
    const kind = f.x === '?' ? 'new' : gone ? 'deleted' : 'changed';
    const x = button(list, '', gone ? 'This file was deleted' : `Open ${f.path} in Work`, () => gitOpen(f.path), 'git-file');
    x.append(el('span', `git-kind ${kind}`, kind), el('span', 'git-dim', ' · '), f.path);
    if (gone) x.disabled = true;
  }
  if (files.length > 40) list.append(el('span', 'git-dim', `and ${files.length - 40} more`));
  const ask = line('git-line');
  button(ask, 'Review with Aeva', 'Ask Aeva to read the changes and look for mistakes', () => askAeva('Review my git changes: any bugs or anything I missed?'));
  button(ask, 'Let Aeva write the message', 'She reads the changes and prepares the commit; you confirm it', () => askAeva('Read my git changes and commit them with a clear message.'));
  const c = line('git-line');
  const msg = el('input', 'work-name git-msg');
  msg.placeholder = 'What changed, in a few words';
  msg.setAttribute('aria-label', 'Commit message');
  msg.value = gitMessage;
  msg.oninput = () => { gitMessage = msg.value; };
  c.append(msg);
  const go = button(c, 'Commit', 'Save these changes in the project\'s history', async () => {
    if (!msg.value.trim()) { msg.focus(); return; }
    go.disabled = true;
    const p = await pai.git('commit', { message: msg.value });
    if (!p || !p.ok) { toast((p && p.message) || 'It couldn\'t be committed.', 'error', 6000); go.disabled = false; return; }
    if (!confirm(p.text)) { go.disabled = false; return; }
    const r = await pai.git('commit', { go: p.go });
    if (r && r.ok) { gitMessage = ''; toast(`Done: ${r.message}`, 'ok', 3000); } else toast((r && r.message) || 'It couldn\'t be committed.', 'error', 6000);
    gitRefresh();
  });
  msg.onkeydown = (e) => { if (e.key === 'Enter') go.click(); };
  go.classList.remove('ghost'); // the main action here
  box.append(ask); // under it: Aeva's help
}

setTimeout(gitRefresh, 1500);
window.addEventListener('focus', () => { if (gitInfo.linked && !gitShown) gitRefresh(); });
