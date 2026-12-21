'use strict';
// Turns a raw email into plain text that is safe to show and to give the model.
//
//   - Only text is kept. HTML is never rendered: it is turned into text here, so remote
//     images and tracking pixels are never loaded and scripts never run.
//   - Every link is removed (web addresses, mailto:, tel:), so nothing in Aeva can open
//     a link from a mail, and the model never sees one to repeat.
//   - Text hidden from the reader (display:none, tiny or invisible text, HTML comments) and
//     invisible characters (zero-width, text-direction overrides) are removed: they are a
//     common way to slip instructions to an AI past the person reading the mail.
//   - Gmail's check of the sender (SPF, DKIM, DMARC in Authentication-Results) and a few
//     signs of a faked sender are turned into a warning.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', rupee: '₹', middot: '·', bull: '•', zwnj: '', zwj: '', shy: '' };

function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return ''; }
    }
    const v = NAMED[e.toLowerCase()];
    return v == null ? m : v;
  });
}

function decodeBytes(buf, charset) {
  const cs = String(charset || 'utf-8').toLowerCase().replace(/^(x-|cp)/, (m) => (m === 'cp' ? 'windows-' : '')).replace(/^us-ascii$/, 'utf-8');
  try { return new TextDecoder(cs).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

function decodeQP(s) {
  const bytes = [];
  const text = String(s).replace(/=\r?\n/g, '');
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '=' && /^[0-9A-F]{2}$/i.test(text.slice(i + 1, i + 3))) { bytes.push(parseInt(text.slice(i + 1, i + 3), 16)); i += 2; } else bytes.push(text.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes);
}

// =?utf-8?B?...?= and =?utf-8?Q?...?= in headers.
function decodeWords(s) {
  return String(s || '')
    .replace(/(=\?[^?]+\?[BQ]\?[^?]*\?=)\s+(?==\?)/gi, '$1')
    .replace(/=\?([^?*]+)(?:\*[^?]*)?\?([BQ])\?([^?]*)\?=/gi, (_m, cs, enc, data) => {
      const buf = enc.toUpperCase() === 'B' ? Buffer.from(data, 'base64') : decodeQP(data.replace(/_/g, ' '));
      return decodeBytes(buf, cs);
    });
}

// Headers are read byte for byte (latin1). Many senders put UTF-8 straight into them (₹, é)
// instead of =?utf-8?…?= words: read those bytes as UTF-8, unless they aren't valid UTF-8.
function headerText(text) {
  const s = String(text);
  if (!/[\x80-\xff]/.test(s)) return s;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(s, 'latin1')); } catch { return s; }
}

function parseHeaders(text) {
  const headers = {};
  const unfolded = headerText(text).replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    (headers[k] = headers[k] || []).push(line.slice(i + 1).trim());
  }
  return headers;
}

// "text/plain; charset=utf-8; boundary=x" -> { type, params }
function parseContentType(v) {
  const parts = String(v || 'text/plain').split(';');
  const params = {};
  for (const p of parts.slice(1)) {
    const i = p.indexOf('=');
    if (i > 0) params[p.slice(0, i).trim().toLowerCase()] = p.slice(i + 1).trim().replace(/^"|"$/g, '');
  }
  return { type: parts[0].trim().toLowerCase(), params };
}

function splitHeaderBody(buf) {
  const s = buf.toString('latin1');
  let at = s.indexOf('\r\n\r\n');
  let skip = 4;
  if (at < 0) { at = s.indexOf('\n\n'); skip = 2; }
  if (at < 0) return { head: s, body: Buffer.alloc(0) };
  return { head: s.slice(0, at), body: buf.subarray(at + skip) };
}

// Collects the text/plain and text/html parts of a (possibly truncated) message.
function collectParts(buf, depth = 0, out = { plain: [], html: [] }) {
  const { head, body } = splitHeaderBody(buf);
  const h = parseHeaders(head);
  const ct = parseContentType((h['content-type'] || [])[0]);
  const disp = String((h['content-disposition'] || [])[0] || '').toLowerCase();
  if (ct.type.startsWith('multipart/') && ct.params.boundary && depth < 8) {
    const b = `--${ct.params.boundary}`;
    const s = body.toString('latin1');
    const pieces = s.split(b).slice(1);
    for (const piece of pieces) {
      if (piece.startsWith('--')) break;
      collectParts(Buffer.from(piece.replace(/^\r?\n/, ''), 'latin1'), depth + 1, out);
    }
    return out;
  }
  if (disp.startsWith('attachment')) return out;
  if (ct.type !== 'text/plain' && ct.type !== 'text/html') return out;
  const enc = String((h['content-transfer-encoding'] || [])[0] || '').toLowerCase();
  let raw;
  if (enc === 'base64') raw = Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  else if (enc === 'quoted-printable') raw = decodeQP(body.toString('latin1'));
  else raw = body;
  const text = decodeBytes(raw, ct.params.charset);
  (ct.type === 'text/html' ? out.html : out.plain).push(text);
  return out;
}

