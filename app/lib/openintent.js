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
const ASKS = /\b(open|launch|start|run|play|pause|resume|skip|next song|previous song|set|turn|switch|mute|unmute|lock|remind|cancel|volume|louder|quieter|dark mode|light mode|wi-?fi|new chat|clear the chat|start over|take a note|note down)\b/i;
function asksAction(question) {
  return ASKS.test(String(question || ''));
}
// ...and an answer that says it is being done ("Opening Safari. Here it is to confirm").
const CLAIMS = /\b(?:opening|launching|starting|playing|pausing|resuming|skipping|setting|turning|switching|muting|unmuting|locking|cancell?ing|here it is to confirm|timer (?:is )?set|reminder (?:is )?set|i(?:'ve| have) (?:opened|set|started|turned|switched|locked|muted|paused))\b|\bgo ahead\.?\s*$/im;
function claimsAction(answer) {
  return CLAIMS.test(String(answer || ''));
}
// What the app may carry out from a restated answer. Not open_url, open_file, browser commands or copy:
// an address or a text the model restates could be made up (links come from pickLink, which
// only takes addresses already in the conversation).
const RESTATABLE = ['open_app', 'timer', 'remind', 'cancel_timer', 'media', 'volume', 'shortcut', 'wifi', 'dark_mode', 'lock_screen', 'dictate', 'new_chat', 'device'];

module.exports = { wantsToOpen, linksIn, pickLink, asksAction, claimsAction, RESTATABLE };
