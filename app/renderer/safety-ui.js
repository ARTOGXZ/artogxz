'use strict';
/* global pai, $, el, toast, app, speaker, prettyKey, current */
// Settings → Safety and the red bar in the chat (app/lib/safety.js): the emergency stop, and what
// the safety gate refused or asked about.

// The bar, and quiet: called whenever the app's state changes.
function showStopped(now, before) {
  const stopped = Boolean(now && now.stopped);
  $('#stopped-bar').hidden = !stopped;
  if (stopped && !(before && before.stopped)) { try { speaker.stop(); } catch { /* not speaking */ } }
  if (stopped !== Boolean(before && before.stopped) && !$('#sheet-settings').hidden && document.querySelector('.page[data-page="safety"]:not([hidden])')) renderSafetyPage();
}

async function resumeSafety() {
  const r = await pai.safety('resume');
  if (r && r.error) toast('Unlock the vault first, then press Resume.', 'error', 4000);
  else toast('Aeva is working again.', 'ok');
}

const SAFETY_WORDS = {
  stopped: 'Stopped', resumed: 'Resumed', hostile: 'Found text written to command an AI', looked: 'Looked at your screen', screenNo: 'Asked to look at your screen: not allowed',
  how: { button: 'with the button', words: 'by typing or saying it', keys: 'with the keys', menu: 'from the menu', phone: 'from a phone' },
  code: {
    stopped: 'Aeva was stopped', unknown: 'not an action she knows', locked: 'the screen was locked', tooMany: 'too many actions in a minute',
    hostilePage: 'text in the answer tried to command an AI', hostile: 'text in the answer tried to command an AI', outside: 'the answer used something from outside', secret: 'it held a private number or password',
  },
};
function safetyLine(e) {
  if (e.kind === 'stopped') return `Stopped ${SAFETY_WORDS.how[e.how] || ''}`.trim();
  if (e.kind === 'refused' || e.kind === 'asked') return `${e.kind === 'refused' ? 'Refused' : 'Asked you first'}: ${String(e.action || 'an action').replace(/_/g, ' ')} (${SAFETY_WORDS.code[e.code] || e.code})`;
  return SAFETY_WORDS[e.kind] || e.kind;
}

async function renderSafetyPage() {
  const body = $('#safety-body');
  if (!body) return;
  const s = (await pai.safety('state')) || { events: [] };
  body.replaceChildren();
  const top = el('div', 'group');
  const row = el('div', 'cell auto-top');
  const left = el('div', 'activity-text');
  const key = app.hotkeys && app.hotkeys.stop && app.hotkeys.stop.ok ? ` The keys ${prettyKey(s.hotkey)} do the same from any app.` : '';
  left.append(el('span', 'label', s.stopped ? 'Aeva is stopped' : 'Emergency stop'),
    el('span', 'muted small', s.stopped ? 'She answers in words but does nothing on this computer, also after a restart.' : `Ends what she is doing and drops everything waiting for Confirm. Or say or type “stop everything”, also on your phone.${key}`));
  const b = el('button', s.stopped ? 'btn' : 'btn danger', s.stopped ? 'Resume' : 'Stop everything');
  b.id = 'safety-toggle';
  b.onclick = async () => { b.disabled = true; if (s.stopped) await resumeSafety(); else await pai.safety('stop'); renderSafetyPage(); };
  row.append(left, b);
  top.append(row);
  body.append(top, el('p', 'footnote', 'Timers and reminders already set still ring. Something already sent or switched can\'t be called back.'));
  body.append(el('p', 'group-title', 'What the safety checks did'));
  const g = el('div', 'group');
  if (!s.events.length) g.append(el('div', 'cell', el('span', 'muted', 'Nothing yet. When an action is refused or held for your Confirm by a safety check, it shows here.')));
  for (const e of s.events) {
    const line = el('div', 'activity-text');
    line.append(el('span', 'label', safetyLine(e)), el('span', 'muted small', new Date(e.at).toLocaleString()));
    g.append(el('div', 'cell auto-top', line));
  }
  body.append(g, el('p', 'footnote', 'Only the kind of action and the reason are kept, never what was typed or read. Kept encrypted with this computer\'s key store.'));
}

document.getElementById('safety-resume').onclick = resumeSafety;
Object.assign(window, { showStopped, renderSafetyPage });
