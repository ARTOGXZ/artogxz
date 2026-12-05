'use strict';
// The phone's start screen, end to end in Chromium at iPhone size (not part of `npm test`).
// Run: NODE_PATH=<folder with playwright> node test/e2e/phone-home.e2e.js
// The real phone server and page, with sample data from the computer: checks the tiles,
// adding a reminder (the computer gets "YYYY-MM-DD HH:MM"), ticking one off, and tapping the
// weather (asks about tomorrow). Screenshots in light and dark.

const { chromium } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { RemoteServer } = require('../../app/lib/remote');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-phone-home-'));
const ok = (m) => console.log(`ok - ${m}`);

(async () => {
  const now = Date.now();
  const reminders = [{ id: 1, kind: 'remind', label: '', text: 'Call Sam', due: now + 3 * 3600e3 }];
  const added = []; const cancelled = []; const chats = [];
  const srv = new RemoteServer({
    dataDir: dir,
    staticDir: path.join(__dirname, '..', '..', 'app', 'renderer'),
    handlers: {
      state: () => ({ name: 'Aeva', phase: 'ready', model: 'Gemma 4 E4B', mode: 'Standard', computer: 'Mac mini', photos: true, files: true, maxFileChars: 12000, voice: { ready: false }, vault: 'none', live: {} }),
      home: async () => ({
        timeZone: 'Asia/Kolkata', internet: true, location: 'Bengaluru',
        weather: { short: '☁️ 28°C overcast', stale: false, card: { unit: 'C', temp: 28, code: 3, isDay: 1, cond: 'overcast', days: [{ date: '2026-12-05', code: 3, hi: 28, lo: 18 }, { date: '2026-12-06', code: 3, hi: 29, lo: 18 }, { date: '2026-12-07', code: 61, hi: 30, lo: 19 }, { date: '2026-12-08', code: 45, hi: 30, lo: 19 }], hours: [] } },
        calendar: { connected: true, events: [{ title: 'Design review', start: new Date(now + 2 * 3600e3).toISOString(), end: new Date(now + 3 * 3600e3).toISOString(), allDay: false }] },
        reminders: reminders.filter((r) => !cancelled.includes(r.id)),
        brief: { connected: true, running: false, at: new Date().toISOString(), counts: { important: 7, orders: 1 }, time: '07:00' },
      }),
      reminders: (cmd, a) => {
        if (cmd === 'add') { added.push(a); reminders.push({ id: 2, kind: 'remind', label: '', text: a.text, due: now + 86400e3 }); return { ok: true }; }
        cancelled.push(a.id); return { ok: true };
      },
      chat: async ({ history, reply }) => { chats.push(history); reply({ type: 'delta', content: 'Tomorrow: overcast, 29°.' }); reply({ type: 'done' }); },
      tts: async () => ({ wav: Buffer.from('RIFF') }),
    },
  });
  const port = await srv.start(0);
  const base = `http://127.0.0.1:${port}`;
  // Only a paired phone gets the start screen's data.
  assert.strictEqual((await fetch(`${base}/api/home`)).status, 401);
  assert.strictEqual((await fetch(`${base}/api/reminders`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: '{"cancel":1}' })).status, 401);
  ok('the start screen\'s data and reminders need a paired phone');
  const res = await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', Origin: base }, body: JSON.stringify({ code: srv.currentCode().value }) });
  const [name, value] = res.headers.get('set-cookie').split(';')[0].split('=');

  const browser = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: scheme, timezoneId: 'Asia/Kolkata' });
    await ctx.addCookies([{ name, value, url: base }]);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base);
    await page.waitForSelector('.h-weather:not(.h-empty)');
    await page.screenshot({ path: path.join(dir, `home-${scheme}.png`) });
    assert.deepStrictEqual(errors, []);
    if (scheme === 'dark') { await ctx.close(); continue; }

    const text = await page.textContent('.home');
    assert.match(text, /Running privately on your Mac mini/);
    assert.match(text, /Design review/);
    assert.match(text, /Call Sam/);
    assert.match(text, /Bengaluru · Overcast/);
    assert.match(text, /7 important · 1 delivery/);
    ok('the phone shows the date, greeting, today\'s events, reminders, weather and the morning summary');

    await page.click('.h-add');
    await page.fill('.h-form input[type=text]', 'Pay rent');
    await page.selectOption('.h-form select', '1');
    await page.fill('.h-form input[type=time]', '09:30');
    await page.click('.h-go');
    for (let i = 0; i < 20 && !added.length; i++) await page.waitForTimeout(100);
    const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + 86400e3));
    assert.deepStrictEqual(added, [{ at: `${tomorrow} 09:30`, text: 'Pay rent' }]);
    await page.waitForSelector('text=Pay rent');
    ok(`a reminder added on the phone reached the computer as "${added[0].at}" and shows in the list`);

    await page.click('.h-rem-row .h-check');
    for (let i = 0; i < 20 && !cancelled.length; i++) await page.waitForTimeout(100);
    assert.deepStrictEqual(cancelled, [1]);
    ok('ticking a reminder removes it on the computer');

    await page.click('.h-weather');
    for (let i = 0; i < 20 && !chats.length; i++) await page.waitForTimeout(100);
    const q = chats[0][chats[0].length - 1].parts.find((p) => p.type === 'text').text;
    assert.strictEqual(q, 'What\'s the weather like tomorrow?');
    ok('tapping the weather asks about tomorrow');
    await ctx.close();
  }
  await browser.close();
  await srv.stop();
  console.log(`all phone start-screen checks passed (screenshots in ${dir})`);
})().catch((e) => { console.error(e); process.exit(1); });
