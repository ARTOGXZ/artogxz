'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { LiveInfo, describeWeather, weatherUrl, formatNow } = require('../app/lib/live');

// Responses in the shapes the services return (geojs captured from the real service;
// Open-Meteo follows its documented forecast format).
const GEOJS = { city: 'Chennai', region: 'Tamil Nadu', country: 'India', country_code: 'IN', latitude: '13.0878', longitude: '80.2785', timezone: 'Asia/Kolkata' };
const GEOJS_US = { city: 'Austin', region: 'Texas', country: 'United States', country_code: 'US', latitude: '30.27', longitude: '-97.74', timezone: 'America/Chicago' };
const METEO = {
  latitude: 13.08, longitude: 80.28, timezone: 'Asia/Kolkata',
  current: { time: '2026-11-28T14:00', interval: 900, temperature_2m: 29.4, apparent_temperature: 33.1, relative_humidity_2m: 70, precipitation: 0, weather_code: 2, wind_speed_10m: 12.3, is_day: 1 },
  daily: {
    time: ['2026-11-28', '2026-11-29', '2026-11-30'],
    weather_code: [2, 61, 3],
    temperature_2m_max: [31.2, 30.1, 30.5],
    temperature_2m_min: [24.1, 24.0, 23.8],
    precipitation_probability_max: [20, 60, 35],
    sunrise: ['2026-11-28T06:10', '2026-11-29T06:11', '2026-11-30T06:11'],
    sunset: ['2026-11-28T17:42', '2026-11-29T17:42', '2026-11-30T17:43'],
  },
};

function fakeNet(routes) {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    const host = new URL(url).host;
    const r = routes[host];
    if (!r) throw new Error('getaddrinfo ENOTFOUND');
    const body = typeof r === 'function' ? r(url) : r;
    if (body instanceof Error) throw body;
    return { ok: !body.__status, status: body.__status || 200, json: async () => body };
  };
  return { fetchFn, calls };
}

function makeLive(routes, settings = {}, clock = { t: Date.parse('2026-11-28T08:30:00Z') }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-live-'));
  const s = { liveInternet: true, manualLocation: null, tempUnit: 'auto', ...settings };
  const net = fakeNet(routes);
  const live = new LiveInfo({ dataDir: dir, fetchFn: net.fetchFn, getSettings: () => s, now: () => clock.t, timeZone: 'Asia/Kolkata' });
  return { live, net, s, dir, clock };
}

