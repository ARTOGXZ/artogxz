'use strict';
// Google Calendar: sign-in and the few calls Aeva needs.
//
// Sign-in uses Google's own page in the user's normal browser (OAuth 2.0 for desktop
// apps, with PKCE): Aeva never sees the Google password. Google sends a one-time code to
// a local address on this computer (127.0.0.1, a random port, open for 5 minutes), and
// Aeva swaps it for a token. The token only allows calendar events
// (scope calendar.events): no mail, contacts or files. It is kept encrypted with the
// computer's key store (lib/secrets.js).
//
// The user brings their own OAuth client (a free Google Cloud project), so no one else's
// server is involved. All calls go through the network guard to Google only.
//
// Changing the calendar (add, move, delete) only happens after the user confirms it in
// the chat; see main.js.

const http = require('http');
const crypto = require('crypto');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const API = 'https://www.googleapis.com/calendar/v3';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events';

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const DONE_PAGE = (ok, text) => `<!doctype html><meta charset="utf-8"><title>Aeva</title><style>body{font:16px -apple-system,system-ui,sans-serif;display:grid;place-items:center;height:90vh;margin:0;color:#1d1d1f}p{max-width:420px;text-align:center}</style><p>${ok ? '✅' : '⚠️'} ${text}</p>`;

class GoogleCalendar {
  // accounts: SecretFile holding { gcal: { clientId, clientSecret, refreshToken, accessToken, expiresAt } }
  // fetch: the guarded fetch for 'google'. openBrowser(url): opens the user's browser.
  constructor({ accounts, fetch, openBrowser, now = () => Date.now(), tokenUrl = TOKEN_URL, api = API, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, log = () => {} }) {
    Object.assign(this, { accounts, fetch, openBrowser, now, tokenUrl, api, timeZone, log });
    this.pendingSignIn = null;
  }

  get account() { return this.accounts.get('gcal') || null; }
  get connected() { const a = this.account; return Boolean(a && a.refreshToken); }

