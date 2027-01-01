'use strict';
// "Open it" without a command: a small model sometimes answers "Opening the link for you now."
// and writes no <do> tag, so nothing happens. main.js uses these two checks after an answer
// that carried out no command: if the user asked to open something and a link for it is in
// the conversation, the app offers that link itself (the user still confirms it, as always).

// Asked to open, visit or show a page, a link, or something already in the chat.
const OPEN_VERB = /\b(open|opening|launch|visit|load|pull up|bring up|show me|take me|go to|navigate to)\b/i;
// Words that point at something already in the conversation.
const POINTER = /\b(it|that|this|them|there|link|links|url|page|site|website|webpage|one)\b/i;

function wantsToOpen(question) {
  return OPEN_VERB.test(String(question || ''));
}

// Web addresses in a text, in the order written. Trailing punctuation and markdown
// brackets are not part of the address.
function linksIn(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/https?:\/\/[^\s<>"'`\])]+/gi)) {
    const u = m[0].replace(/[.,;:!?*_]+$/, '');
    try {
      const p = new URL(u);
      if ((p.protocol === 'http:' || p.protocol === 'https:') && !p.username && !p.password) out.push(p.toString());
    } catch { /* not an address */ }
  }
  return out;
}

const STOP = new Set(['open', 'opening', 'launch', 'visit', 'load', 'show', 'take', 'navigate', 'please', 'could', 'would', 'can', 'you',
  'the', 'for', 'and', 'with', 'that', 'this', 'there', 'link', 'page', 'site', 'website', 'webpage', 'url', 'into', 'browser', 'aeva']);

// The link the user means. texts: newest first (this answer, then earlier messages).
// "Open it" / "open the link": the newest link. "Open crunchyroll": the newest link whose
// site has that word in it. Nothing matching: null (no guess).
function pickLink(question, texts) {
  const q = String(question || '');
  if (!wantsToOpen(q)) return null;
  const links = [];
  for (const t of texts) {
    const found = linksIn(t);
    for (let i = found.length - 1; i >= 0; i--) if (!links.includes(found[i])) links.push(found[i]);
  }
  if (!links.length) return null;
  const words = (q.toLowerCase().match(/[a-z0-9-]{4,}/g) || []).filter((w) => !STOP.has(w));
  for (const w of words) {
    const hit = links.find((l) => new URL(l).hostname.toLowerCase().includes(w));
    if (hit) return hit;
  }
  // "Open that app / file / folder" is not about a link.
  if (/\b(app|apps|application|file|files|folder|document)\b/i.test(q)) return null;
  return POINTER.test(q) ? links[0] : null;
}

