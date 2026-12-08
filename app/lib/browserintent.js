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

// Places: "where is ARN Residency", "directions to the airport", "show Indiranagar on the map".
// Asking the way (directions, "on the map") is about a place whatever follows. "Where is X" is
// only when X can be a place: not "my …", Aeva's own things (a digest, a reminder, the
// answer), news or anything with a day in it ("the digest of today").
const PLACE_STRONG = [
  /\b(?:directions to|how (?:do|can) i get to|navigate to|take me to|route to)\s+(.+)$/i,
  /\bshow (?:me )?(.+?) on (?:the |a )?map\b/i,
  /\bfind (.+?) on (?:the |a )?map\b/i,
];
const PLACE_WEAK = [/\b(?:where is|where's|wheres|location of|locate)\s+(.+)$/i];
const PLACE = [...PLACE_STRONG, ...PLACE_WEAK];
function notPlaceWeak(q) {
  return notPlace(q) || /\b(my|your|our|aeva'?s?|digests?|summary|summaries|brief|briefing|report|news|updates?|reminders?|timers?|alarms?|notes?|chats?|conversation|automations?|routines?|lists?|answers?|results?|links?|articles?|papers?|videos?|songs?|music|playlist|messages?|texts?|drafts?|today|todays|tonight|yesterday|tomorrow|this (?:morning|week|month)|the (?:problem|issue|error|bug|mistake|difference|catch|point|logic)|it|this|that)\b/i.test(String(q || ''));
}
const MAPS = 'https://www.google.com/maps/search/{q}';
// "Where is my tax document / the settings button": a file or something on screen, not a place.
function notPlace(q) {
  return /\b(file|files|document|folder|pdf|photo|picture|screenshot|e-?mail|mail|setting|settings|button|option|menu|tab|page|icon|app|password|download|phone|keys|charger)s?\b/i.test(String(q || ''));
}

// { site, query, url, play } or null.
function siteSearch(question) {
  const q = String(question || '').replace(/^\s*(hey |ok |okay )?(aeva|eva)[,!.]?\s+/i, '').trim().replace(/[.?!]+$/, '');
  for (const re of PLACE) {
    if (PLACE_WEAK.includes(re) ? notPlaceWeak(q) : notPlace(q)) continue;
    const m = q.match(re);
    if (!m) continue;
    const place = m[1].replace(/^(the )?(location|address) of /i, '').replace(/\s+(please|for me|now)$/i, '').trim();
    if (!place || place.length > 100 || /^(it|this|that|here|there|me|you)$/i.test(place)) break;
    return { site: 'google maps', query: place, url: MAPS.replace('{q}', encodeURIComponent(place)), play: false };
  }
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

// Well-known sites: opening them (without an address hidden in the query) carries nothing to a
// stranger, so Aeva opens them in her browser without a Confirm. Hosts, without "www.".
const KNOWN = new Set(['google.com', 'maps.google.com', 'mail.google.com', 'news.google.com', 'duckduckgo.com', 'html.duckduckgo.com', 'youtube.com', 'm.youtube.com', 'music.youtube.com',
  'amazon.in', 'amazon.com', 'flipkart.com', 'github.com', 'reddit.com', 'open.spotify.com', 'gmail.com', 'bing.com', 'wikipedia.org', 'en.wikipedia.org', 'en.m.wikipedia.org',
  'maps.apple.com', 'openstreetmap.org', 'netflix.com', 'primevideo.com', 'hotstar.com', 'swiggy.com', 'zomato.com', 'makemytrip.com', 'irctc.co.in', 'linkedin.com', 'x.com', 'instagram.com']);
function isKnownSite(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  if (!KNOWN.has(host) && !/^[a-z]{2,3}(\.m)?\.wikipedia\.org$/.test(host)) return false;
  // Not a redirect onward ("?url=https://elsewhere"): that could carry something to a stranger.
  const rest = decodeURIComponent(`${u.pathname}${u.search}${u.hash}`.replace(/\+/g, ' '));
  if (/(https?:|\/\/|%2f%2f)/i.test(rest.replace(/^\/+/, '')) || /[?&](url|u|q_url|redirect|redirect_uri|continue|next|dest|target)=/i.test(u.search)) return false;
  return true;
}
// The searchable site the pane is on, for the model ("search Maps there"), or null.
function siteOf(url) {
  let host = '';
  try { const u = new URL(url); host = `${u.hostname.replace(/^www\./, '')}${u.pathname.startsWith('/maps') ? '/maps' : ''}`; } catch { return null; }
  const hit = SITES.concat([{ names: ['google maps'], url: MAPS }]).find((s) => {
    try { const t = new URL(s.url.replace('{q}', 'x')); return `${t.hostname.replace(/^www\./, '')}${t.pathname.startsWith('/maps') ? '/maps' : ''}` === host; } catch { return false; }
  });
  return hit ? { site: hit.names[0], template: hit.url } : null;
}
function placeQuestion(question) {
  const q = String(question || '');
  if (notPlace(q)) return false;
  if (/\b(directions?|route|map|near me|nearby|how far|distance|address of)\b/i.test(q)) return true;
  return /\b(where|location|address)\b/i.test(q) && !notPlaceWeak(q);
}

// The same address (ignoring "www." and a trailing slash).
function sameAddress(a, b) {
  const n = (u) => { try { const x = new URL(u); return `${x.hostname.replace(/^www\./, '')}${x.pathname.replace(/\/$/, '')}${x.search}`; } catch { return String(u || ''); } };
  return Boolean(a && b) && n(a) === n(b);
}

// An "app" that is really a website ("open the app YouTube"): small models write open_app for a
// site. Only names with no app on a Mac or PC (Spotify, WhatsApp, Slack... have one: those stay
// apps). Returns its https address, or ''.
const WEB_APPS = {
  youtube: 'https://www.youtube.com', 'youtube music': 'https://music.youtube.com', gmail: 'https://mail.google.com',
  google: 'https://www.google.com', 'google maps': 'https://maps.google.com', 'google drive': 'https://drive.google.com',
  'google docs': 'https://docs.google.com', 'google sheets': 'https://sheets.google.com', 'google calendar': 'https://calendar.google.com',
  'google news': 'https://news.google.com', wikipedia: 'https://www.wikipedia.org', amazon: 'https://www.amazon.in', flipkart: 'https://www.flipkart.com',
  reddit: 'https://www.reddit.com', github: 'https://github.com', netflix: 'https://www.netflix.com', 'prime video': 'https://www.primevideo.com',
  hotstar: 'https://www.hotstar.com', 'jiohotstar': 'https://www.hotstar.com', instagram: 'https://www.instagram.com', facebook: 'https://www.facebook.com',
  linkedin: 'https://www.linkedin.com', twitter: 'https://x.com', chatgpt: 'https://chatgpt.com', duckduckgo: 'https://duckduckgo.com',
  'whatsapp web': 'https://web.whatsapp.com', 'google meet': 'https://meet.google.com', pinterest: 'https://www.pinterest.com',
};
function websiteForApp(name) {
  const n = String(name || '').toLowerCase().replace(/\.(com|in|org)$/, '').replace(/\b(app|website|site)\b/g, '').replace(/\s+/g, ' ').trim();
  return WEB_APPS[n] || '';
}

module.exports = { websiteForApp, refersToPage, siteSearch, sameAddress, isKnownSite, siteOf, placeQuestion, SITES };