  saveClient(clientId, clientSecret) {
    const id = String(clientId || '').trim();
    const secret = String(clientSecret || '').trim();
    if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id)) throw new Error('The client ID should end in .apps.googleusercontent.com.');
    if (!/^[\w-]{10,}$/.test(secret)) throw new Error('The client secret looks wrong.');
    this.accounts.set('gcal', { clientId: id, clientSecret: secret });
  }

  // Opens Google's sign-in page and waits (up to 5 minutes) for the answer.
  async signIn({ timeoutMs = 5 * 60 * 1000 } = {}) {
    const acct = this.account;
    if (!acct || !acct.clientId) throw new Error('Add the client ID and secret first.');
    if (this.pendingSignIn) this.pendingSignIn.cancel();
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(24));
    let server;
    const code = await new Promise((resolve, reject) => {
      let timer;
      const finish = (err, value) => {
        clearTimeout(timer);
        this.pendingSignIn = null;
        setTimeout(() => server.close(), 200);
        if (err) reject(err); else resolve(value);
      };
      server = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname !== '/' || u.searchParams.get('state') !== state) { res.writeHead(404); res.end(); return; }
        const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Referrer-Policy': 'no-referrer' };
        if (u.searchParams.get('error')) {
          res.writeHead(200, headers);
          res.end(DONE_PAGE(false, 'Google sign-in was cancelled. You can close this tab.'));
          finish(new Error('Google sign-in was cancelled.'));
          return;
        }
        res.writeHead(200, headers);
        res.end(DONE_PAGE(true, 'Aeva is connected to your Google Calendar. You can close this tab.'));
        finish(null, u.searchParams.get('code'));
      });
      server.on('error', (e) => finish(e));
      server.listen(0, '127.0.0.1', () => {
        const redirect = `http://127.0.0.1:${server.address().port}`;
        this.redirectUri = redirect;
        const url = `${AUTH_URL}?${new URLSearchParams({
          client_id: acct.clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPE,
          code_challenge: challenge, code_challenge_method: 'S256', state, access_type: 'offline', prompt: 'consent',
        })}`;
        timer = setTimeout(() => finish(new Error('Google sign-in timed out. Try again.')), timeoutMs);
        this.pendingSignIn = { cancel: () => finish(new Error('Sign-in cancelled.')) };
        Promise.resolve(this.openBrowser(url)).catch((e) => finish(e));
      });
    });
    const tok = await this.token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: this.redirectUri });
    if (!tok.refresh_token) throw new Error('Google did not give Aeva lasting access. Remove Aeva in your Google account\'s third-party access page, then sign in again.');
    this.accounts.set('gcal', { ...this.account, refreshToken: tok.refresh_token, accessToken: tok.access_token, expiresAt: this.now() + (tok.expires_in - 60) * 1000 });
    return true;
  }

  async token(params) {
    const acct = this.account;
    const res = await this.fetch(this.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ client_id: acct.clientId, client_secret: acct.clientSecret, ...params }).toString(),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (j.error === 'invalid_grant') {
        this.accounts.set('gcal', { clientId: acct.clientId, clientSecret: acct.clientSecret });
        throw new Error('Google Calendar access has ended (expired or removed). Sign in again in Settings → Mail & Calendar.');
      }
      throw new Error(`Google: ${j.error_description || j.error || `HTTP ${res.status}`}`);
    }
    return j;
  }

  async accessToken() {
    const acct = this.account;
    if (!acct || !acct.refreshToken) throw new Error('Google Calendar is not connected.');
    if (acct.accessToken && acct.expiresAt > this.now()) return acct.accessToken;
    const tok = await this.token({ grant_type: 'refresh_token', refresh_token: acct.refreshToken });
    this.accounts.set('gcal', { ...this.account, accessToken: tok.access_token, expiresAt: this.now() + (tok.expires_in - 60) * 1000 });
    return tok.access_token;
  }

  async call(method, path, body) {
    const res = await this.fetch(`${this.api}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return null;
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Google Calendar: ${(j.error && j.error.message) || `HTTP ${res.status}`}`);
    return j;
  }

  // Events between two Dates, as plain objects. Descriptions are left out: they can come
  // from strangers (invitations) and aren't needed.
  async list(from, to) {
    const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '50' });
    const j = await this.call('GET', `/calendars/primary/events?${q}`);
    return (j.items || []).filter((e) => e.status !== 'cancelled').map(toEvent);
  }

  today() {
    const start = new Date(this.now());
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return this.list(start, end);
  }

  async get(id) {
    return toEvent(await this.call('GET', `/calendars/primary/events/${encodeURIComponent(id)}`));
  }

  async add({ title, start, end, allDay = false, location = '' }) {
    const body = { summary: title, ...(location ? { location } : {}), ...timeFields(start, end, allDay, this.timeZone) };
    return toEvent(await this.call('POST', '/calendars/primary/events', body));
  }

  async move(id, { start, end, allDay = false }) {
    return toEvent(await this.call('PATCH', `/calendars/primary/events/${encodeURIComponent(id)}`, timeFields(start, end, allDay, this.timeZone)));
  }

  async remove(id) {
    await this.call('DELETE', `/calendars/primary/events/${encodeURIComponent(id)}`);
    return true;
  }

  async disconnect() {
    const acct = this.account;
    if (acct && (acct.refreshToken || acct.accessToken)) {
      try {
        await this.fetch(REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: acct.refreshToken || acct.accessToken }).toString() });
      } catch (err) {
        this.log(`[gcal] revoke: ${err.message}`);
      }
    }
    this.accounts.remove('gcal');
  }
}

function toEvent(e) {
  const allDay = Boolean(e.start && e.start.date);
  return {
    id: e.id,
    title: String(e.summary || '(no title)').slice(0, 200),
    start: allDay ? e.start.date : e.start && e.start.dateTime,
    end: allDay ? e.end && e.end.date : e.end && e.end.dateTime,
    allDay,
    location: String(e.location || '').slice(0, 200),
  };
}

// Local wall-clock times ("2026-11-30 15:00") as an RFC 3339 time with this computer's offset.
function localIso(s) {
  const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/);
  if (!m) throw new Error(`Not a date and time: "${s}"`);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  if (Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1) throw new Error(`Not a date and time: "${s}"`);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return `${m[1]}-${m[2]}-${m[3]}T${pad(m[4])}:${m[5]}:00${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

function timeFields(start, end, allDay, timeZone) {
  if (allDay) {
    const day = String(start).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`Not a date: "${start}"`);
    const next = new Date(`${String(end || start).slice(0, 10)}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return { start: { date: day }, end: { date: next.toISOString().slice(0, 10) } };
  }
  const s = localIso(start);
  const e = end ? localIso(end) : null;
  const endIso = e || new Date(new Date(s).getTime() + 60 * 60 * 1000).toISOString();
  if (new Date(endIso) <= new Date(s)) throw new Error('The end is before the start.');
  return { start: { dateTime: s, timeZone }, end: { dateTime: endIso, timeZone } };
}

module.exports = { GoogleCalendar, localIso, timeFields, toEvent, SCOPE, AUTH_URL };