// A command asked for in so many words ("open Safari", "set a timer", "new chat")...
const ASKS = /\b(open|launch|start|run|show me|bring up|pull up|go to|play|pause|resume|skip|next song|previous song|set|turn|switch|mute|unmute|lock|remind|cancel|copy|volume|louder|quieter|dark mode|light mode|wi-?fi|new chat|clear the chat|start over|take a note|note down)\b/i;
function asksAction(question) {
  return ASKS.test(String(question || ''));
}
// ...and an answer that says it is being done ("Opening Safari. Here it is to confirm").
const CLAIMS = /\b(?:opening|launching|starting|playing|pausing|resuming|skipping|setting|turning|switching|muting|unmuting|locking|cancell?ing|copying|copied|here it is to confirm|timer (?:is )?set|reminder (?:is )?set|i(?:'ve| have) (?:opened|set|started|turned|switched|locked|muted|paused|put|added|cancell?ed)|(?:i'll|i will|let me) (?:open|launch|start|set|play|turn|pull up|bring up))\b|\bgo ahead\.?\s*$/im;
function claimsAction(answer) {
  return CLAIMS.test(String(answer || ''));
}
// An answer that says it is done ("I've set a timer", "Timer set", "Copied to the clipboard."),
// not one that only offers it or says it can't.
const DONE = /\b(?:i(?:'ve| have)(?: just| now| already)? (?:opened|launched|set|started|turned|switched|locked|unlocked|muted|unmuted|paused|resumed|copied|cancell?ed|clicked|typed|filled in)|(?:timer|reminder|alarm)(?: is| has been)?(?: now)? (?:set|started|running|cancell?ed)|(?:is|are|has been|have been) (?:now )?(?:copied|opened|locked|muted|turned (?:on|off)|switched (?:on|off)|set for you)|copied (?:it |that |this |the (?:text|sentence) )?to (?:your|the) clipboard|done[.!]\s*$)/im;
const NOT_DONE = /\b(?:can(?:'t|not)|couldn(?:'t| not)|could not|unable|wasn't|was not|isn't|not (?:able|done|possible)|don't have|no way to)\b/i;
function claimsDone(answer) {
  return String(answer || '').replace(/[\u2018\u2019]/g, "'").split(/(?<=[.!?])\s+|\n+/).some((s) => DONE.test(s) && !NOT_DONE.test(s));
}
// What the app may carry out from a restated answer. Not open_url, open_file or browser commands:
// an address the model restates could be made up (links come from pickLink, which only takes
// addresses already in the conversation). copy only with words that stand in the chat (main.js).
const RESTATABLE = ['open_app', 'timer', 'remind', 'cancel_timer', 'media', 'volume', 'shortcut', 'wifi', 'dark_mode', 'lock_screen', 'copy', 'dictate', 'new_chat', 'device'];

// Web browser apps: with "Open links in Aeva's browser" on, asking for one opens Aeva's own
// browser pane instead (main.js), and "the browser" means that pane.
const BROWSER_APP = /^(safari|google chrome|chrome|chromium|firefox|mozilla firefox|microsoft edge|edge|brave|brave browser|arc|opera|vivaldi|(?:the |a |my |web |internet )?browser|web browser|internet)$/i;
function isBrowserApp(name) {
  return BROWSER_APP.test(String(name || '').trim());
}
// The browser app the user named ("open it in Safari", "launch Chrome"), or ''. Only then is a
// browser app used; otherwise pages open in Aeva's own browser.
// Words that are also ordinary words (edge, opera, arc, brave) count only with "browser" after them.
const NAMED_BROWSER = /\b(safari|google chrome|chrome|chromium|firefox|microsoft edge|edge browser|brave browser|arc browser|opera browser|vivaldi)\b/i;
const BROWSER_NAMES = { safari: 'Safari', 'google chrome': 'Google Chrome', chrome: 'Google Chrome', chromium: 'Chromium', firefox: 'Firefox', 'microsoft edge': 'Microsoft Edge',
  'edge browser': 'Microsoft Edge', 'brave browser': 'Brave Browser', 'arc browser': 'Arc', 'opera browser': 'Opera', vivaldi: 'Vivaldi' };
function namedBrowser(question) {
  const m = String(question || '').match(NAMED_BROWSER);
  return m ? BROWSER_NAMES[m[1].toLowerCase()] : '';
}
// A web address the model restated from "open youtube": only when the site's name is a word
// the user said (so it can't make up an address the user didn't ask for).
function siteNamedIn(url, question) {
  let host = '';
  try { host = new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '').toLowerCase(); } catch { return false; }
  // The site's own name: "youtube" in www.youtube.com, "google" in mail.google.com, "bbc" in
  // www.bbc.co.uk. Not a subdomain ("news" in news.example.org is not that site's name).
  const parts = host.split('.');
  const second = parts.length >= 3 && parts[parts.length - 1].length === 2 && /^(co|com|org|net|gov|ac|edu)$/.test(parts[parts.length - 2]);
  const name = parts[parts.length - (second ? 3 : 2)] || '';
  const q = String(question || '').toLowerCase().replace(/[^a-z0-9.\s-]/g, ' ');
  return name.length >= 3 && new RegExp(`\\b${name.replace(/[-]/g, '[- ]?')}\\b`).test(q);
}

module.exports = { wantsToOpen, linksIn, pickLink, asksAction, claimsAction, claimsDone, RESTATABLE, isBrowserApp, siteNamedIn, namedBrowser };
