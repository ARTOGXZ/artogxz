#!/usr/bin/env node
'use strict';
// Draws Aeva's icon (a plain orange tile) as SVG and exports every file the app, the
// drive and the phone page use:
//
//   app/assets/icon.svg              the design (the full-bleed tile)
//   app/assets/icon.png              512 px, macOS-style tile with margin (window, pairing page)
//   app/assets/icon.icns             macOS app icon (Apple's grid: an 824 px tile on 1024)
//   app/assets/icon.ico              Windows (16-256 px)
//   app/assets/apple-touch-icon.png  180 px, full square: iOS rounds the corners itself
//   app/assets/icon-192.png, icon-512.png            Android and other browsers
//   app/assets/icon-maskable-512.png                 Android adaptive icon (safe zone)
//   app/assets/tray.png              32 px, the Windows and Linux tray
//
// Needs Playwright with Chromium (development only): NODE_PATH=... node scripts/make-icons.js
// The exported files are committed, so building a drive doesn't need this.

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'app', 'assets');

// The logo is a plain orange tile (the colour the user chose). Each system gets the shape
// it expects: macOS a rounded tile on Apple's grid (824 px on 1024, with a soft shadow),
// Windows a rounded tile with a small margin, iOS and Android a full square (they round or
// mask it themselves, so there are no transparent corners to turn black).
const COLOR = '#FFA42E';

// shape: full | maskable | mac | win
function svg(shape) {
  const open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">';
  if (shape === 'full' || shape === 'maskable') return `${open}<rect width="1024" height="1024" fill="${COLOR}"/></svg>`;
  if (shape === 'mac') {
    return `${open}<defs><filter id="shadow" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.22"/></filter></defs>`
      + `<rect x="100" y="100" width="824" height="824" rx="185" fill="${COLOR}" filter="url(#shadow)"/></svg>`;
  }
  return `${open}<rect x="32" y="32" width="960" height="960" rx="200" fill="${COLOR}"/></svg>`;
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
  write('tray.png', await render(svg('win'), 32)); // Windows and Linux tray (the Mac menu bar keeps its outline icon)
  write('icon-192.png', await render(svg('full'), 192, false));
  write('icon-512.png', await render(svg('full'), 512, false));
  write('icon-maskable-512.png', await render(svg('maskable'), 512, false));

  const mac = {};
  for (const [type, size] of [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256],
    ['ic09', 512], ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]]) {
    mac[type] = await render(svg('mac'), size);
  }
  write('icon.icns', icns(mac));

  const win = [];
  for (const size of [16, 24, 32, 48, 64, 128, 256]) win.push({ size, data: await render(svg('win'), size) });
  write('icon.ico', ico(win));

  await browser.close();
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { svg, icns, ico, COLOR };