test('finds the location and weather and writes a note for the model', async () => {
  const { live, net } = makeLive({ 'get.geojs.io': GEOJS, 'api.open-meteo.com': METEO });
  const snap = await live.refresh();
  assert.strictEqual(snap.location.name, 'Chennai, Tamil Nadu, India');
  assert.strictEqual(snap.weather.short, '⛅ 29°C partly cloudy');
  assert.strictEqual(snap.error, null);
  const url = new URL(net.calls.find((u) => u.includes('open-meteo')));
  assert.strictEqual(url.searchParams.get('latitude'), '13.09'); // rounded: about 1 km
  assert.strictEqual(url.searchParams.get('temperature_unit'), null);

  const note = live.contextNote(new Date('2026-11-28T08:30:00Z'));
  assert.match(note, /Local time: Saturday,? 28 November 2026, 14:00 \(Asia\/Kolkata, GMT\+5:30\)/);
  assert.match(note, /Location: Chennai, Tamil Nadu, India \(approximate/);
  assert.match(note, /Weather now in Chennai \(as of 14:00\): 29°C \(feels like 33°C\), partly cloudy, humidity 70%, wind 12 km\/h/);
  assert.match(note, /Forecast Today: partly cloudy, 24–31°C, 20% chance of rain, sunrise 06:10, sunset 17:42/);
  assert.match(note, /Forecast Tomorrow: light rain, 24–30°C, 60% chance of rain/);
  assert.match(note, /Forecast Monday 30 Nov: overcast/);
});

test('falls back to the second location service', async () => {
  const { live } = makeLive({
    'get.geojs.io': new Error('socket hang up'),
    'ipapi.co': { city: 'Austin', region: 'Texas', country_name: 'United States', country_code: 'US', latitude: 30.27, longitude: -97.74, timezone: 'America/Chicago' },
    'api.open-meteo.com': METEO,
  });
  const snap = await live.refresh();
  assert.strictEqual(snap.location.short, 'Austin');
  assert.strictEqual(snap.unit, 'F');
});

test('uses Fahrenheit and mph automatically in the US', async () => {
  const { live, net } = makeLive({ 'get.geojs.io': GEOJS_US, 'api.open-meteo.com': METEO });
  await live.refresh();
  const url = new URL(net.calls.find((u) => u.includes('open-meteo')));
  assert.strictEqual(url.searchParams.get('temperature_unit'), 'fahrenheit');
  assert.strictEqual(url.searchParams.get('wind_speed_unit'), 'mph');
  assert.match(live.contextNote(), /29°F .* wind 12 mph/);
});

test('caches results: no new requests within 30 minutes, refreshes after', async () => {
  const { live, net, clock } = makeLive({ 'get.geojs.io': GEOJS, 'api.open-meteo.com': METEO });
  await live.refresh();
  const n = net.calls.length;
  clock.t += 10 * 60 * 1000;
  await live.refresh();
  assert.strictEqual(net.calls.length, n);
  clock.t += 25 * 60 * 1000;
  await live.refresh();
  assert.strictEqual(net.calls.length, n + 1, 'weather refreshed, location still cached');
});

test('offline: keeps the last weather for a while, marked as old, then drops it', async () => {
  const clock = { t: Date.parse('2026-11-28T08:30:00Z') };
  const routes = { 'get.geojs.io': GEOJS, 'api.open-meteo.com': METEO };
  const { live } = makeLive(routes, {}, clock);
  await live.refresh();
  delete routes['api.open-meteo.com'];
  delete routes['get.geojs.io'];
  clock.t += 2 * 60 * 60 * 1000;
  const snap = await live.refresh();
  assert.ok(snap.weather && snap.weather.stale);
  assert.match(snap.error, /Could not update/);
  assert.match(live.contextNote(), /last updated 2 hours ago, no newer data/);
  clock.t += 11 * 60 * 60 * 1000;
  await live.refresh();
  assert.strictEqual(live.snapshot().weather, null);
  assert.match(live.contextNote(), /Weather: not available right now/);
  assert.match(live.contextNote(), /Location: Chennai/, 'the last known location is kept');
});

test('a city set by the user is used instead of automatic detection', async () => {
  const { live, net, s } = makeLive({ 'get.geojs.io': GEOJS, 'api.open-meteo.com': METEO });
  s.manualLocation = { city: 'Austin', region: 'Texas', country: 'United States', countryCode: 'US', lat: 30.27, lon: -97.74 };
  await live.refresh();
  assert.ok(!net.calls.some((u) => u.includes('geojs')));
  assert.match(live.contextNote(), /Location: Austin, Texas, United States \(set by the user\)/);
});

test('with internet use off: only the clock, no network requests', async () => {
  const { live, net } = makeLive({ 'get.geojs.io': GEOJS, 'api.open-meteo.com': METEO }, { liveInternet: false });
  await live.refresh();
  assert.strictEqual(net.calls.length, 0);
  const note = live.contextNote();
  assert.match(note, /Local time:/);
  assert.match(note, /turned off internet use/);
});

test('reports a weather service error (e.g. its daily limit) without failing', async () => {
  const { live } = makeLive({ 'get.geojs.io': GEOJS, 'api.open-meteo.com': { error: true, reason: 'Daily API request limit exceeded.', __status: 429 } });
  const snap = await live.refresh();
  assert.strictEqual(snap.location.short, 'Chennai');
  assert.strictEqual(snap.weather, null);
  assert.strictEqual(snap.error, 'Could not update weather (Daily API request limit exceeded).');
});

test('city search returns named places', async () => {
  const { live } = makeLive({
    'geocoding-api.open-meteo.com': { results: [{ name: 'Chennai', latitude: 13.08784, longitude: 80.27847, country_code: 'IN', timezone: 'Asia/Kolkata', country: 'India', admin1: 'Tamil Nadu' }] },
  });
  const r = await live.search('Chennai');
  assert.strictEqual(r[0].name, 'Chennai, Tamil Nadu, India');
  assert.strictEqual(r[0].countryCode, 'IN');
});

test('weather card: the rest of today by the hour, with sunset in place, and dawn/dusk', () => {
  // Chennai, UTC+5:30. Hourly data for two days.
  const time = []; const temp = []; const code = []; const isDay = []; const rain = [];
  for (const day of ['2026-11-28', '2026-11-29']) {
    for (let h = 0; h < 24; h++) {
      time.push(`${day}T${String(h).padStart(2, '0')}:00`);
      temp.push(20 + h / 2); code.push(h < 12 ? 0 : 61); isDay.push(h >= 6 && h < 18 ? 1 : 0); rain.push(h < 12 ? 0 : 50);
    }
  }
  const data = { ...METEO, utc_offset_seconds: 19800, hourly: { time, temperature_2m: temp, weather_code: code, is_day: isDay, precipitation_probability: rain } };
  // 14:20 local time in Chennai = 08:50 UTC.
  const c = describeWeather(data, 'C', Date.parse('2026-11-28T08:50:00Z')).card;
  const hours = c.hours.filter((x) => !x.sun);
  assert.strictEqual(hours[0].time, '2026-11-28T14:00'); // the current hour comes first
  assert.strictEqual(hours[hours.length - 1].time, '2026-11-28T23:00'); // to the end of today
  assert.deepStrictEqual(hours[0], { time: '2026-11-28T14:00', temp: 27, code: 61, isDay: 1, rain: 50 });
  const sunset = c.hours.findIndex((x) => x.sun === 'sunset');
  assert.strictEqual(c.hours[sunset].time, '2026-11-28T17:42');
  assert.strictEqual(c.hours[sunset - 1].time, '2026-11-28T17:00'); // right after its hour
  assert.strictEqual(c.phase, '');
  // 22:30: fewer than 6 hours left today, so it runs on past midnight (and past sunrise).
  const late = describeWeather(data, 'C', Date.parse('2026-11-28T17:00:00Z')).card.hours;
  assert.strictEqual(late.filter((x) => !x.sun).length, 6);
  assert.strictEqual(late[late.length - 1].time, '2026-11-29T03:00');
  // 17:30 is within 40 minutes of sunset; 06:00 of sunrise.
  assert.strictEqual(describeWeather(data, 'C', Date.parse('2026-11-28T12:00:00Z')).card.phase, 'dusk');
  assert.strictEqual(describeWeather(data, 'C', Date.parse('2026-11-28T00:30:00Z')).card.phase, 'dawn');
  // Old saved weather without hourly data: no hours, nothing breaks.
  assert.deepStrictEqual(describeWeather(METEO, 'C').card.hours, []);
});

test('city search: a former name also finds the city by its official name, first', async () => {
  const town = { name: 'Bangalore Town', latitude: 24.8717, longitude: 67.0839, country_code: 'PK', country: 'Pakistan', admin1: 'Sindh' };
  const city = { name: 'Bengaluru', latitude: 12.97194, longitude: 77.59369, country_code: 'IN', country: 'India', admin1: 'Karnataka', timezone: 'Asia/Kolkata' };
  const { live, net } = makeLive({
    'geocoding-api.open-meteo.com': (url) => ({ results: new URL(url).searchParams.get('name') === 'Bengaluru' ? [city] : [town] }),
  });
  const r = await live.search('  Bangalore ');
  assert.deepStrictEqual(r.map((p) => p.name), ['Bengaluru, Karnataka, India', 'Bangalore Town, Sindh, Pakistan']);
  assert.strictEqual(net.calls.length, 2);
  // Other names: one search, as before.
  await live.search('Chennai');
  assert.strictEqual(net.calls.length, 3);
});

test('a forced update while another is running runs after it, with the new city', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const asked = [];
  const { live, s } = makeLive({
    'api.open-meteo.com': async (url) => { asked.push(new URL(url).searchParams.get('latitude')); if (asked.length === 1) await gate; return METEO; },
  }, { manualLocation: { city: 'Chennai', country: 'India', countryCode: 'IN', lat: 13.08, lon: 80.28 } });
  const first = live.refresh();
  await new Promise((r) => setImmediate(r));
  s.manualLocation = { city: 'Bengaluru', country: 'India', countryCode: 'IN', lat: 12.97, lon: 77.59 };
  const second = live.refresh({ force: true });
  release();
  await first;
  const snap = await second;
  assert.deepStrictEqual(asked, ['13.08', '12.97']);
  assert.strictEqual(snap.location.short, 'Bengaluru');
  assert.ok(snap.weather);
});

test('weather helpers', () => {
  const d = describeWeather(METEO, 'C');
  assert.strictEqual(d.days.length, 3);
  assert.deepStrictEqual([d.card.temp, d.card.code, d.card.isDay, d.card.sunset], [29, 2, 1, '17:42']);
  assert.deepStrictEqual(d.card.days[1], { date: '2026-11-29', code: 61, hi: 30, lo: 24, rain: 60 });
  assert.match(weatherUrl({ lat: 1.234, lon: 5.678 }, 'C'), /latitude=1\.23&longitude=5\.68/);
  assert.match(formatNow(new Date('2026-11-28T23:59:00Z'), 'America/New_York'), /Saturday,? 28 November 2026, 18:59 \(America\/New_York, GMT-5\)/);
});
