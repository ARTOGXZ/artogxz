'use strict';
// New research papers on a topic, from arXiv's public API (export.arxiv.org), newest first.
// Used by digest automations (lib/automations.js). Only the topic words are sent.

const API = 'https://export.arxiv.org/api/query';

const decode = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();
const tag = (xml, name) => { const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? decode(m[1]) : ''; };

// The Atom feed -> [{ title, summary, url, published, authors }].
function parse(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const id = tag(e, 'id');
    const url = /^https?:\/\/arxiv\.org\/abs\//.test(id) ? id.replace(/^http:/, 'https:') : '';
    if (!url) continue;
    out.push({
      title: tag(e, 'title').slice(0, 300),
      summary: tag(e, 'summary').slice(0, 1200),
      url,
      published: tag(e, 'published').slice(0, 10),
      authors: [...e.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((a) => decode(a[1])).slice(0, 4),
    });
  }
  return out;
}

// fetchFn: the guarded fetch ('research'). Returns the newest papers whose title or abstract has the words.
async function search(topic, { fetchFn, max = 5, api = API, signal } = {}) {
  const words = String(topic || '').replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((w) => w.length > 1).slice(0, 8);
  if (!words.length) return [];
  const q = words.map((w) => `all:${w}`).join('+AND+');
  const res = await fetchFn(`${api}?search_query=${q}&sortBy=submittedDate&sortOrder=descending&max_results=${Math.min(10, max)}`, { signal });
  if (!res.ok) throw new Error(`arXiv answered ${res.status}`);
  return parse(await res.text()).slice(0, max);
}

module.exports = { search, parse, API };
