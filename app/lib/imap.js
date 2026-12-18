'use strict';
// A small, read-only IMAP client for Gmail: just enough for the morning summary.
//
//   - Connects only to the host the network guard allows (imap.gmail.com, port 993),
//     over TLS with the certificate checked. There is no plain-text fallback.
//   - Opens the inbox with EXAMINE (read-only) and fetches with BODY.PEEK, so nothing in
//     the mailbox changes: no mail is marked read, moved, deleted or sent.
//   - Uses Gmail's own search (X-GM-RAW), so Promotions and Social mail are left out by
//     Gmail and never downloaded.
//   - Only the first part of each mail is downloaded (maxBytes), which is where the text is;
//     attachments are not needed.
// There is no command here that can change or send mail.

const tls = require('tls');

const quote = (s) => {
  const v = String(s);
  if (/[\r\n\0]/.test(v)) throw new Error('Invalid characters.');
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
};

class ImapClient {
  constructor({ host = 'imap.gmail.com', port = 993, guard, tlsOptions = {}, timeoutMs = 30000, log = () => {} }) {
    Object.assign(this, { host, port, guard, tlsOptions, timeoutMs, log });
    this.buf = Buffer.alloc(0);
    this.seq = 0;
    this.waiting = null; // { tag, untagged: [], resolve, reject }
    this.socket = null;
  }

  connect() {
    try {
      if (this.guard) this.guard.allowSocket('mail', this.host);
    } catch (err) {
      return Promise.reject(err);
    }
    return new Promise((resolve, reject) => {
      const fail = (err) => { this.close(); reject(err); };
      this.socket = tls.connect({
        host: this.host, port: this.port, servername: this.host, rejectUnauthorized: true, minVersion: 'TLSv1.2', ...this.tlsOptions,
      });
      this.socket.setTimeout(this.timeoutMs, () => this.fail(new Error('Gmail did not answer in time.')));
      this.socket.on('error', (e) => (this.waiting ? this.fail(e) : fail(e)));
      this.socket.on('close', () => this.fail(new Error('The connection to Gmail closed.')));
      this.socket.on('data', (d) => this.onData(d));
      this.waiting = { tag: '*greeting*', untagged: [], resolve, reject: fail };
    });
  }

  fail(err) {
    const w = this.waiting;
    this.waiting = null;
    if (w) w.reject(err);
  }

  close() {
    if (this.socket) { this.socket.destroy(); this.socket = null; }
  }

