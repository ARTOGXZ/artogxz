'use strict';
// Live information for the assistant: the local time (always available), and the
// approximate location and weather (when internet use is allowed). Results are
// cached on the drive, so the last known weather is still there when offline.
//
// Services (free, no account or key):
//   location: get.geojs.io, falling back to ipapi.co (city-level, from the internet address)
//   weather and city search: Open-Meteo (api.open-meteo.com, geocoding-api.open-meteo.com)

const path = require('path');
const { readJson, writeJson } = require('./store');

const WEATHER_TTL = 30 * 60 * 1000;
const AUTO_LOCATION_TTL = 3 * 60 * 60 * 1000;
const WEATHER_MAX_AGE = 12 * 60 * 60 * 1000;
const FAHRENHEIT_COUNTRIES = new Set(['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'BS', 'BZ', 'KY', 'PW', 'LR']);

// WMO weather interpretation codes, as used by Open-Meteo.
const WMO = {
  0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 56: 'light freezing drizzle', 57: 'freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'light freezing rain', 67: 'freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains',
  80: 'light rain showers', 81: 'rain showers', 82: 'violent rain showers', 85: 'light snow showers', 86: 'heavy snow showers',
  95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with heavy hail',
};

function weatherIcon(code, isDay = 1) {
  if (code <= 1) return isDay ? '☀️' : '🌙';
  if (code === 2) return '⛅';
  if (code === 3) return '☁️';
  if (code <= 48) return '🌫️';
  if (code <= 67 || (code >= 80 && code <= 82)) return '🌧️';
  if (code <= 77 || code === 85 || code === 86) return '❄️';
  return '⛈️';
}

const LOCATION_PROVIDERS = [
  {
    url: 'https://get.geojs.io/v1/ip/geo.json',
    parse: (j) => ({ city: j.city, region: j.region, country: j.country, countryCode: j.country_code, lat: Number(j.latitude), lon: Number(j.longitude), timezone: j.timezone }),
  },
  {
    url: 'https://ipapi.co/json/',
    parse: (j) => (j.error ? null : { city: j.city, region: j.region, country: j.country_name, countryCode: j.country_code, lat: Number(j.latitude), lon: Number(j.longitude), timezone: j.timezone }),
  },
];

async function fetchJson(fetchFn, url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error((body && (body.reason || body.message)) || `HTTP ${res.status}`);
    if (!body) throw new Error('empty response');
    return body;
  } catch (err) {
    if (controller.signal.aborted) throw new Error('timed out');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Well-known former or English names the city search doesn't find (checked against the
// Open-Meteo geocoding service on 2026-12-04: "bangalore" found only Bangalore Town, Pakistan).
const CITY_ALIASES = {
  bangalore: 'Bengaluru', bombay: 'Mumbai', madras: 'Chennai', calcutta: 'Kolkata', poona: 'Pune', mysore: 'Mysuru',
  gurgaon: 'Gurugram', trivandrum: 'Thiruvananthapuram', cochin: 'Kochi', baroda: 'Vadodara', benares: 'Varanasi',
  banaras: 'Varanasi', simla: 'Shimla', pondicherry: 'Puducherry', mangalore: 'Mangaluru', belgaum: 'Belagavi',
  hubli: 'Hubballi', calicut: 'Kozhikode', trichy: 'Tiruchirappalli', vizag: 'Visakhapatnam', allahabad: 'Prayagraj',
  peking: 'Beijing', canton: 'Guangzhou', saigon: 'Ho Chi Minh City', rangoon: 'Yangon', kiev: 'Kyiv',
  'new york city': 'New York', nyc: 'New York', la: 'Los Angeles',
};

function named(loc) {
  const parts = [loc.city, loc.region, loc.country].filter((p, i, a) => p && a.indexOf(p) === i);
  return { ...loc, name: parts.join(', '), short: loc.city || loc.region || loc.country || 'your area' };
}

function weatherUrl(loc, unit) {
  const p = new URLSearchParams({
    latitude: loc.lat.toFixed(2),
    longitude: loc.lon.toFixed(2),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
    hourly: 'temperature_2m,weather_code,precipitation_probability,is_day', // the start screen's hourly forecast
    timezone: 'auto',
    forecast_days: '4', // today and the next 3 days (the start screen's forecast)
  });
  if (unit === 'F') {
    p.set('temperature_unit', 'fahrenheit');
    p.set('wind_speed_unit', 'mph');
  }
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

const hhmm = (iso) => (typeof iso === 'string' && iso.length >= 16 ? iso.slice(11, 16) : '');

function dayLabel(dateStr, i) {
  if (i === 0) return 'Today';
  if (i === 1) return 'Tomorrow';
  return new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${dateStr}T12:00:00Z`));
}

// The location's wall-clock time as "YYYY-MM-DDTHH:MM", from its UTC offset (Open-Meteo
// gives it); without one, the time the weather was observed.
function localNow(data, nowMs) {
  if (Number.isFinite(data.utc_offset_seconds)) return new Date(nowMs + data.utc_offset_seconds * 1000).toISOString().slice(0, 16);
  return (data.current && data.current.time) || '';
}

// The rest of today, hour by hour (at least 6 hours, so late evening still shows some),
// with sunrise and sunset put in their places. Times are the location's own.
function hourlyCard(data, nowIso) {
  const h = data.hourly;
  if (!h || !Array.isArray(h.time) || !nowIso) return [];
  const hourNow = nowIso.slice(0, 13);
  const today = nowIso.slice(0, 10);
  const start = h.time.findIndex((t) => t.slice(0, 13) >= hourNow);
  if (start < 0) return [];
  const out = [];
  for (let i = start; i < h.time.length && out.length < 24; i++) {
    if (h.time[i].slice(0, 10) !== today && out.length >= 6) break;
    out.push({
      time: h.time[i],
      temp: Math.round(h.temperature_2m[i]),
      code: h.weather_code[i],
      isDay: h.is_day ? (h.is_day[i] ? 1 : 0) : 1,
      rain: h.precipitation_probability ? h.precipitation_probability[i] : null,
    });
  }
  if (!out.length) return out;
  const end = out[out.length - 1].time;
  const d = data.daily || {};
  const sun = [];
  for (const [kind, list] of [['sunrise', d.sunrise], ['sunset', d.sunset]]) {
    for (const t of list || []) if (t && t > nowIso && t.slice(0, 13) <= end.slice(0, 13)) sun.push({ time: t, sun: kind });
  }
  // Each sunrise or sunset goes right after its hour.
  return [...out, ...sun].sort((x, y) => (x.time.slice(0, 13) === y.time.slice(0, 13) ? (x.sun ? 1 : -1) : x.time < y.time ? -1 : 1));
}

// Dawn and dusk: within 40 minutes of today's sunrise or sunset.
function phaseOf(data, nowIso) {
  const d = data.daily || {};
  const mins = (iso) => (iso ? Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16)) : NaN);
  const n = mins(nowIso);
  const i = (d.time || []).indexOf(nowIso.slice(0, 10));
  if (i < 0 || !Number.isFinite(n)) return '';
  if (Math.abs(n - mins(d.sunrise && d.sunrise[i])) <= 40) return 'dawn';
  if (Math.abs(n - mins(d.sunset && d.sunset[i])) <= 40) return 'dusk';
  return '';
}

function describeWeather(data, unit, nowMs = Date.now()) {
  const c = data.current;
  const d = data.daily;
  const T = (v) => `${Math.round(v)}°${unit}`;
  const wind = unit === 'F' ? 'mph' : 'km/h';
  const cond = WMO[c.weather_code] || 'unknown conditions';
  const now = `${T(c.temperature_2m)} (feels like ${T(c.apparent_temperature)}), ${cond}, humidity ${Math.round(c.relative_humidity_2m)}%, wind ${Math.round(c.wind_speed_10m)} ${wind}`;
  const days = (d.time || []).map((date, i) => {
    const rain = d.precipitation_probability_max && d.precipitation_probability_max[i] != null ? `, ${d.precipitation_probability_max[i]}% chance of rain` : '';
    const sun = d.sunrise && d.sunrise[i] ? `, sunrise ${hhmm(d.sunrise[i])}, sunset ${hhmm(d.sunset[i])}` : '';
    return `${dayLabel(date, i)}: ${WMO[d.weather_code[i]] || 'unknown'}, ${Math.round(d.temperature_2m_min[i])}–${T(d.temperature_2m_max[i])}${rain}${i === 0 ? sun : ''}`;
  });
  return {
    now,
    days,
    short: `${weatherIcon(c.weather_code, c.is_day)} ${T(c.temperature_2m)} ${cond}`,
    observedAt: hhmm(c.time),
    // Numbers for the start screen's weather widget.
    card: {
      unit,
      temp: Math.round(c.temperature_2m),
      feels: Math.round(c.apparent_temperature),
      code: c.weather_code,
      isDay: c.is_day ? 1 : 0,
      cond,
      phase: phaseOf(data, localNow(data, nowMs)),
      hours: hourlyCard(data, localNow(data, nowMs)),
      sunrise: d.sunrise && d.sunrise[0] ? hhmm(d.sunrise[0]) : '',
      sunset: d.sunset && d.sunset[0] ? hhmm(d.sunset[0]) : '',
      days: (d.time || []).map((date, i) => ({
        date,
        code: d.weather_code[i],
        hi: Math.round(d.temperature_2m_max[i]),
        lo: Math.round(d.temperature_2m_min[i]),
        rain: d.precipitation_probability_max ? d.precipitation_probability_max[i] : null,
      })),
    },
  };
}

function formatNow(date, timeZone) {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  let offset = '';
  try {
    offset = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(date).find((p) => p.type === 'timeZoneName').value;
  } catch { /* older ICU */ }
  return `${day}, ${time} (${timeZone}${offset ? `, ${offset}` : ''})`;
}

function ago(ms) {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const h = Math.round(min / 60);
  return `${h} hour${h === 1 ? '' : 's'} ago`;
}

class LiveInfo {
  // privateLocation(): true while the IP address is hidden; then the place is never looked up
  // from it. slow(): true while requests go through Tor (longer timeouts).
  constructor({ dataDir, fetchFn, getSettings, now = () => Date.now(), timeZone, privateLocation = () => false, slow = () => false }) {
    this.privateLocation = privateLocation;
    this.slow = slow;
    this.file = path.join(dataDir, 'live.json');
    this.fetchFn = fetchFn;
    this.getSettings = getSettings;
    this.now = now;
    this.timeZone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    this.cache = readJson(this.file, {});
    this.error = null;
    this.inflight = null;
  }

  save() {
    try { writeJson(this.file, this.cache); } catch { /* drive may be read-only */ }
  }

  timeout() { return this.slow() ? 25000 : 8000; }

  location() {
    const s = this.getSettings();
    if (s.manualLocation) return { ...named(s.manualLocation), source: 'manual' };
    // Found from the IP address: not used while the IP is hidden (set a city instead).
    if (s.liveInternet && this.cache.autoLocation && !this.privateLocation()) return { ...named(this.cache.autoLocation), source: 'auto' };
    return null;
  }

  unit(loc = this.location()) {
    const u = this.getSettings().tempUnit;
    if (u === 'C' || u === 'F') return u;
    return loc && FAHRENHEIT_COUNTRIES.has(loc.countryCode) ? 'F' : 'C';
  }

  // Weather is used only if it belongs to the current place and unit and isn't too old.
  usableWeather(loc = this.location()) {
    const w = this.cache.weather;
    if (!w || !loc || !this.getSettings().liveInternet) return null;
    if (w.unit !== this.unit(loc) || Math.abs(w.lat - loc.lat) > 0.05 || Math.abs(w.lon - loc.lon) > 0.05) return null;
    const age = this.now() - w.fetchedAt;
    if (age > WEATHER_MAX_AGE) return null;
    return { ...describeWeather(w.data, w.unit, this.now()), age, fetchedAt: w.fetchedAt };
  }

  async lookupLocation() {
    const errors = [];
    for (const p of LOCATION_PROVIDERS) {
      try {
        const loc = p.parse(await fetchJson(this.fetchFn, p.url, this.timeout()));
        if (loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lon) && (loc.city || loc.region || loc.country)) return loc;
        errors.push(`${new URL(p.url).host}: no location`);
      } catch (e) {
        errors.push(`${new URL(p.url).host}: ${e.message}`);
      }
    }
    throw new Error(errors.join(', '));
  }

  // One update at a time. A forced one (a new city was just set) that arrives while another
  // is running waits for it and then runs, so it uses the new settings.
  refresh(opts = {}) {
    if (this.inflight && opts.force) {
      if (!this.queued) this.queued = this.inflight.catch(() => {}).then(() => { this.queued = null; return this.refresh(opts); });
      return this.queued;
    }
    if (!this.inflight) this.inflight = this._refresh(opts).finally(() => { this.inflight = null; });
    return this.inflight;
  }

  async _refresh({ force = false } = {}) {
    const s = this.getSettings();
    if (!s.liveInternet) {
      this.error = null;
      return this.snapshot();
    }
    const errors = [];
    if (!s.manualLocation && this.privateLocation()) {
      errors.push('location (Hide my IP is on, so it isn\'t found from your IP address: set your city in Settings → Location & weather)');
    } else if (!s.manualLocation) {
      const auto = this.cache.autoLocation;
      if (force || !auto || this.now() - auto.fetchedAt > AUTO_LOCATION_TTL) {
        try {
          this.cache.autoLocation = { ...(await this.lookupLocation()), fetchedAt: this.now() };
        } catch (e) {
          errors.push(`location (${e.message.replace(/\.$/, '')})`);
        }
      }
    }
    const loc = this.location();
    if (loc) {
      const unit = this.unit(loc);
      const w = this.cache.weather;
      const current = w && w.unit === unit && Math.abs(w.lat - loc.lat) <= 0.05 && Math.abs(w.lon - loc.lon) <= 0.05;
      if (force || !current || this.now() - w.fetchedAt > WEATHER_TTL) {
        try {
          const data = await fetchJson(this.fetchFn, weatherUrl(loc, unit), this.timeout());
          if (data.error) throw new Error(data.reason || 'weather service error');
          if (!data.current || !data.daily) throw new Error('unexpected weather data');
          describeWeather(data, unit); // throws if the shape is wrong
          this.cache.weather = { data, unit, lat: loc.lat, lon: loc.lon, fetchedAt: this.now() };
        } catch (e) {
          errors.push(`weather (${e.message.replace(/\.$/, '')})`);
        }
      }
    }
    this.error = errors.length ? `Could not update ${errors.join(' and ')}.` : null;
    this.save();
    return this.snapshot();
  }

  // Refreshes if needed, but never makes the user wait longer than maxWaitMs.
  async fresh(maxWaitMs = 3000) {
    await Promise.race([this.refresh().catch(() => {}), new Promise((r) => setTimeout(r, maxWaitMs))]);
  }

  // The city search only knows official names ("Bengaluru", not "Bangalore"), so a well-known
  // former name is searched as the official one too, and those places come first.
  async search(query) {
    const q = String(query || '').trim();
    const official = CITY_ALIASES[q.toLowerCase().replace(/\s+/g, ' ')];
    const find = async (name) => {
      const url = `https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: '6', language: 'en', format: 'json' })}`;
      const j = await fetchJson(this.fetchFn, url, this.timeout());
      return (j.results || []).map((r) => named({
        city: r.name, region: r.admin1, country: r.country, countryCode: r.country_code, lat: r.latitude, lon: r.longitude, timezone: r.timezone,
      }));
    };
    const lists = official ? await Promise.all([find(official), find(q).catch(() => [])]) : [await find(q)];
    const seen = new Set();
    return lists.flat().filter((p) => {
      const k = `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 8);
  }

  snapshot() {
    const s = this.getSettings();
    const loc = this.location();
    const w = this.usableWeather(loc);
    return {
      internet: Boolean(s.liveInternet),
      timeZone: this.timeZone,
      unit: this.unit(loc),
      location: loc ? { name: loc.name, short: loc.short, source: loc.source } : null,
      weather: w ? { short: w.short, now: w.now, days: w.days, card: w.card, fetchedAt: w.fetchedAt, stale: w.age > 2 * WEATHER_TTL } : null,
      error: s.liveInternet ? this.error : null,
    };
  }

  // The note the app adds in front of each question.
  contextNote(date = new Date(this.now())) {
    const s = this.getSettings();
    const loc = this.location();
    const lines = ['[Live info added by the app]', `Local time: ${formatNow(date, this.timeZone)}`];
    if (loc) {
      lines.push(`Location: ${loc.name} (${loc.source === 'manual' ? 'set by the user' : 'approximate, from the internet connection'})`);
    } else if (!s.liveInternet) {
      lines.push('Location: unknown (the user turned off internet use)');
    } else {
      lines.push('Location: unknown (no internet connection)');
    }
    const w = this.usableWeather(loc);
    if (w) {
      const when = w.age > 2 * WEATHER_TTL ? `last updated ${ago(w.age)}, no newer data` : `as of ${w.observedAt || 'now'}`;
      lines.push(`Weather now in ${loc.short} (${when}): ${w.now}`);
      lines.push(...w.days.map((d) => `Forecast ${d}`));
    } else if (loc && s.liveInternet) {
      lines.push('Weather: not available right now (no internet connection or the weather service did not answer)');
    } else if (!s.liveInternet) {
      lines.push('Weather: not available (the user turned off internet use)');
    }
    return lines.join('\n');
  }
}

module.exports = { CITY_ALIASES, LiveInfo, describeWeather, weatherUrl, formatNow, named, WMO, LOCATION_PROVIDERS };
