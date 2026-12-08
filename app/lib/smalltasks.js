'use strict';
// Small tasks that run without Confirm (Settings → Computer actions → "Ask before small tasks",
// off by default): opening an app, a file, a site the user named or a well-known one, a Shortcut
// the user named, setting up a digest.
//
// Only when nothing from outside is in this answer: no web search, no web page, no calendar, no
// attached file or mail. Confirm exists so that an instruction hidden in such content can't make
// Aeva act; without it, the request can only be the user's own. Never without Confirm: calendar
// changes, scheduled mails to other people (main.js asks for those whatever this says), and apps
// that can run commands or change the system.

const RISKY_APPS = /^(terminal|iterm2?|warp|script editor|automator|keychain access|disk utility|console|installer|migration assistant|boot camp assistant|system information|activity monitor|powershell|windows powershell|pwsh|cmd|command prompt|windows terminal|regedit|registry editor|task scheduler|control panel|xterm|konsole|gnome-terminal)(\.app|\.exe)?$/i;

// ctx: { question, outside, siteNamed(url), knownSite(url) }
function runsWithoutConfirm(a, ctx = {}) {
  if (!a || ctx.outside) return false;
  const q = String(ctx.question || '').toLowerCase();
  switch (a.action) {
    case 'open_app': return Boolean(a.name) && !RISKY_APPS.test(String(a.name).trim());
    case 'open_file': return Boolean(a.path);
    case 'shortcut': return Boolean(a.name) && q.includes(String(a.name).toLowerCase());
    case 'open_url': return Boolean(a.url) && Boolean((ctx.siteNamed && ctx.siteNamed(a.url)) || (ctx.knownSite && ctx.knownSite(a.url)));
    case 'automation': return a.kind === 'digest';
    default: return false;
  }
}

module.exports = { runsWithoutConfirm, RISKY_APPS };
