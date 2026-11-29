'use strict';
// A stand-in for Google's token endpoint and the Calendar API (the parts lib/gcal.js uses).
// It checks the PKCE verifier, the bearer token and the calendar calls, and keeps events
// in memory. Run on its own (for the app tests): node mock-google-server.js <dir>
// writes <dir>/google.json with { port }.

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function startGoogle({ events = [] } = {}) {
  const state = { codes: new Map(), access: new Set(), refresh: new Set(), events: [...events], log: [] };
  // The test's stand-in for the browser registers the code it "got" from Google.
  state.issueCode = (challenge) => {
    const code = crypto.randomBytes(8).toString('hex');
    state.codes.set(code, challenge);
    return code;
  };
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(obj == null ? '' : JSON.stringify(obj)); };
      state.log.push(`${req.method} ${u.pathname}`);
      if (u.pathname === '/token') {
        const p = new URLSearchParams(body);
        if (p.get('client_id') !== 'test-client.apps.googleusercontent.com' || p.get('client_secret') !== 'GOCSPX-testsecret') { send(401, { error: 'invalid_client' }); return; }
        if (p.get('grant_type') === 'authorization_code') {
          const challenge = state.codes.get(p.get('code'));
          const ok = challenge && crypto.createHash('sha256').update(p.get('code_verifier') || '').digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === challenge;
          if (!ok) { send(400, { error: 'invalid_grant' }); return; }
          state.codes.delete(p.get('code'));
          const access = `at-${crypto.randomBytes(6).toString('hex')}`;
          const refresh = `rt-${crypto.randomBytes(6).toString('hex')}`;
          state.access.add(access); state.refresh.add(refresh);
          send(200, { access_token: access, refresh_token: refresh, expires_in: 3599, token_type: 'Bearer' });
          return;
        }
        if (p.get('grant_type') === 'refresh_token') {
          if (!state.refresh.has(p.get('refresh_token'))) { send(400, { error: 'invalid_grant' }); return; }
          const access = `at-${crypto.randomBytes(6).toString('hex')}`;
          state.access.add(access);
          send(200, { access_token: access, expires_in: 3599, token_type: 'Bearer' });
          return;
        }
        send(400, { error: 'unsupported_grant_type' });
        return;
      }
      const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
      if (!state.access.has(auth)) { send(401, { error: { message: 'Invalid Credentials' } }); return; }
      const m = u.pathname.match(/^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?$/);
      if (!m) { send(404, { error: { message: 'Not found' } }); return; }
      const id = m[1] && decodeURIComponent(m[1]);
      if (req.method === 'GET' && id) {
        const e = state.events.find((x) => x.id === id);
        if (!e) send(404, { error: { message: 'Not Found' } }); else send(200, e);
      } else if (req.method === 'GET') {
        const min = new Date(u.searchParams.get('timeMin'));
        const max = new Date(u.searchParams.get('timeMax'));
        const at = (e) => new Date(e.start.dateTime || `${e.start.date}T00:00:00`);
        send(200, { items: state.events.filter((e) => at(e) >= min && at(e) < max).sort((a, b) => at(a) - at(b)) });
      } else if (req.method === 'POST') {
        const e = { id: `ev${state.events.length + 1}`, status: 'confirmed', ...JSON.parse(body) };
        state.events.push(e);
        send(200, e);
      } else if (req.method === 'PATCH') {
        const e = state.events.find((x) => x.id === id);
        if (!e) { send(404, { error: { message: 'Not Found' } }); return; }
        Object.assign(e, JSON.parse(body));
        send(200, e);
      } else if (req.method === 'DELETE') {
        const i = state.events.findIndex((x) => x.id === id);
        if (i < 0) { send(410, { error: { message: 'Resource has been deleted' } }); return; }
        state.events.splice(i, 1);
        send(204, null);
      } else send(405, {});
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, state })));
}

// A stand-in for the user's browser: "signs in" and follows Google's redirect back to Aeva.
function fakeBrowser(state) {
  return async (url) => {
    const u = new URL(url);
    const code = state.issueCode(u.searchParams.get('code_challenge'));
    const back = `${u.searchParams.get('redirect_uri')}/?${new URLSearchParams({ code, state: u.searchParams.get('state') })}`;
    setTimeout(() => http.get(back, (r) => r.resume()), 20);
  };
}

module.exports = { startGoogle, fakeBrowser };

if (require.main === module) {
  const dir = process.argv[2];
  const today = new Date();
  const at = (h) => { const d = new Date(today); d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0); return d.toISOString(); };
  startGoogle({ events: [{ id: 'standup', status: 'confirmed', summary: 'Team stand-up', start: { dateTime: at(10) }, end: { dateTime: at(10.5) } }] }).then(({ port, state }) => {
    fs.writeFileSync(path.join(dir, 'google.json'), JSON.stringify({ port }));
    // The app test signs in through this: it asks for a code, then visits Aeva's address.
    http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      const code = state.issueCode(u.searchParams.get('code_challenge'));
      res.end(`${u.searchParams.get('redirect_uri')}/?${new URLSearchParams({ code, state: u.searchParams.get('state') })}`);
    }).listen(0, '127.0.0.1', function () { fs.writeFileSync(path.join(dir, 'google-browser.json'), JSON.stringify({ port: this.address().port })); });
    setInterval(() => fs.writeFileSync(path.join(dir, 'google-events.json'), JSON.stringify(state.events)), 300);
  });
}
