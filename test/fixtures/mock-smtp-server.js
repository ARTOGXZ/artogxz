'use strict';
// A stand-in for Gmail's SMTP server (TLS from the start), for tests: it accepts one sign-in
// and records the mails it is given.
const tls = require('tls');

function startSmtp({ cert, user = 'me@gmail.com', password = 'abcdabcdabcdabcd' }) {
  const mails = [];
  const server = tls.createServer({ key: cert.key, cert: cert.cert }, (s) => {
    let state = 'cmd';
    let data = '';
    let mail = null;
    s.write('220 stand-in ESMTP ready\r\n');
    let buf = '';
    s.on('data', (d) => {
      buf += d.toString('utf8');
      if (state === 'data') {
        const end = buf.indexOf('\r\n.\r\n');
        if (end < 0) return;
        data = buf.slice(0, end);
        buf = buf.slice(end + 5);
        mail.raw = data;
        mails.push(mail);
        state = 'cmd';
        s.write('250 2.0.0 OK queued\r\n');
      }
      let i;
      while (state === 'cmd' && (i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (/^EHLO/i.test(line)) s.write('250-stand-in\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n');
        else if (/^AUTH PLAIN /i.test(line)) {
          const [, u, p] = Buffer.from(line.slice(11), 'base64').toString('utf8').split('\0');
          s.write(u === user && p === password ? '235 2.7.0 Accepted\r\n' : '535 5.7.8 Username and Password not accepted\r\n');
        } else if (/^MAIL FROM:/i.test(line)) { mail = { from: line.slice(10), to: [] }; s.write('250 OK\r\n'); }
        else if (/^RCPT TO:/i.test(line)) { mail.to.push(line.slice(8)); s.write('250 OK\r\n'); }
        else if (/^DATA/i.test(line)) { state = 'data'; s.write('354 Go ahead\r\n'); }
        else if (/^QUIT/i.test(line)) { s.end('221 Bye\r\n'); }
        else s.write('502 Not implemented\r\n');
      }
    });
    s.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, mails })));
}

module.exports = { startSmtp };
