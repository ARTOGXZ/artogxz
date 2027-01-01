'use strict';
// The tag the model writes to do something on the computer:
//   <do action="open_app" name="Safari"/>
//   <do action="timer" minutes="10" label="Tea"/>
// parse() lists them, findLookup() finds the first one whose result the model needs
// before it can go on (find_file), display() turns them into a readable line for the
// chat, and strip() removes them for speech. What each action does is in app/lib/actions.js.
(function (root) {
  const TAG = /<do\b([^>]*?)\/?>(?:\s*<\/do\s*>)?/gi;
  const PARTIAL_END = /<\/?(d|do)?$/i;           // a tag name still being typed
  const OPEN_END = /<do\b[^>]*$/i;               // a tag opened but not finished yet

  const ACTIONS = ['open_app', 'open_url', 'open_file', 'find_file', 'timer', 'remind', 'cancel_timer', 'media', 'volume',
    'shortcut', 'copy', 'wifi', 'dark_mode', 'lock_screen', 'dictate', 'new_chat', 'device', 'automation',
    'calendar_list', 'calendar_add', 'calendar_move', 'calendar_delete',
    'browser_open', 'browser_read', 'browser_click', 'browser_type', 'browser_select', 'browser_scroll', 'browser_back', 'git', 'screen_read'];
  const LOOKUPS = ['find_file', 'calendar_list', 'git'];
  // Calendar changes are never carried out straight away: the user confirms each one.
  const CONFIRM = ['calendar_add', 'calendar_move', 'calendar_delete'];

  function readAttrs(s) {
    const out = {};
    String(s || '').replace(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+))/g, (_m, k, a, b, c) => {
      out[k.toLowerCase()] = (a != null ? a : b != null ? b : c).trim();
      return '';
    });
    return out;
  }

  function toAction(attrs) {
    const a = readAttrs(attrs);
    const action = String(a.action || '').toLowerCase();
    if (!ACTIONS.includes(action)) return null;
    delete a.action;
    return { action, ...a };
  }

  // Usable actions only (see malformed() for the rest).
  function parse(text) {
    const bad = new Set(malformed(text).map((x) => x.index));
    const out = [];
    for (const m of String(text || '').matchAll(TAG)) {
      const a = toAction(m[1]);
      if (a && !bad.has(m.index)) out.push(a);
    }
    return out;
  }

  // Tags that look like actions but can't be used as written (a misspelt action, a
  // missing name, a broken attribute). The app asks the model to restate each one in a
  // fixed JSON format instead of dropping it silently.
  const REQUIRED = { open_app: ['name'], open_url: ['url'], open_file: ['path'], find_file: ['query'], remind: ['at'], media: ['command'],
    shortcut: ['name'], copy: ['text'], wifi: ['on'], dark_mode: ['mode'], device: ['device', 'command'],
    calendar_list: ['from'], calendar_add: ['title', 'start'], calendar_move: ['id', 'start'], calendar_delete: ['id'],
    automation: ['kind'], browser_open: ['url'], browser_click: ['n'], browser_type: ['n'], browser_select: ['n', 'option'], git: ['op'] };
  const RAW = /<do\b[^>]*>/gi;
  function malformed(text) {
    const out = [];
    for (const m of String(text || '').matchAll(RAW)) {
      const raw = m[0];
      const a = toAction(raw.replace(/^<do\b/i, '').replace(/\/?>$/, ''));
      // A reminder has a time (at), or a moment instead: app="Figma" or when="back".
      const momentOk = a && a.action === 'remind' && (a.app || /^back$/i.test(a.when || ''));
      const missing = a && !momentOk && (REQUIRED[a.action] || []).some((k) => !a[k]);
      const emptyTimer = a && a.action === 'timer' && !(Number(a.hours) || Number(a.minutes) || Number(a.seconds));
      const emptyVolume = a && a.action === 'volume' && a.level == null && a.change == null && a.mute == null;
      if (!a || missing || emptyTimer || emptyVolume) out.push({ raw, index: m.index });
    }
    return out;
  }

  // The first lookup tag: the app runs it and gives the model the result.
  function findLookup(text) {
    for (const m of String(text || '').matchAll(TAG)) {
      const a = toAction(m[1]);
      if (a && LOOKUPS.includes(a.action)) return { action: a, index: m.index, end: m.index + m[0].length };
    }
    return null;
  }

  const plural = (n, w) => `${n} ${w}${Number(n) === 1 ? '' : 's'}`;

  // A short description, for the chat and for the results.
  function describe(a) {
    switch (a.action) {
      case 'open_app': return `Open ${a.name || 'an app'}`;
      case 'device': return `${a.device || 'Device'}: ${a.command || ''}${a.value ? ` ${a.value}` : ''}${a.target ? ` (${a.target})` : ''}`.slice(0, 80);
      case 'open_url': return `Open ${String(a.url || '').replace(/^https?:\/\//, '').slice(0, 60)}`;
      case 'open_file': return `Open ${String(a.path || '').split(/[\\/]/).pop()}`;
      case 'find_file': return `Find files named “${a.query || ''}”`;
      case 'timer': {
        const parts = [];
        if (Number(a.hours)) parts.push(plural(Number(a.hours), 'hour'));
        if (Number(a.minutes)) parts.push(plural(Number(a.minutes), 'minute'));
        if (Number(a.seconds)) parts.push(plural(Number(a.seconds), 'second'));
        return `Timer${a.label ? ` “${a.label}”` : ''}: ${parts.join(' ') || '?'}`;
      }
      case 'remind': return `Reminder ${a.app ? `when you open ${a.app}` : /^back$/i.test(a.when || '') ? 'when you are back' : `at ${a.at || '?'}`}${a.text ? `: ${a.text}` : ''}`;
      case 'cancel_timer': return a.label ? `Cancel the “${a.label}” timer` : 'Cancel timers';
      case 'media': return { play: 'Play music', pause: 'Pause music', toggle: 'Play or pause music', next: 'Next track', previous: 'Previous track' }[a.command] || 'Music';
      case 'calendar_list': return `Check the calendar: ${a.from || ''}${a.to && a.to !== a.from ? ` to ${a.to}` : ''}`;
      case 'calendar_add': return `Add to calendar: “${a.title || ''}”, ${a.start || ''}`;
      case 'calendar_move': return `Move${a.title ? ` “${a.title}”` : ' an event'} to ${a.start || ''}`;
      case 'calendar_delete': return `Delete${a.title ? ` “${a.title}”` : ' an event'} from the calendar`;
      case 'shortcut': return `Run the shortcut “${a.name || ''}”`;
      case 'copy': return `Copy ${String(a.text || '').length > 40 ? 'text' : `“${a.text || ''}”`} to the clipboard`;
      case 'wifi': return `Wi-Fi ${/^(true|1|yes|on)$/i.test(a.on) ? 'on' : 'off'}`;
      case 'dark_mode': return a.mode === 'toggle' ? 'Switch dark mode' : `Dark mode ${a.mode || ''}`;
      case 'lock_screen': return 'Lock the screen';
      case 'dictate': return 'Take a note';
      case 'new_chat': return 'Start a new chat';
      case 'automation': return a.kind === 'mail' ? `Set up a scheduled mail${a.time ? ` at ${a.time}` : ''}` : a.kind === 'digest' ? `Set up a digest${a.time ? ` at ${a.time}` : ''}` : 'Set up an automation';
      case 'browser_open': return `Open ${String(a.url || '').replace(/^https?:\/\//, '').slice(0, 60)} in the browser`;
      case 'browser_read': return 'Read the page';
      case 'screen_read': return 'Look at your screen';
      case 'browser_click': return `Click number ${a.n || '?'}${a.label ? ` (${String(a.label).slice(0, 40)})` : ''}`;
      case 'browser_type': return `Type into number ${a.n || '?'}${a.text != null ? `: “${String(a.text).slice(0, 40)}${String(a.text).length > 40 ? '…' : ''}”` : ''}`;
      case 'browser_select': return `Choose “${String(a.option || '').slice(0, 40)}” in number ${a.n || '?'}`;
      case 'browser_scroll': return /up/i.test(a.direction || '') ? 'Scroll up' : 'Scroll down';
      case 'browser_back': return 'Go back a page';
      case 'git': {
        const p = String(a.path || '').slice(0, 60);
        return { status: 'Check the project', diff: `Read the changes${p ? ` in ${p}` : ''}`, log: `Read the history${p ? ` of ${p}` : ''}`, show: `Read commit ${String(a.ref || 'HEAD').slice(0, 12)}`,
          files: `List the files${p ? ` in ${p}` : ''}`, read: `Read ${p || 'a file'}`, open: `Open ${p || 'a file'} in Work`, search: `Search the code for “${String(a.query || '').slice(0, 40)}”`,
          commit: `Commit: “${String(a.message || '').split(/\n|\\n/)[0].slice(0, 60)}”`, branch: `New branch “${String(a.name || '').slice(0, 40)}”` }[String(a.op || '').toLowerCase()] || 'Git';
      }
      case 'volume': return a.level != null ? `Volume ${a.level}%` : a.mute != null ? (/^(true|1|yes|on)$/i.test(a.mute) ? 'Mute' : 'Unmute') : a.change === 'down' ? 'Volume down' : 'Volume up';
      default: return a.action;
    }
  }

  const ICON = { open_app: '🚀', open_url: '🌐', open_file: '📄', find_file: '🔍', timer: '⏱', remind: '⏰', cancel_timer: '⏱', media: '🎵', volume: '🔊',
    calendar_list: '📅', calendar_add: '📅', calendar_move: '📅', calendar_delete: '📅',
    browser_open: '🧭', browser_read: '🧭', browser_click: '👆', browser_type: '⌨️', browser_select: '🧭', browser_scroll: '🧭', browser_back: '🧭',
    shortcut: '⚡', copy: '📋', wifi: '📶', dark_mode: '🌓', lock_screen: '🔒', dictate: '📝', new_chat: '🆕', device: '📺', automation: '⏰', git: '🌿', screen_read: '👁' };
  const esc = (s) => String(s).replace(/([\\[\]*_`<>])/g, '\\$1');

  // results: what happened to each action, in order (after the answer is done).
  function display(text, { streaming = false, results = null } = {}) {
    let i = 0;
    let out = String(text || '').replace(TAG, (_m, attrs) => {
      const r = results ? results[i++] : null; // one result per tag, usable or not
      const a = toAction(attrs);
      if (!a && !r) return '';
      if (r && r.repeat) return ''; // done once already in this answer: shown there
      const mark = r ? (r.pending ? ' (confirm below)' : r.ok ? ' ✓' : ' ✗') : '';
      const label = r && r.label ? r.label : a ? describe(a) : 'An action';
      return `\n\n*${ICON[(r && r.action) || (a && a.action)] || '⚙️'} ${esc(label)}${mark}*\n\n`;
    });
    if (streaming) out = out.replace(OPEN_END, '').replace(PARTIAL_END, '');
    return out;
  }

  function strip(text) {
    return String(text || '').replace(TAG, ' ').replace(OPEN_END, '').replace(PARTIAL_END, '');
  }

  // What became of the actions in an answer, for the model's next question. Without it
  // the model only sees its own "Opening …" and later says it worked even when it failed.
  function outcomeNote(results) {
    if (!Array.isArray(results) || !results.length) return '';
    const lines = results.filter((r) => !r.repeat).map((r) => {
      const what = r.label || r.action || 'action';
      if (r.pending) return `- ${what}: waiting for the user to confirm`;
      return r.ok ? `- ${what}: done${r.message ? ` (${r.message})` : ''}` : `- ${what}: FAILED (${r.message || 'no reason given'})`;
    });
    if (!lines.length) return '';
    return `[What happened to the computer actions in your previous answer (reported by the app):\n${lines.join('\n')}\nIf one failed, it did not happen: never say it worked.]`;
  }

  // The chat as sent to the model: each question after an answer with actions starts
  // with what became of them. Built the same way every time, so earlier turns stay
  // unchanged and the engine can reuse its cache.
  function forModel(history) {
    return history.map((m, i) => {
      const prev = history[i - 1];
      const note = m.role === 'user' && prev && prev.role === 'assistant' ? outcomeNote(prev.actions) : '';
      return { role: m.role, parts: note ? [{ type: 'text', text: note }, ...m.parts] : m.parts };
    });
  }

  const api = { parse, malformed, findLookup, display, strip, describe, readAttrs, toAction, outcomeNote, forModel, ACTIONS, LOOKUPS, CONFIRM, REQUIRED };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiDoTags = api;
})(typeof self !== 'undefined' ? self : this);