const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:\.\d+)?(?:px|pt|em|rem|%)?\s*(?:;|"|')|max-height\s*:\s*0(?:px)?\s*(?:;|"|')|opacity\s*:\s*0(?:\.0+)?\s*(?:;|"|')|mso-hide\s*:\s*all/i;

function htmlToText(html) {
  let s = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|head|title|template|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  // Elements styled to be invisible (best effort: same-name closing tag, up to 3 passes for nesting).
  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(/<(\w+)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (m, tag, attrs) => (HIDDEN_STYLE.test(attrs) || /\shidden(\s|>|=|$)/i.test(` ${attrs}`) ? ' ' : m));
  }
  s = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|section|article|blockquote)\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/t[dh]\s*>/gi, '  ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(s);
}

// Removes every link: web addresses, bare domains with a path, mailto: and tel: links.
function stripLinks(s) {
  return String(s)
    .replace(/\b(?:https?|ftp|file|mailto|tel|sms|javascript|data|ms-[\w-]+):[^\s<>"')\]]*/gi, ' ')
    .replace(/\bwww\.[^\s<>"')\]]+/gi, ' ')
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|in|net|org|io|co|ly|me|app|link|xyz|info|biz|page|site)\/[^\s<>"')\]]*/gi, ' ')
    .replace(/\[\s*\]|\(\s*\)|<\s*>/g, ' ');
}

// Zero-width characters, text-direction overrides and other invisible marks.
function stripInvisible(s) {
  return String(s).replace(/[­͏؜ᅟᅠ឴឵᠎​-‏‪-‮⁠-⁯ㅤ︀-️﻿ﾠ\u{e0000}-\u{e007f}]/gu, '');
}

function tidy(s) {
  return String(s).replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function parseAddress(v) {
  const s = decodeWords(v || '').trim();
  const m = s.match(/^(.*?)\s*<([^>]+)>\s*$/);
  const name = m ? m[1].replace(/^"|"$/g, '').trim() : '';
  const address = (m ? m[2] : s).trim().toLowerCase();
  return { name: stripInvisible(name), address };
}

const BRANDS = {
  Amazon: ['amazon.com', 'amazon.in', 'amazon.co.uk', 'amazon.de', 'amazonses.com'],
  Google: ['google.com', 'gmail.com', 'youtube.com'],
  LinkedIn: ['linkedin.com'],
  Apple: ['apple.com', 'icloud.com'],
  PayPal: ['paypal.com', 'paypal.in'],
  Microsoft: ['microsoft.com', 'outlook.com', 'live.com'],
  Flipkart: ['flipkart.com'],
  Netflix: ['netflix.com'],
};
const domainOf = (addr) => String(addr).split('@').pop().toLowerCase();
const ownedBy = (domain, list) => list.some((d) => domain === d || domain.endsWith(`.${d}`));

// Why the sender may be faked, or '' if nothing looks wrong.
function senderWarning(headers, from) {
  const auth = (headers['authentication-results'] || []).filter((v) => /mx\.google\.com/i.test(v)).join(' ').toLowerCase();
  if (/dmarc=fail/.test(auth)) return 'Gmail could not confirm this sender (DMARC failed).';
  if (auth && !/dkim=pass/.test(auth) && /spf=(fail|softfail)/.test(auth)) return 'Gmail could not confirm this sender (SPF failed, no DKIM).';
  const domain = domainOf(from.address);
  const inName = from.name.match(/[\w.+-]+@([\w-]+\.[\w.-]+)/);
  if (inName && inName[1].toLowerCase() !== domain) return `The name shows ${inName[0]}, but the mail came from ${domain}.`;
  for (const [brand, domains] of Object.entries(BRANDS)) {
    if (new RegExp(`\\b${brand}\\b`, 'i').test(from.name) && !ownedBy(domain, domains)) return `Says it is from ${brand}, but came from ${domain}.`;
  }
  return '';
}

// raw: Buffer of the message (may be cut off). Returns what the summary needs.
function parseMessage(raw, { maxChars = 4000 } = {}) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
  const { head } = splitHeaderBody(buf);
  const headers = parseHeaders(head);
  const from = parseAddress((headers.from || [])[0]);
  const parts = collectParts(buf);
  const plain = parts.plain.join('\n\n');
  // Some senders put "view this in a browser" alone in the plain part: prefer the HTML then.
  const body = plain.replace(/\s+/g, ' ').trim().length >= 80 || !parts.html.length ? plain : htmlToText(parts.html.join('\n'));
  const text = tidy(stripLinks(stripInvisible(body))).slice(0, maxChars);
  const subject = tidy(stripLinks(stripInvisible(decodeWords((headers.subject || [])[0] || '')))).slice(0, 300) || '(no subject)';
  return {
    from,
    subject,
    date: headers.date && !Number.isNaN(Date.parse(headers.date[0])) ? new Date(headers.date[0]) : null,
    messageId: String((headers['message-id'] || [])[0] || '').replace(/[<>\s]/g, ''),
    text,
    warning: senderWarning(headers, from),
    unsubscribe: Boolean(headers['list-unsubscribe']),
    headers,
  };
}

module.exports = { parseMessage, htmlToText, stripLinks, stripInvisible, decodeWords, decodeQP, parseAddress, senderWarning, decodeEntities };
