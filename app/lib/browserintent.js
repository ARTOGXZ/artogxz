'use strict';
// Aeva and her browser pane working together (main.js uses these):
//   - refersToPage(): the question is about the page shown ("summarize this", "click the first
//     video", "what's this site?"), so the app reads the page first and the model answers
//     from it, instead of hoping a small model writes browser_read itself.
//   - siteSearch(): "play lofi on YouTube", "search Amazon for a desk lamp": the address of that
//     site's search results, built by the app from the user's own words. The model is told it,
//     and it opens without a Confirm (nothing in it came from a page or the model).

// About the page on screen. Only used while the pane is open.
const PAGE_REF = new RegExp([
  '\\b(this|that|the|current|open) (page|site|website|web ?page|tab|article|story|post|video|product|item|listing|recipe|form|result|results|link|links|button|menu|search results)\\b',
  '\\b(on|in|from) (the |this )?(page|browser|tab|site|screen)\\b',
  '\\b(what am i (looking at|seeing)|what\'?s (this|on (the |my )?screen|on (the |this )?page)|where am i)\\b',
  '\\b(summari[sz]e|tl;?dr|read (it|this|out)|explain (this|it)|translate (this|it))\\b',
  '\\b(click|tap|press|select|choose|pick|open|play|watch) (the )?(first|second|third|fourth|fifth|last|top|next|\\d+(st|nd|rd|th)) ',
  '\\b(click|tap|press|scroll|go back|fill (in|out)|type (in|into)|sign in|log in|add (it |this )?to (the )?cart|subscribe|like (it|this))\\b',
  '\\b(it|this) (says|shows|costs|is about)\\b',
].join('|'), 'i');

function refersToPage(question) {
  return PAGE_REF.test(String(question || ''));
}

// Sites whose search can be reached by address. {q} is the user's words, encoded.
const SITES = [
  { names: ['youtube', 'you tube'], url: 'https://www.youtube.com/results?search_query={q}' },
  { names: ['amazon'], url: 'https://www.amazon.in/s?k={q}' },
  { names: ['flipkart'], url: 'https://www.flipkart.com/search?q={q}' },
  { names: ['wikipedia', 'wiki'], url: 'https://en.wikipedia.org/w/index.php?search={q}' },
  { names: ['google maps', 'maps'], url: 'https://www.google.com/maps/search/{q}' },
  { names: ['github'], url: 'https://github.com/search?q={q}' },
  { names: ['reddit'], url: 'https://www.reddit.com/search/?q={q}' },
  { names: ['spotify'], url: 'https://open.spotify.com/search/{q}' },
  { names: ['google'], url: 'https://www.google.com/search?q={q}' },
  { names: ['duckduckgo', 'the web', 'the internet', 'the browser'], url: 'https://duckduckgo.com/?q={q}' },
];
const NAMES = SITES.flatMap((s) => s.names).sort((a, b) => b.length - a.length).map((n) => n.replace(/ /g, '\\s+')).join('|');
const VERB = '(?:search(?: for)?|look up|look for|find|play|show me|watch|open|pull up|put on)';
const PATTERNS = [
  // "play lofi beats on youtube", "search for a desk lamp on amazon"
  new RegExp(`\\b${VERB}\\s+(.+?)\\s+(?:on|in|at|using|with)\\s+(${NAMES})\\b`, 'i'),
  // "search youtube for lofi beats", "look up amazon for a desk lamp"
  new RegExp(`\\b(?:search|look up|check)\\s+(${NAMES})\\s+for\\s+(.+)$`, 'i'),
  // "youtube lofi beats" said on its own is too vague: not matched.
];

// { site, query, url } or null.
function siteSearch(question) {
  const q = String(question || '').replace(/^\s*(hey |ok |okay )?(aeva|eva)[,!.]?\s+/i, '').trim().replace(/[.?!]+$/, '');
  for (let i = 0; i < PATTERNS.length; i++) {
    const m = q.match(PATTERNS[i]);
    if (!m) continue;
    const [what, name] = i === 0 ? [m[1], m[2]] : [m[2], m[1]];
    const query = what.replace(/^(for|some|a video of|the video|videos of|songs by|music by)\s+/i, (x) => (/songs by|music by/i.test(x) ? x : '')).replace(/\s+/g, ' ').trim();
    if (!query || query.length > 120 || /^(it|this|that|them)$/i.test(query)) return null;
    const site = SITES.find((s) => s.names.some((n) => n.replace(/ /g, '') === name.toLowerCase().replace(/\s+/g, '')));
    if (!site) return null;
    const enc = /\/search\/\{q\}$|\/maps\/search\/\{q\}$/.test(site.url) ? encodeURIComponent(query) : encodeURIComponent(query).replace(/%20/g, '+');
    const play = /^\s*(play|watch|put on)\b/i.test(q.slice(q.search(new RegExp(VERB, 'i'))));
    return { site: site.names[0], query, url: site.url.replace('{q}', enc), play };
  }
  return null;
}

// The same address (ignoring "www." and a trailing slash).
function sameAddress(a, b) {
  const n = (u) => { try { const x = new URL(u); return `${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/$/, '')}${x.search}`; } catch { return String(u || ''); } };
  return Boolean(a && b) && n(a) === n(b);
}

module.exports = { refersToPage, siteSearch, sameAddress, SITES };