  // Reads complete responses: lines, with {n} literals included as Buffers.
  onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    for (;;) {
      const r = readResponse(this.buf);
      if (!r) return;
      this.buf = this.buf.subarray(r.used);
      this.onResponse(r);
    }
  }

  onResponse(r) {
    const w = this.waiting;
    if (!w) return;
    if (w.tag === '*greeting*') {
      this.waiting = null;
      if (/^\* (OK|PREAUTH)/i.test(r.line)) w.resolve();
      else w.reject(new Error(`Gmail refused the connection: ${r.line.slice(0, 120)}`));
      return;
    }
    if (r.line.startsWith(`${w.tag} `)) {
      this.waiting = null;
      const rest = r.line.slice(w.tag.length + 1);
      if (/^OK/i.test(rest)) w.resolve(w.untagged);
      else w.reject(new Error(rest.replace(/^(NO|BAD)\s*/i, '').replace(/^\[[^\]]*\]\s*/, '') || 'Gmail refused the request.'));
      return;
    }
    w.untagged.push(r);
  }

  command(cmd) {
    if (!this.socket) return Promise.reject(new Error('Not connected.'));
    if (this.waiting) return Promise.reject(new Error('Busy.'));
    const tag = `A${++this.seq}`;
    return new Promise((resolve, reject) => {
      this.waiting = { tag, untagged: [], resolve, reject };
      this.socket.write(`${tag} ${cmd}\r\n`);
    });
  }

  async login(user, password) {
    try {
      await this.command(`LOGIN ${quote(user)} ${quote(password)}`);
    } catch (err) {
      throw new Error(/AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed/i.test(err.message)
        ? 'Gmail did not accept the address or app password.'
        : err.message);
    }
  }

  // Read-only. Returns the mailbox's message count.
  async examine(mailbox = 'INBOX') {
    const lines = await this.command(`EXAMINE ${quote(mailbox)}`);
    const exists = lines.map((r) => r.line.match(/^\* (\d+) EXISTS/i)).find(Boolean);
    return exists ? Number(exists[1]) : 0;
  }

  // Read-write (for marking read or archiving, lib/mailbox.js). Returns the message count.
  async select(mailbox = 'INBOX') {
    const lines = await this.command(`SELECT ${quote(mailbox)}`);
    const exists = lines.map((r) => r.line.match(/^\* (\d+) EXISTS/i)).find(Boolean);
    return exists ? Number(exists[1]) : 0;
  }

  // Gmail search syntax, e.g. 'in:inbox newer_than:1d -category:promotions'. Returns UIDs.
  async search(gmailQuery) {
    const lines = await this.command(`UID SEARCH X-GM-RAW ${quote(gmailQuery)}`);
    const out = [];
    for (const r of lines) {
      const m = r.line.match(/^\* SEARCH\b(.*)$/i);
      if (m) out.push(...m[1].trim().split(/\s+/).filter(Boolean).map(Number));
    }
    return out;
  }

  // The first maxBytes of each mail, without marking anything read.
  // flags: also the mail's flags (\Seen when read), for the mailbox preview.
  async fetch(uids, maxBytes = 200000, { flags = false } = {}) {
    if (!uids.length) return [];
    const set = uids.map((n) => String(Math.floor(Number(n)))).join(',');
    const lines = await this.command(`UID FETCH ${set} (UID${flags ? ' FLAGS' : ''} X-GM-MSGID X-GM-THRID X-GM-LABELS INTERNALDATE BODY.PEEK[]<0.${Math.floor(maxBytes)}>)`);
    const out = [];
    for (const r of lines) {
      if (!/^\* \d+ FETCH/i.test(r.line)) continue;
      const uid = r.line.match(/\bUID (\d+)/i);
      const msgid = r.line.match(/\bX-GM-MSGID (\d+)/i);
      const date = r.line.match(/\bINTERNALDATE "([^"]+)"/i);
      const labels = r.line.match(/\bX-GM-LABELS \(([^)]*)\)/i);
      const fl = r.line.match(/\bFLAGS \(([^)]*)\)/i);
      out.push({
        uid: uid ? Number(uid[1]) : null,
        gmailId: msgid ? msgid[1] : null,
        date: date ? new Date(date[1].replace(/^(\d+)-(\w+)-(\d+)/, '$2 $1 $3')) : null,
        labels: labels ? labels[1].match(/"[^"]*"|\S+/g) || [] : [],
        flags: fl ? fl[1].split(/\s+/).filter(Boolean) : [],
        raw: r.literals[0] || Buffer.alloc(0),
      });
    }
    return out;
  }

  async logout() {
    try { await this.command('LOGOUT'); } catch { /* closing anyway */ }
    this.close();
  }
}

// One complete response from the start of buf, or null if more data is needed.
// Returns { line, literals, used }: line has each literal replaced by "{n}".
function readResponse(buf) {
  let pos = 0;
  let line = '';
  const literals = [];
  for (;;) {
    const nl = buf.indexOf('\r\n', pos);
    if (nl < 0) return null;
    const part = buf.subarray(pos, nl).toString('latin1');
    const lit = part.match(/\{(\d+)\+?\}$/);
    if (!lit) {
      line += part;
      return { line: Buffer.from(line, 'latin1').toString('utf8'), literals, used: nl + 2 };
    }
    const n = Number(lit[1]);
    const start = nl + 2;
    if (buf.length < start + n) return null;
    line += part;
    literals.push(Buffer.from(buf.subarray(start, start + n)));
    pos = start + n;
  }
}

module.exports = { ImapClient, readResponse, quote };
