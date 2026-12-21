'use strict';
// App screens drawn to Apple's Human Interface Guidelines. The model is poor at placing shapes by
// coordinates, so for a screen it writes what is on it, one part per line, and this draws it with
// the right sizes: real screen sizes in points, the status bar and home indicator, 16-point margins,
// the iOS type sizes, 50-point fields and buttons (above the 44-point minimum), grouped inset
// fields and lists, one accent color, light or dark.
//
//   device: iphone            (iphone | ipad | mac | web)
//   appearance: light         (light | dark)
//   accent: #C2410C
//   nav: Orders               (a navigation bar title; "back: Menu" adds a back button)
//   logo: TB                  (the app's mark: a rounded square with these letters)
//   title: Welcome back       (large title)
//   subtitle: Sign in to order fresh bakes
//   field: Phone number       (fields next to each other form one group; "Label | placeholder")
//   secure: Password
//   button: Sign In           (filled, accent)    button2: Create account (tinted)
//   apple: Sign in with Apple (black button)     link: Forgot password?
//   heading: Today            row: Croissant | ₹60   toggle: Notifications | on
//   text: a paragraph         note: small grey text   divider: or   spacer: 24
//   image: Fresh bread        search: Search cakes
//   tabs: Home, Menu, *Orders, Profile   (the starred tab is the one shown)
//
// render(spec) -> { svg, width, height, unknown: [lines not understood] }. Works in the window
// (window.PaiScreens) and in Node (tests).
(function (root) {
  const DEVICES = {
    iphone: { w: 393, h: 852, m: 16, status: 54, home: 34, col: 393 },
    ipad: { w: 820, h: 1180, m: 20, status: 24, home: 20, col: 540 },
    mac: { w: 1280, h: 800, m: 20, status: 28, home: 0, col: 480 },
    web: { w: 1440, h: 1400, m: 24, status: 0, home: 0, col: 1120 },
  };
  const LIGHT = { bg: '#FFFFFF', grouped: '#F2F2F7', card: '#FFFFFF', label: '#000000', secondary: '#6C6C70', placeholder: '#A3A3A8', separator: '#C6C6C8', fill: '#E5E5EA', bar: '#F9F9F9' };
  const DARK = { bg: '#000000', grouped: '#000000', card: '#1C1C1E', label: '#FFFFFF', secondary: '#98989F', placeholder: '#6B6B70', separator: '#38383A', fill: '#2C2C2E', bar: '#121212' };
  const FONT = 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  const KINDS = ['device', 'appearance', 'accent', 'nav', 'back', 'logo', 'title', 'subtitle', 'heading', 'field', 'secure', 'search', 'button', 'button2', 'apple', 'link', 'text', 'note', 'row', 'toggle', 'divider', 'spacer', 'image', 'tabs',
    'hero', 'section', 'card', 'gallery', 'footer'];
  // Names a model uses for the same parts.
  const ALIAS = { header: 'nav', navbar: 'nav', navigation: 'nav', menu: 'nav', h1: 'title', headline: 'title', name: 'title', tagline: 'subtitle', h2: 'heading', h3: 'heading', label: 'heading',
    input: 'field', email: 'field', phone: 'field', password: 'secure', cta: 'button', primary: 'button', secondary: 'button2', 'sign in with apple': 'apple',
    paragraph: 'text', body: 'text', description: 'text', caption: 'note', small: 'note', terms: 'note', photo: 'image', picture: 'image', banner: 'hero', feature: 'card', item: 'card', listing: 'card',
    room: 'card', review: 'card', price: 'row', amenity: 'row', images: 'gallery', photos: 'gallery', tabbar: 'tabs', 'tab bar': 'tabs', copyright: 'footer', space: 'spacer', separator: 'divider', toggleon: 'toggle' };
  const FORMAT = 'A screen description, one part per line as "kind: text": device: iphone|ipad|mac|web; appearance: light|dark; accent: #hex (one accent color); '
    + 'nav: title of a navigation bar (back: label adds a back button); logo: 1 to 3 letters (the app\'s mark); title: large title; subtitle: one line under it; '
    + 'field: Label | placeholder and secure: Password (fields next to each other form one group); search: placeholder; button: main action (filled); button2: second action (tinted); '
    + 'apple: Sign in with Apple; link: small text action; heading: a section title; row: Label | value (rows next to each other form a list); toggle: Label | on|off; '
    + 'text: a paragraph; note: small grey text; image: what the picture shows; divider: a word such as or; spacer: points; tabs: the tab names, commas between, the current one starred. '
    + 'Web and landing pages: hero: Big headline | one line under it | button text (a picture with the headline on it); section: a section title; card: Title | one line | detail (cards next to each other sit side by side on a wide page); '
    + 'gallery: what the pictures show (three in a row); footer: small text at the bottom. Write your own words for the user\'s app, never these examples. '
    + 'Parts are drawn top to bottom in that order, with Apple\'s sizes and spacing; write nothing else.';

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const hex = (c, fallback) => (/^#[0-9a-f]{6}$/i.test(String(c || '').trim()) ? String(c).trim().toUpperCase() : /^#[0-9a-f]{3}$/i.test(String(c || '').trim()) ? `#${String(c).trim().slice(1).split('').map((x) => x + x).join('')}`.toUpperCase() : fallback);
  // Text width estimate for the system font (no fonts to measure with in Node).
  const textW = (s, size, bold) => String(s).length * size * (bold ? 0.58 : 0.53);
  const clip = (s, size, max, bold) => { let t = String(s); while (t.length > 1 && textW(t, size, bold) > max) t = t.slice(0, -1); return t.length < String(s).length ? `${t.replace(/\s+$/, '')}…` : t; };
  // White or black text on a color, whichever reads better.
  function onColor(c) {
    const n = parseInt(c.slice(1), 16);
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    return (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.05) ? '#FFFFFF' : '#000000';
  }

  // The accent made readable on a background: mixed toward white (dark) or black (light) until the
  // contrast is at least 4.5:1, as the guidelines ask for text.
  const lum = (c) => { const n = parseInt(c.slice(1), 16); const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255); };
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  function readable(c, bg) {
    const toward = lum(bg) < 0.5 ? 255 : 0;
    let n = parseInt(c.slice(1), 16);
    let rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    let out = c;
    for (let k = 0; k < 10 && ratio(out, bg) < 4.5; k++) {
      rgb = rgb.map((v) => Math.round(v + (toward - v) * 0.15));
      n = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
      out = `#${n.toString(16).padStart(6, '0').toUpperCase()}`;
    }
    return out;
  }

  function parse(spec) {
    const parts = [];
    const unknown = [];
    for (const raw of String(spec || '').split('\n')) {
      const line = raw.replace(/^\s*[-*•]\s*/, '').trim();
      if (!line || /^```/.test(line) || /^#/.test(line)) continue;
      const m = line.match(/^([a-z0-9]+)\s*:\s*(.*)$/i);
      const m2 = m || line.match(/^([a-z][a-z0-9 ]{0,20}?)\s*:\s*(.*)$/i);
      let kind = m2 ? m2[1].toLowerCase().trim() : '';
      if (ALIAS[kind]) kind = ALIAS[kind];
      if (!m2 || !KINDS.includes(kind)) {
        unknown.push(line.slice(0, 80));
        // A labelled line not in the format is still shown, as text, so nothing silently vanishes.
        if (m2 && m2[2].trim()) parts.push({ kind: 'text', value: m2[2].trim().slice(0, 200) });
        continue;
      }
      parts.push({ kind, value: m2[2].trim().slice(0, 200) });
    }
    return { parts, unknown };
  }

  function render(spec) {
    const { parts, unknown } = parse(spec);
    const get = (k) => (parts.find((p) => p.kind === k) || {}).value || '';
    const dev = DEVICES[get('device').toLowerCase()] || DEVICES.iphone;
    const dark = /^dark/i.test(get('appearance'));
    const C = dark ? DARK : LIGHT;
    const accent = hex(get('accent'), dark ? '#0A84FF' : '#007AFF');
    const W = dev.w;
    // A long page (a landing page, more parts than one screen holds) grows downward, as it scrolls.
    const MAXH = dev.h * 4;
    let H = dev.h;
    const col = Math.min(dev.col, W) - (dev.col >= W ? 2 * dev.m : 0);
    const x0 = Math.round((W - col) / 2);
    const grouped = parts.some((p) => ['field', 'secure', 'row', 'toggle'].includes(p.kind));
    const out = [];
    const tabs = parts.find((p) => p.kind === 'tabs');
    const bottom = MAXH - dev.home - (tabs ? 49 : 0);
    let y = dev.status;

    out.push('@@BG@@');
    // Status bar (iPhone and iPad) or a window title bar (Mac).
    if (dev === DEVICES.iphone || dev === DEVICES.ipad) {
      const sy = dev === DEVICES.iphone ? 33 : 16;
      out.push(`<g id="status-bar" fill="${C.label}"><text x="${dev === DEVICES.iphone ? 51 : 20}" y="${sy}" font-family="${FONT}" font-size="${dev === DEVICES.iphone ? 17 : 13}" font-weight="600" ${dev === DEVICES.iphone ? 'text-anchor="middle"' : ''}>9:41</text>`
        + `<rect x="${W - (dev === DEVICES.iphone ? 42 : 40)}" y="${sy - 11}" width="25" height="12" rx="3.5" fill="none" stroke="${C.label}" stroke-opacity="0.4"/><rect x="${W - (dev === DEVICES.iphone ? 40 : 38)}" y="${sy - 9}" width="21" height="8" rx="2"/>`
        + `<rect x="${W - (dev === DEVICES.iphone ? 70 : 68)}" y="${sy - 10}" width="17" height="10" rx="2" opacity="0.9"/></g>`);
    } else if (dev === DEVICES.mac) {
      out.push(`<g id="title-bar"><rect width="${W}" height="28" fill="${C.bar}"/><circle cx="20" cy="14" r="6" fill="#FF5F57"/><circle cx="40" cy="14" r="6" fill="#FEBC2E"/><circle cx="60" cy="14" r="6" fill="#28C840"/><line x1="0" y1="28" x2="${W}" y2="28" stroke="${C.separator}"/></g>`);
    }
    // Navigation bar.
    const nav = get('nav');
    const back = get('back');
    if (nav || back) {
      out.push(`<g id="navigation-bar">${back ? `<path d="M${x0 + 4} ${y + 14} l-8 8 l8 8" fill="none" stroke="${accent}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" transform="translate(4 0)"/><text x="${x0 + 18}" y="${y + 28}" font-family="${FONT}" font-size="17" fill="${readable(accent, grouped ? C.grouped : C.bg)}">${esc(clip(back, 17, 110))}</text>` : ''}`
        + `${nav ? `<text x="${W / 2}" y="${y + 28}" font-family="${FONT}" font-size="17" font-weight="600" fill="${C.label}" text-anchor="middle">${esc(clip(nav, 17, W - 240, true))}</text>` : ''}</g>`);
      y += 44;
    }
    y += 16;

    let i = 0;
    const group = (kinds) => { const g = []; while (i < parts.length && kinds.includes(parts[i].kind)) g.push(parts[i++]); return g; };
    const card = (h) => `<rect x="${x0}" y="${y}" width="${col}" height="${h}" rx="12" fill="${C.card}"/>`;
    const centered = (s, size, fill, weight = 400) => `<text x="${x0 + col / 2}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="middle">${esc(clip(s, size, col, weight >= 600))}</text>`;
    // Lines of text wrapped to a width.
    const wrapW = (s, size, max, bold) => { const words = String(s).split(/\s+/).filter(Boolean); const lines = []; let cur = ''; for (const w of words) { const t = cur ? `${cur} ${w}` : w; if (textW(t, size, bold) > max && cur) { lines.push(cur); cur = w; } else cur = t; } if (cur) lines.push(cur); return lines; };
    // Lines of a paragraph, wrapped to the column.
    const wrap = (s, size) => { const words = String(s).split(/\s+/); const lines = []; let cur = ''; for (const w of words) { const t = cur ? `${cur} ${w}` : w; if (textW(t, size) > col && cur) { lines.push(cur); cur = w; } else cur = t; } if (cur) lines.push(cur); return lines.slice(0, 8); };
    const SKIP = ['device', 'appearance', 'accent', 'nav', 'back', 'tabs'];
    const wide = col >= 600;
    while (i < parts.length && y < bottom - 20) {
      const p = parts[i];
      if (SKIP.includes(p.kind)) { i++; continue; }
      if (['field', 'secure'].includes(p.kind)) {
        const g = group(['field', 'secure']);
        out.push(`<g id="fields">${card(50 * g.length)}`);
        g.forEach((f, k) => {
          const [label, ph] = f.value.split('|').map((s) => s.trim());
          const yy = y + 50 * k;
          if (k) out.push(`<line x1="${x0 + 16}" y1="${yy}" x2="${x0 + col}" y2="${yy}" stroke="${C.separator}" stroke-width="0.5"/>`);
          out.push(`<text x="${x0 + 16}" y="${yy + 31}" font-family="${FONT}" font-size="17" fill="${C.placeholder}">${esc(clip(ph || label || 'Text', 17, col - 32))}</text>`);
          if (f.kind === 'secure') out.push(`<text x="${x0 + col - 16}" y="${yy + 31}" font-family="${FONT}" font-size="15" fill="${C.secondary}" text-anchor="end">●●●●</text>`);
        });
        out.push('</g>');
        y += 50 * g.length + 16;
        continue;
      }
      if (p.kind === 'card') {
        const g = group(['card']);
        const per = wide ? Math.min(3, g.length) : 1;
        const cw = (col - 16 * (per - 1)) / per;
        out.push('<g id="cards">');
        g.forEach((c, k) => {
          const [t1, t2, t3] = c.value.split('|').map((s) => s.trim());
          const cx = x0 + (k % per) * (cw + 16);
          const cy = y + Math.floor(k / per) * 128;
          const lines = wrapW(t2 || '', 15, cw - 32).slice(0, 2);
          out.push(`<rect x="${cx}" y="${cy}" width="${cw}" height="112" rx="12" fill="${C.card}" stroke="${C.separator}" stroke-width="0.5"/>`
            + `<text x="${cx + 16}" y="${cy + 30}" font-family="${FONT}" font-size="17" font-weight="600" fill="${C.label}">${esc(clip(t1 || '', 17, cw - 32, true))}</text>`
            + lines.map((l, j) => `<text x="${cx + 16}" y="${cy + 54 + j * 20}" font-family="${FONT}" font-size="15" fill="${C.secondary}">${esc(l)}</text>`).join('')
            + (t3 ? `<text x="${cx + 16}" y="${cy + 98}" font-family="${FONT}" font-size="15" font-weight="600" fill="${readable(accent, C.card)}">${esc(clip(t3, 15, cw - 32, true))}</text>` : ''));
        });
        out.push('</g>');
        y += Math.ceil(g.length / per) * 128;
        continue;
      }
      if (['row', 'toggle'].includes(p.kind)) {
        const g = group(['row', 'toggle']);
        out.push(`<g id="list">${card(44 * g.length)}`);
        g.forEach((r, k) => {
          const [label, val] = r.value.split('|').map((s) => s.trim());
          const yy = y + 44 * k;
          if (k) out.push(`<line x1="${x0 + 16}" y1="${yy}" x2="${x0 + col}" y2="${yy}" stroke="${C.separator}" stroke-width="0.5"/>`);
          out.push(`<text x="${x0 + 16}" y="${yy + 28}" font-family="${FONT}" font-size="17" fill="${C.label}">${esc(clip(label || '', 17, col * 0.6))}</text>`);
          if (r.kind === 'toggle') {
            const on = !/^(off|no|false|0)$/i.test(val || 'on');
            out.push(`<rect x="${x0 + col - 67}" y="${yy + 6.5}" width="51" height="31" rx="15.5" fill="${on ? '#34C759' : C.fill}"/><circle cx="${on ? x0 + col - 31.5 : x0 + col - 51.5}" cy="${yy + 22}" r="13.5" fill="#FFFFFF"/>`);
          } else {
            if (val) out.push(`<text x="${x0 + col - 34}" y="${yy + 28}" font-family="${FONT}" font-size="17" fill="${C.secondary}" text-anchor="end">${esc(clip(val, 17, col * 0.35))}</text>`);
            out.push(`<path d="M${x0 + col - 22} ${yy + 16} l6 6 l-6 6" fill="none" stroke="${C.placeholder}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
          }
        });
        out.push('</g>');
        y += 44 * g.length + 16;
        continue;
      }
      i++;
      const v = p.value;
      switch (p.kind) {
        case 'logo': {
          const s = 88;
          const lx = x0 + (col - s) / 2;
          out.push(`<g id="logo"><rect x="${lx}" y="${y}" width="${s}" height="${s}" rx="20" fill="${accent}"/><text x="${lx + s / 2}" y="${y + s / 2 + 12}" font-family="${FONT}" font-size="34" font-weight="700" fill="${onColor(accent)}" text-anchor="middle">${esc(v.slice(0, 3))}</text></g>`);
          y += s + 24;
          break;
        }
        case 'image': {
          const h = Math.round(col * 0.56);
          out.push(`<g id="image"><rect x="${x0}" y="${y}" width="${col}" height="${h}" rx="12" fill="${C.fill}"/><text x="${x0 + col / 2}" y="${y + h / 2 + 5}" font-family="${FONT}" font-size="15" fill="${C.secondary}" text-anchor="middle">${esc(clip(v || 'Image', 15, col - 32))}</text></g>`);
          y += h + 16;
          break;
        }
        case 'hero': {
          const [h1, h2, btn] = v.split('|').map((s) => s.trim());
          const h = wide ? 420 : 280;
          const hx = wide ? 0 : x0;
          const hw = wide ? W : col;
          const big = wide ? 48 : 28;
          const lines = wrapW(h1 || '', big, hw - 64, true).slice(0, 3);
          out.push(`<g id="hero"><rect x="${hx}" y="${y}" width="${hw}" height="${h}" rx="${wide ? 0 : 16}" fill="${accent}"/><rect x="${hx}" y="${y}" width="${hw}" height="${h}" rx="${wide ? 0 : 16}" fill="#000000" opacity="0.28"/>`);
          let hy = y + h / 2 - (lines.length * (big + 8)) / 2 - (h2 ? 14 : 0) - (btn ? 24 : 0) + big;
          for (const l of lines) { out.push(`<text x="${hx + hw / 2}" y="${hy}" font-family="${FONT}" font-size="${big}" font-weight="700" fill="#FFFFFF" text-anchor="middle">${esc(l)}</text>`); hy += big + 8; }
          if (h2) { out.push(`<text x="${hx + hw / 2}" y="${hy + 6}" font-family="${FONT}" font-size="${wide ? 21 : 17}" fill="#FFFFFF" opacity="0.9" text-anchor="middle">${esc(clip(h2, wide ? 21 : 17, hw - 64))}</text>`); hy += 34; }
          if (btn) { const bw = Math.max(140, textW(btn, 17, true) + 48); out.push(`<rect x="${hx + (hw - bw) / 2}" y="${hy}" width="${bw}" height="50" rx="25" fill="#FFFFFF"/><text x="${hx + hw / 2}" y="${hy + 31}" font-family="${FONT}" font-size="17" font-weight="600" fill="${readable(accent, '#FFFFFF')}" text-anchor="middle">${esc(clip(btn, 17, bw - 24, true))}</text>`); }
          out.push('</g>');
          y += h + 24;
          break;
        }
        case 'section': y += 28; out.push(`<text x="${x0}" y="${y}" font-family="${FONT}" font-size="${wide ? 28 : 22}" font-weight="700" fill="${C.label}">${esc(clip(v, wide ? 28 : 22, col, true))}</text>`); y += 16; break;
        case 'gallery': {
          const n = wide ? 3 : 2;
          const gw = (col - 12 * (n - 1)) / n;
          const gh = Math.round(gw * 0.75);
          const what = v.split(/[,|]/).map((s) => s.trim()).filter(Boolean);
          out.push('<g id="gallery">');
          for (let k = 0; k < n; k++) out.push(`<rect x="${x0 + k * (gw + 12)}" y="${y}" width="${gw}" height="${gh}" rx="12" fill="${C.fill}"/><text x="${x0 + k * (gw + 12) + gw / 2}" y="${y + gh / 2 + 5}" font-family="${FONT}" font-size="13" fill="${C.secondary}" text-anchor="middle">${esc(clip(what[k] || what[0] || 'Photo', 13, gw - 16))}</text>`);
          out.push('</g>');
          y += gh + 16;
          break;
        }
        case 'footer': y += 24; out.push(`<line x1="${x0}" y1="${y}" x2="${x0 + col}" y2="${y}" stroke="${C.separator}" stroke-width="0.5"/>`); y += 24; out.push(centered(v, 13, C.secondary)); y += 12; break;
        case 'title': y += 34; out.push(`<text id="title" x="${x0 + col / 2}" y="${y}" font-family="${FONT}" font-size="34" font-weight="700" fill="${C.label}" text-anchor="middle">${esc(clip(v, 34, col, true))}</text>`); y += 12; break;
        case 'subtitle': y += 20; out.push(centered(v, 17, C.secondary)); y += 24; break;
        case 'heading': y += 18; out.push(`<text x="${x0 + 16}" y="${y}" font-family="${FONT}" font-size="13" fill="${C.secondary}">${esc(clip(v.toUpperCase(), 13, col - 32))}</text>`); y += 8; break;
        case 'search': out.push(`<g id="search"><rect x="${x0}" y="${y}" width="${col}" height="36" rx="10" fill="${C.fill}"/><circle cx="${x0 + 18}" cy="${y + 17}" r="5.5" fill="none" stroke="${C.secondary}" stroke-width="1.8"/><line x1="${x0 + 22}" y1="${y + 21}" x2="${x0 + 26}" y2="${y + 25}" stroke="${C.secondary}" stroke-width="1.8" stroke-linecap="round"/><text x="${x0 + 34}" y="${y + 23}" font-family="${FONT}" font-size="17" fill="${C.secondary}">${esc(clip(v || 'Search', 17, col - 50))}</text></g>`); y += 36 + 16; break;
        case 'button': case 'button2': case 'apple': {
          const fill = p.kind === 'button' ? accent : p.kind === 'apple' ? (dark ? '#FFFFFF' : '#000000') : C.fill;
          const ink = p.kind === 'button' ? onColor(accent) : p.kind === 'apple' ? (dark ? '#000000' : '#FFFFFF') : readable(accent, C.fill);
          out.push(`<g id="${p.kind === 'button' ? 'primary-button' : p.kind === 'apple' ? 'sign-in-with-apple' : 'secondary-button'}"><rect x="${x0}" y="${y}" width="${col}" height="50" rx="12" fill="${fill}"/><text x="${x0 + col / 2}" y="${y + 31}" font-family="${FONT}" font-size="17" font-weight="600" fill="${ink}" text-anchor="middle">${esc(clip(v, 17, col - 32, true))}</text></g>`);
          y += 50 + 12;
          break;
        }
        case 'link': y += 18; out.push(centered(v, 15, readable(accent, grouped ? C.grouped : C.bg))); y += 18; break;
        case 'text': for (const line of wrap(v, 17)) { y += 22; out.push(`<text x="${x0}" y="${y}" font-family="${FONT}" font-size="17" fill="${C.label}">${esc(line)}</text>`); } y += 12; break;
        case 'note': y += 14; out.push(centered(v, 13, C.secondary)); y += 14; break;
        case 'divider': {
          y += 12;
          const tw = v ? textW(v, 15) + 24 : 0;
          out.push(`<line x1="${x0}" y1="${y}" x2="${x0 + (col - tw) / 2}" y2="${y}" stroke="${C.separator}"/><line x1="${x0 + (col + tw) / 2}" y1="${y}" x2="${x0 + col}" y2="${y}" stroke="${C.separator}"/>${v ? `<text x="${x0 + col / 2}" y="${y + 5}" font-family="${FONT}" font-size="15" fill="${C.secondary}" text-anchor="middle">${esc(v)}</text>` : ''}`);
          y += 20;
          break;
        }
        case 'spacer': y += Math.max(0, Math.min(200, Math.round((Number(v) || 16) / 8) * 8)); break;
        default: break;
      }
    }
    H = Math.max(dev.h, Math.ceil((y + 24 + dev.home + (tabs ? 49 : 0)) / 8) * 8);
    out[0] = `<rect width="${W}" height="${H}" fill="${grouped ? C.grouped : C.bg}"/>`;
    // Tab bar.
    if (tabs) {
      const items = tabs.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5);
      let on = items.findIndex((t) => t.startsWith('*'));
      if (on < 0) on = 0;
      const ty = H - dev.home - 49;
      out.push(`<g id="tab-bar"><rect x="0" y="${ty}" width="${W}" height="${49 + dev.home}" fill="${C.bar}"/><line x1="0" y1="${ty}" x2="${W}" y2="${ty}" stroke="${C.separator}" stroke-width="0.5"/>`);
      items.forEach((t, k) => {
        const cx = (W / items.length) * (k + 0.5);
        const ink = k === on ? readable(accent, C.bar) : C.secondary;
        out.push(`<circle cx="${cx}" cy="${ty + 17}" r="10" fill="none" stroke="${ink}" stroke-width="2"/><text x="${cx}" y="${ty + 42}" font-family="${FONT}" font-size="10" font-weight="500" fill="${ink}" text-anchor="middle">${esc(clip(t.replace(/^\*/, ''), 10, W / items.length - 8))}</text>`);
      });
      out.push('</g>');
    }
    // Home indicator.
    if (dev.home) out.push(`<rect id="home-indicator" x="${(W - 134) / 2}" y="${H - 13}" width="134" height="5" rx="2.5" fill="${C.label}"/>`);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">\n${out.join('\n')}\n</svg>`;
    const drawn = parts.filter((p) => !SKIP.includes(p.kind)).length;
    return { svg, width: W, height: H, unknown, drawn, overflow: y >= bottom - 20 && i < parts.length };
  }

  const api = { render, parse, readable, ratio, FORMAT, KINDS, DEVICES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiScreens = api;
})(typeof self !== 'undefined' ? self : this);
