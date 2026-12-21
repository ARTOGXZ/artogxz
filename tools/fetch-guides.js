// Downloads official guides as text (Markdown) for Aeva's public guides folder.
// node tools/fetch-guides.js <site> <outDir>   (then copy outDir into Aeva System/data/library/guides)
// Downloads into the system's temp folder first.   site: blender | houdini | androidxr | apple | hig
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const { htmlToText } = require('../app/lib/mime');
const [site, OUT] = process.argv.slice(2);
const RAW = path.join(require('os').tmpdir(), 'aeva-guides-raw'); fs.mkdirSync(RAW, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
const TODAY = new Date().toISOString().slice(0, 10);
const UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) offline-guides', Accept: 'text/html,application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fetched = 0;
async function get(url, json = false) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      fetched++;
      return json ? r.json() : r.text();
    } catch (e) { if (i === 2) { console.log(`skip ${url}: ${e.message}`); return null; } await sleep(1500); }
  }
}
function md(html) {
  const s = String(html)
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (m, c) => `\n\`\`\`\n${c.replace(/<[^>]+>/g, '')}\n\`\`\`\n`)
    .replace(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (m, n, t) => `\n${'#'.repeat(Number(n) + 1)} ${t.replace(/<[^>]+>/g, '').trim()}\n`)
    .replace(/<a\b[^>]*class="headerlink"[^>]*>[\s\S]*?<\/a>/gi, '')
    .replace(/<img\b[^>]*>/gi, '').replace(/<(nav|footer|header|button|svg|figure)\b[\s\S]*?<\/\1>/gi, ' ');
  return htmlToText(s).replace(/¶/g, '').replace(/\n{3,}/g, '\n\n').trim();
}
// Pages -> files of at most ~400 KB each, named "<prefix> - <group>[ (n)].md".
function write(prefix, groups, source) {
  let files = 0; let bytes = 0;
  for (const [group, pages] of Object.entries(groups)) {
    let part = 1; let buf = '';
    const flush = () => {
      if (!buf.trim()) return;
      const name = `${prefix} - ${group}${part > 1 || buf.length >= 400000 ? ` (${part})` : ''}.md`.replace(/[\/:*?"<>|]/g, '-');
      const text = `# ${prefix} - ${group}\n\n_Official documentation from ${source}, downloaded ${TODAY}. Text only._\n\n${buf}`;
      fs.writeFileSync(path.join(OUT, name), text); files++; bytes += text.length; part++; buf = '';
    };
    for (const p of pages) {
      const block = `## ${p.title}\n\n_Source: ${p.url}_\n\n${p.text}\n\n`;
      if (buf.length + block.length > 400000) flush();
      buf += block;
    }
    flush();
  }
  console.log(`${prefix}: ${files} files, ${(bytes / 1e6).toFixed(1)} MB of text, ${fetched} downloads`);
}
async function crawl(starts, { allow, content, max, depth = 3, title }) {
  const seen = new Set(); const pages = []; let queue = starts.map((u) => [u, 0]);
  while (queue.length && pages.length < max) {
    const batch = queue.splice(0, 3);
    await Promise.all(batch.map(async ([url, d]) => {
      if (seen.has(url)) return; seen.add(url);
      const html = await get(url); if (!html) return;
      const body = content(html);
      const t = (title(html) || url).replace(/\s+/g, ' ').trim();
      if (body) { const text = md(body); if (text.length > 200) pages.push({ url, title: t, text }); }
      if (d < depth) for (const m of html.matchAll(/href="([^"#?]+)"/g)) {
        let u; try { u = new URL(m[1], url).toString(); } catch { continue; }
        if (allow(u) && !seen.has(u)) queue.push([u, d + 1]);
      }
    }));
    await sleep(300);
  }
  return pages;
}
const between = (html, startRe, endRe) => { const i = html.search(startRe); if (i < 0) return ''; const rest = html.slice(i); const j = rest.search(endRe); return j > 0 ? rest.slice(0, j) : rest; };
const titleTag = (html) => ((html.match(/<title>([^<]*)/) || [])[1] || '').replace(/&nbsp;|&#160;/g, ' ').replace(/\s*[|—–-]\s*(Android Developers|Blender.*Manual|SideFX|Houdini.*)$/i, '').replace(/&amp;/g, '&');

(async () => {
  if (site === 'blender') {
    const zip = path.join(RAW, 'blender_manual_html.zip');
    if (!fs.existsSync(zip)) execFileSync('curl', ['-sSL', '--max-time', '1800', '-A', UA['User-Agent'], '-o', zip, 'https://docs.blender.org/manual/en/latest/blender_manual_html.zip']);
    const dir = path.join(RAW, 'blender'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
    execFileSync('unzip', ['-q', zip, '*.html', '-d', dir]);
    const files = execFileSync('find', [dir, '-type', 'f', '-name', '*.html']).toString().trim().split('\n').sort();
    const root = files.map((f) => path.dirname(f)).sort((a, b) => a.length - b.length)[0];
    const groups = {};
    for (const f of files) {
      const rel = path.relative(root, f);
      if (/^(_static|_sources|genindex|search|glossary\/index)/.test(rel) && !/glossary/.test(rel)) continue;
      const html = fs.readFileSync(f, 'utf8');
      const body = between(html, /<article\b[^>]*role="main"|<div\b[^>]*itemprop="articleBody"|<div\b[^>]*role="main"/, /<\/article>|<footer/);
      const text = body ? md(body) : '';
      if (text.length < 200) continue;
      const group = rel.includes('/') ? rel.split('/')[0].replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : 'Introduction';
      (groups[group] = groups[group] || []).push({ url: `https://docs.blender.org/manual/en/latest/${rel}`, title: titleTag(html), text });
    }
    write('Blender 5.3 Manual', groups, 'docs.blender.org/manual');
  }
  if (site === 'houdini') {
    const base = 'https://www.sidefx.com/docs/houdini/';
    const sections = ['news/22', 'basics', 'model', 'anim', 'character', 'assets', 'network', 'shelf', 'render', 'solaris', 'copernicus', 'pyro', 'fluid', 'destruction', 'grains', 'vellum', 'mpm', 'crowds', 'fur', 'feathers', 'heightfields', 'io', 'ml', 'dyno', 'dopparticles', 'ocean', 'muscles', 'copy', 'tops', 'vex', 'props', 'unreal', 'help'];
    const groups = {};
    for (const s of sections) {
      const prefix = `${base}${s}/`;
      const pages = await crawl([`${prefix}index.html`], { allow: (u) => u.startsWith(prefix) && u.endsWith('.html'), content: (h) => between(h, /<main\b/, /<\/main>/), title: titleTag, max: s === 'news/22' ? 60 : 40, depth: 2 });
      if (pages.length) groups[s === 'news/22' ? "What's new in Houdini 22" : s.replace(/^\w/, (c) => c.toUpperCase())] = pages;
      console.log(`houdini ${s}: ${pages.length} pages`);
    }
    write('Houdini 22', groups, 'sidefx.com/docs/houdini');
  }
  if (site === 'androidxr') {
    const pages = await crawl(['https://developer.android.com/develop/xr', 'https://developer.android.com/design/ui/xr'], {
      allow: (u) => /^https:\/\/developer\.android\.com\/(develop\/xr|design\/ui\/xr)(\/|$)/.test(u) && !/\/reference\//.test(u),
      content: (h) => between(h, /<div class="devsite-article-body/, /<devsite-content-footer|<\/article>/), title: titleTag, max: 400, depth: 5 });
    const groups = {};
    for (const p of pages) { const g = p.url.includes('/design/') ? 'Design' : (p.url.split('/develop/xr/')[1] || 'Overview').split('/')[0].replace(/-/g, ' '); (groups[g.replace(/^\w/, (c) => c.toUpperCase())] = groups[g.replace(/^\w/, (c) => c.toUpperCase())] || []).push(p); }
    write('Android XR', groups, 'developer.android.com/develop/xr');
  }
  if (site === 'apple' || site === 'hig') {
    const API = 'https://developer.apple.com/tutorials/data';
    const inline = (xs, refs) => (xs || []).map((x) => x.type === 'text' ? x.text : x.type === 'codeVoice' ? `\`${x.code}\`` : x.type === 'reference' ? ((refs[x.identifier] || {}).title || '') : x.inlineContent ? inline(x.inlineContent, refs) : '').join('');
    const block = (b, refs) => {
      if (!b) return '';
      switch (b.type) {
        case 'heading': return `\n${'#'.repeat(Math.min(5, (b.level || 2) + 1))} ${b.text}\n`;
        case 'paragraph': return inline(b.inlineContent, refs);
        case 'codeListing': return `\`\`\`\n${(b.code || []).join('\n')}\n\`\`\``;
        case 'unorderedList': case 'orderedList': return (b.items || []).map((it, i) => `${b.type === 'orderedList' ? `${i + 1}.` : '-'} ${(it.content || []).map((c) => block(c, refs)).join(' ')}`).join('\n');
        case 'aside': return `> ${b.name || b.style || 'Note'}: ${(b.content || []).map((c) => block(c, refs)).join(' ')}`;
        case 'table': return (b.rows || []).map((r) => r.map((cell) => cell.map((c) => block(c, refs)).join(' ')).join(' | ')).join('\n');
        case 'termList': return (b.items || []).map((it) => `- ${inline(it.term.inlineContent, refs)}: ${(it.definition.content || []).map((c) => block(c, refs)).join(' ')}`).join('\n');
        default: return b.content ? b.content.map((c) => block(c, refs)).join('\n\n') : b.inlineContent ? inline(b.inlineContent, refs) : '';
      }
    };
    const keep = (url) => /^\/(documentation\/(visionos|realitykit|arkit|compositorservices|spatial)|design\/human-interface-guidelines\/)/i.test(url);
    const seen = new Set(); const groups = {}; let n = 0;
    const hig = site === 'hig'; // all of Apple's Human Interface Guidelines
    let queue = hig ? [['/design/human-interface-guidelines', 0]] : [['/documentation/visionos', 0], ['/design/human-interface-guidelines/designing-for-visionos', 0], ['/documentation/visionos-release-notes', 1]];
    while (queue.length && n < (hig ? 500 : 320)) {
      const batch = queue.splice(0, 3);
      await Promise.all(batch.map(async ([u, d]) => {
        const key = u.toLowerCase(); if (seen.has(key)) return; seen.add(key);
        const j = await get(`${API}${u.toLowerCase()}.json`, true); if (!j) return;
        const refs = j.references || {};
        const role = (j.metadata || {}).role || j.kind;
        if (role !== 'symbol' && j.kind !== 'symbol') {
          const text = [inline(j.abstract, refs), ...(j.primaryContentSections || []).map((s) => (s.content || []).map((c) => block(c, refs)).join('\n\n'))].join('\n\n').trim();
          if (text.length > 150) {
            n++;
            const sec = hig && (((j.hierarchy || {}).paths || [[]])[0] || []).map((x) => String(x).split('/human-interface-guidelines/')[1]).filter(Boolean)[0];
            const g = hig ? (sec || u.split('/')[3] || 'Overview').replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : u.startsWith('/design/') ? 'Human Interface Guidelines' : u.includes('release-notes') ? 'Release notes' : u.split('/')[2] === 'visionos' ? 'visionOS' : u.split('/')[2].replace(/^\w/, (c) => c.toUpperCase());
            (groups[g] = groups[g] || []).push({ url: `https://developer.apple.com${u}`, title: (j.metadata || {}).title || u, text });
          }
        }
        if (hig) { for (const r of Object.values(refs)) if (r.url && r.url.startsWith('/design/human-interface-guidelines/') && r.kind !== 'symbol' && d < 4) queue.push([r.url, d + 1]); } else if (d < 2) for (const sec of [...(j.topicSections || []), ...(j.seeAlsoSections || [])]) for (const id of sec.identifiers || []) {
          const r = refs[id]; if (!r || !r.url || r.kind === 'symbol' || r.role === 'symbol') continue;
          if (keep(r.url) && !(u.startsWith('/design/') && d >= 1)) queue.push([r.url, d + 1]);
        }
        if (!hig && u.startsWith('/design/') && d === 0) for (const r of Object.values(refs)) if (r.url && r.url.startsWith('/design/human-interface-guidelines/') && r.kind !== 'symbol') queue.push([r.url, d + 1]);
      }));
      await sleep(300);
    }
    if (hig) { write('Apple Human Interface Guidelines', groups, 'developer.apple.com/design/human-interface-guidelines'); return; }
    write('Apple visionOS', groups, 'developer.apple.com (visionOS documentation and Human Interface Guidelines)');
  }
})().catch((e) => { console.error(e); process.exit(1); });
