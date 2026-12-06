'use strict';
/* global pai, $, el, toast */
// Settings → Activity (app/lib/activity.js): everything Aeva did on this computer, newest first,
// with Undo where the opposite is clear. Saying "undo that" does the same for the newest one.

const ACTIVITY_SOURCES = { chat: 'asked in the chat', confirm: 'after you confirmed', routine: 'in a routine', automation: 'by an automation', link: 'a link you clicked' };

async function renderActivityPage() {
  const body = $('#activity-body');
  if (!body) return;
  const list = (await pai.activityLog('list')) || [];
  body.replaceChildren();
  const g = el('div', 'group');
  if (!list.length) g.append(el('div', 'cell', el('span', 'muted', 'Nothing yet. What Aeva does on this computer shows here, with Undo where it can be undone.')));
  for (const e of list.slice(0, 100)) {
    const row = el('div', 'cell auto-top');
    const left = el('div', 'activity-text');
    left.append(el('span', 'label', `${e.ok ? '✓' : '✗'} ${e.label}`),
      el('span', 'muted small', `${new Date(e.at).toLocaleString()} · ${ACTIVITY_SOURCES[e.source] || e.source}${e.ok ? '' : ` · ${e.message}`}`));
    row.append(left);
    if (e.undone) row.append(el('span', 'muted small', 'Undone'));
    else if (e.undo) {
      const b = el('button', 'btn ghost', 'Undo');
      b.title = e.undo.label;
      b.onclick = async () => {
        b.disabled = true;
        const r = await pai.activityLog('undo', e.id);
        toast(r.message, r.ok ? 'ok' : 'error', 3500);
        renderActivityPage();
      };
      row.append(b);
    }
    g.append(row);
  }
  body.append(g);
  if (list.length) {
    const clear = el('button', 'btn danger', 'Clear the list');
    clear.onclick = async () => { if (window.confirm('Clear the activity list? Undo won\'t be possible for these afterwards.')) { await pai.activityLog('clear'); renderActivityPage(); } };
    const row = el('div', 'confirm-actions auto-add');
    row.append(clear);
    body.append(row);
  }
  body.append(el('p', 'footnote', 'The last 200 things Aeva did, kept encrypted with this computer\'s key store. Not kept in Incognito. Undo: timers and reminders are cancelled, dark mode, Wi-Fi, mute and play/pause switched back, the browser goes back a page, an automation set up from the chat is removed, a device switched on is switched off. Opening an app or a file can\'t be undone. Say "undo that" to undo the newest one.'));
}

Object.assign(window, { renderActivityPage });
