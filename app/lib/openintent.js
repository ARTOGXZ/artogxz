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

module.exports = { wantsToOpen, linksIn, pickLink };
