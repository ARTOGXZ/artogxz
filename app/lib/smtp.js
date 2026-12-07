'use strict';
// Sending one mail through Gmail's SMTP server (smtp.gmail.com, port 465, TLS from the
// start), signed in with the same address and app password as the morning summary's IMAP.
// Used only by automations (lib/automations.js) that the user set up; nothing else sends mail.
// Plain text, UTF-8, base64 body. The connection is checked by the network guard ('mail').

const tls = require('tls');
const crypto = require('crypto');

const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

// "=?UTF-8?B?...?=" for a header with non-ASCII text; plain otherwise. No line breaks.
function headerText(s) {
  const t = String(s || '').replace(/[\r\n]+/g, ' ').slice(0, 300);
  return /^[\x20-\x7e]*$/.test(t) ? t : `=?UTF-8?B?${Buffer.from(t, 'utf8').toString('base64')}?=`;
}

function buildMessage({ from, to, subject, text, date = new Date() }) {
  const body = Buffer.from(String(text || '').replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  return [
    `From: ${from}`, // the address alone: Gmail shows the account's own name (it is the user's mail, not Aeva's)
    `To: ${to.join(', ')}`,
    `Subject: ${headerText(subject)}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomBytes(12).toString('hex')}@aeva.local>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    'X-Mailer: Aeva',
    '',
    body,
  ].join('\r\n');
}

// opts: { host, port, user, password, to: [addresses], subject, text, guard, tlsOptions, timeoutMs }
// Resolves { ok: true, accepted: [...] }; rejects with a readable message.
function sendMail(opts) {
  const { host = 'smtp.gmail.com', port = 465, user, password, subject, text, guard, tlsOptions = {}, timeoutMs = 30000 } = opts;
  const to = [...new Set((opts.to || []).map((x) => String(x).trim()).filter(Boolean))];
  if (!user || !password) return Promise.reject(new Error('Gmail is not connected (Settings → Accounts).'));
  if (!to.length || to.some((x) => !ADDRESS.test(x))) return Promise.reject(new Error('A recipient address is not valid.'));
  if (to.length > 10) return Promise.reject(new Error('At most 10 recipients.'));
  try { if (guard) guard.allowSocket('mail', host); } catch (err) { return Promise.reject(err); }
  const message = buildMessage({ from: user, to, subject, text });
  return new Promise((resolve, reject) => {
    let buf = '';
    let waiter = null;
    let done = false;
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true, minVersion: 'TLSv1.2', ...tlsOptions });
    const finish = (err, value) => {
      if (done) return;
      done = true;
      socket.destroy();
      if (err) reject(err); else resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(new Error('Gmail did not answer in time.')));
    socket.on('error', (e) => finish(new Error(`Could not reach Gmail: ${e.message}`)));
    socket.on('close', () => finish(new Error('The connection to Gmail closed.')));
    // A complete reply: lines "250-..." then "250 ...".
    socket.on('data', (d) => {
      buf += d.toString('utf8');
      const lines = buf.split('\r\n');
      const last = lines.length >= 2 ? lines[lines.length - 2] : '';
      if (/^\d{3} /.test(last) && waiter) {
        const w = waiter;
        waiter = null;
        const reply = buf;
        buf = '';
        w(Number(last.slice(0, 3)), reply);
      }
    });
    const expect = (codes) => new Promise((res, rej) => {
      waiter = (code, reply) => (codes.includes(code) ? res(reply) : rej(Object.assign(new Error(reply.trim().split('\r\n').pop()), { code })));
    });
    const send = (line, codes) => { const p = expect(codes); socket.write(`${line}\r\n`); return p; };
    (async () => {
      await expect([220]);
      await send('EHLO aeva.local', [250]);
      try {
        await send(`AUTH PLAIN ${Buffer.from(`\0${user}\0${password}`, 'utf8').toString('base64')}`, [235]);
      } catch (err) {
        throw new Error(err.code === 535 ? 'Gmail did not accept the address or app password.' : `Gmail refused the sign-in: ${err.message}`);
      }
      await send(`MAIL FROM:<${user}>`, [250]);
      const accepted = [];
      for (const r of to) { await send(`RCPT TO:<${r}>`, [250, 251]); accepted.push(r); }
      await send('DATA', [354]);
      await send(`${message}\r\n.`, [250]);
      socket.write('QUIT\r\n');
      finish(null, { ok: true, accepted });
    })().catch((err) => finish(err));
  });
}

module.exports = { sendMail, buildMessage, headerText, ADDRESS };
