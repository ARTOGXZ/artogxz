'use strict';
// Headlines for the morning summary: local (the city Aeva knows for the weather, or the country)
// and world. From Google News' public RSS feeds: no account or key, and nothing about the user
// is sent except the place and language in the feed's address. Fetched through the network guard
// (purpose "news"), through Tor when Hide my IP is on. Kept in memory for 30 minutes.
//
// fetchFn(url) -> a fetch Response (main.js: guard.fetcher('news', privateTransport)).

const TTL = 30 * 60 * 1000;
const HOST = 'https://news.google.com';

// Language and region for the feed from a country code ("IN" -> en-IN, IN, IN:en). English only.
function edition(countryCode) {
  const cc = /^[A-Z]{2}$/i.test(String(countryCode || '')) ? String(countryCode).toUpperCase() : 'US';
  return { hl: `en-${cc}`, gl: cc, ceid: `${cc}:en` };
}

function feedUrls({ city = '', countryCode = '' } = {}, host = HOST) {
  const e = edition(countryCode);
  const q = (o) => new URLSearchParams(o).toString();
  return {
    // Local: news about the city when one is known, else the country's top stories.
    local: city
      ? `${host}/rss/search?${q({ q: `${city} when:1d`, ...e })}`
      : `${host}/rss?${q(e)}`,
    world: `${host}/rss/headlines/section/topic/WORLD?${q(e)}`,
  };
}

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, '&')
  .replace(/<[^>]*>/g, '')
  .replace(/\s+/g, ' ')
  .trim();

// RSS text -> [{ title, source, url, at }], newest first, at most `max`. Only https links.
function parseRss(xml, max = 8) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const item = m[1];
    const tag = (name) => { const t = item.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i')); return t ? decode(t[1]) : ''; };
    let title = tag('title');
    const source = tag('source');
    const url = tag('link');
    if (!title || !/^https:\/\//i.test(url)) continue;
    // Google News titles end with " - Source": shown separately.
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const at = Date.parse(tag('pubDate'));
    out.push({ title: title.slice(0, 220), source: source.slice(0, 80), url, at: Number.isFinite(at) ? new Date(at).toISOString() : null });
  }
  out.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  return out.slice(0, max);
}

class News {
  constructor({ fetchFn, now = () => Date.now(), log = () => {}, host = HOST }) {
    Object.assign(this, { fetchFn, now, log, host });
    this.cache = null; // { key, at, local, world }
  }

  // place: { city, countryCode, label }. force: fetch again even if the last is recent.
  async get(place = {}, { force = false } = {}) {
    const key = `${place.city || ''}|${place.countryCode || ''}`;
    if (!force && this.cache && this.cache.key === key && this.now() - this.cache.at < TTL) return this.cache;
    const urls = feedUrls(place, this.host);
    const read = async (url) => {
      const res = await this.fetchFn(url);
      if (!res.ok) throw new Error(`the news service answered ${res.status}`);
      return parseRss(await res.text());
    };
    const [local, world] = await Promise.allSettled([read(urls.local), read(urls.world)]);
    const errors = [local, world].filter((r) => r.status === 'rejected').map((r) => r.reason.message);
    if (errors.length === 2) throw new Error(errors[0]);
    this.cache = {
      key, at: this.now(),
      localLabel: place.label || place.city || 'Your country',
      local: local.status === 'fulfilled' ? local.value : [],
      world: world.status === 'fulfilled' ? world.value : [],
      error: errors[0] || '',
    };
    this.log(`[news] ${this.cache.local.length} local and ${this.cache.world.length} world headlines`);
    return this.cache;
  }
}

module.exports = { News, parseRss, feedUrls, edition, TTL };
