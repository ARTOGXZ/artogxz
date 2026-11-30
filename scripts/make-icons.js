#!/usr/bin/env node
'use strict';
// Draws Aeva's icon (a four-point sparkle on a violet tile) as SVG and exports every
// file the app, the drive and the phone page use:
//
//   app/assets/icon.svg              the design (the full-bleed tile)
//   app/assets/icon.png              512 px, macOS-style tile with margin (window, pairing page)
//   app/assets/icon.icns             macOS app icon (Apple's grid: an 824 px tile on 1024)
//   app/assets/icon.ico              Windows (16-256 px; the small sizes use a simpler drawing)
//   app/assets/apple-touch-icon.png  180 px, full square: iOS rounds the corners itself
//   app/assets/icon-192.png, icon-512.png            Android and other browsers
//   app/assets/icon-maskable-512.png                 Android adaptive icon (safe zone)
//
// Needs Playwright with Chromium (development only): NODE_PATH=... node scripts/make-icons.js
// The exported files are committed, so building a drive doesn't need this.

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'app', 'assets');

// A four-point sparkle with curved sides. c: how far the curves bow out (0 = straight lines
// to the centre, larger = fuller).
function sparkle(cx, cy, r, c = 0.16) {
  const k = r * c;
  return `M${cx},${cy - r} Q${cx + k},${cy - k} ${cx + r},${cy} Q${cx + k},${cy + k} ${cx},${cy + r} `
    + `Q${cx - k},${cy + k} ${cx - r},${cy} Q${cx - k},${cy - k} ${cx},${cy - r}Z`;
}

const DEFS = `
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#7B6CFF"/>
    <stop offset="0.55" stop-color="#5A3FE6"/>
    <stop offset="1" stop-color="#3B1FAF"/>
  </linearGradient>
  <radialGradient id="glow" cx="0.47" cy="0.46" r="0.5">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.42"/>
    <stop offset="0.45" stop-color="#C9C2FF" stop-opacity="0.14"/>
    <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="star" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FFFFFF"/>
    <stop offset="1" stop-color="#E6E2FF"/>
  </linearGradient>
  <linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.22"/>
    <stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0"/>
  </linearGradient>`;

// The drawing on a 1024 x 1024 tile. simple: for 16-32 px (one bigger sparkle, no glow).
function art({ simple = false } = {}) {
  if (simple) return `<path d="${sparkle(512, 512, 400, 0.2)}" fill="#FFFFFF"/>`;
  return `
    <rect width="1024" height="1024" fill="url(#glow)"/>
    <path d="${sparkle(486, 486, 330)}" fill="url(#star)"/>
    <path d="${sparkle(770, 770, 104)}" fill="url(#star)"/>
    <circle cx="768" cy="262" r="26" fill="#FFFFFF" opacity="0.85"/>`;
}

// shape: full (square, no transparency), mac (Apple grid tile with shadow), win (rounded,
// small margin), maskable (full square, art inside the 80% safe zone).
function svg(shape, { simple = false } = {}) {
  const tile = (x, s, rx) => `
    <g transform="translate(${x} ${x}) scale(${s / 1024})">
      <clipPath id="clip"><rect width="1024" height="1024" rx="${rx}"/></clipPath>
      <g clip-path="url(#clip)">
        <rect width="1024" height="1024" fill="url(#bg)"/>
        ${art({ simple })}
        <rect width="1024" height="512" fill="url(#sheen)"/>
      </g>
    </g>`;
  let body;
  if (shape === 'full') body = `<rect width="1024" height="1024" fill="url(#bg)"/>${art({ simple })}`;
  else if (shape === 'maskable') body = `<rect width="1024" height="1024" fill="url(#bg)"/><g transform="translate(102.4 102.4) scale(0.8)">${art({ simple })}</g>`;
  else if (shape === 'mac') {
    body = `<filter id="shadow" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.28"/></filter>
      <g filter="url(#shadow)">${tile(100, 824, 230)}</g>`;
  } else body = tile(simple ? 16 : 40, simple ? 992 : 944, 220);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024"><defs>${DEFS}</defs>${body}</svg>`;
}

// ---------- file formats ----------

// macOS .icns with PNG entries.
function icns(pngs) { // { type: Buffer }
  const entries = Object.entries(pngs).map(([type, data]) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const total = 8 + entries.reduce((n, e) => n + e.length, 0);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(total, 4);
  return Buffer.concat([head, ...entries]);
}

// Windows .ico with PNG entries (Windows Vista and later).
function ico(list) { // [{ size, data }]
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(list.length, 4);
  let offset = 6 + 16 * list.length;
  const dir = list.map(({ size, data }) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([head, ...dir, ...list.map((x) => x.data)]);
}

async function main() {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const render = async (markup, size, transparent = true) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${markup.replace('width="1024" height="1024"', `width="${size}" height="${size}"`)}</body></html>`);
    return page.screenshot({ omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
  };
  const write = (name, data) => { fs.writeFileSync(path.join(OUT, name), data); console.log(`${name}: ${data.length} bytes`); };

  write('icon.svg', Buffer.from(`${svg('full')}\n`));
  write('icon.png', await render(svg('mac'), 512));
  write('apple-touch-icon.png', await render(svg('full'), 180, false));
  write('icon-192.png', await render(svg('full'), 192, false));
  write('icon-512.png', await render(svg('full'), 512, false));
  write('icon-maskable-512.png', await render(svg('maskable'), 512, false));

  const mac = {};
  for (const [type, size, simple] of [['icp4', 16, true], ['icp5', 32, true], ['icp6', 64, false], ['ic07', 128, false], ['ic08', 256, false],
    ['ic09', 512, false], ['ic10', 1024, false], ['ic11', 32, true], ['ic12', 64, false], ['ic13', 256, false], ['ic14', 512, false]]) {
    mac[type] = await render(svg('mac', { simple }), size);
  }
  write('icon.icns', icns(mac));

  const win = [];
  for (const size of [16, 24, 32, 48, 64, 128, 256]) win.push({ size, data: await render(svg('win', { simple: size <= 32 }), size) });
  write('icon.ico', ico(win));

  // A preview sheet, for looking at the result (not used by the app).
  if (process.env.ICON_PREVIEW) {
    const cells = [['mac', 256], ['mac', 64], ['win', 32], ['win', 16], ['full', 180], ['maskable', 192]];
    const imgs = await Promise.all(cells.map(async ([s, n]) => (await render(svg(s, { simple: n <= 32 }), n, !['full', 'maskable'].includes(s))).toString('base64')));
    await page.setViewportSize({ width: 1100, height: 420 });
    await page.setContent(`<html><body style="margin:0;padding:24px;display:flex;gap:28px;align-items:center;font:13px -apple-system,system-ui;background:linear-gradient(90deg,#f2f2f7 50%,#1c1c1e 50%)">
      ${imgs.map((b, i) => `<figure style="margin:0;text-align:center;color:#888"><img src="data:image/png;base64,${b}" style="width:${cells[i][1]}px;border-radius:${cells[i][0] === 'full' ? '22%' : cells[i][0] === 'maskable' ? '50%' : '0'}"><figcaption>${cells[i][0]} ${cells[i][1]}</figcaption></figure>`).join('')}
      </body></html>`);
    await page.screenshot({ path: process.env.ICON_PREVIEW });
  }
  await browser.close();
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { svg, sparkle, icns, ico };
