'use strict';
// Private numbers and keys in text that is about to leave this computer: a web search, a question to
// the online AI, an address Aeva opens, something she types on a page. Only forms that can be told
// apart reliably (check digits, fixed prefixes), so ordinary numbers stay as they are.

const digits = (s) => s.replace(/\D/g, '');

function luhn(d) {
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}
const isCard = (s) => {
  const d = digits(s);
  const form = /^(?:4\d{15}|4\d{12}|5[1-5]\d{14}|2(?:22[1-9]|2[3-9]\d|[3-6]\d\d|7[01]\d|720)\d{12}|3[47]\d{13}|3(?:0[0-5]|[68]\d)\d{11}|6(?:011|5\d\d|4[4-9]\d)\d{12}|(?:508|60[068]|652|65[0-9]|81|82)\d+)$/.test(d) && [13, 14, 15, 16].includes(d.length);
  return form && luhn(d);
};

// Aadhaar: 12 digits, the last a Verhoeff check digit.
const D = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]];
const P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]];
const isAadhaar = (s) => {
  const d = digits(s);
  return /^[2-9]\d{11}$/.test(d) && [...d].reverse().reduce((c, x, i) => D[c][P[i % 8][Number(x)]], 0) === 0;
};

const isIban = (s) => {
  const t = s.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(t)) return false;
  let r = 0;
  for (const c of t.slice(4) + t.slice(0, 4)) for (const x of (/\d/.test(c) ? c : String(c.charCodeAt(0) - 55))) r = (r * 10 + Number(x)) % 97;
  return r === 1;
};

const KINDS = [
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
  { name: 'access key', re: /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35}|glpat-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g },
  // "my password is Blue7!", "PIN: 4821": the word after it, when it has a digit or a sign in it.
  { name: 'password', re: /\b(pass(?:word|code|phrase)|pin(?: code| number)?|otp|cvv|cvc)(\s*(?:is|=|:)\s*)(["']?)((?=[^\s"']*[\d!@#$%^&*])[^\s"',;]{3,})/gi, part: 4 },
  { name: 'bank account number (IBAN)', re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g, ok: isIban },
  { name: 'card number', re: /(?<![\d.])\d(?:[ -]?\d){12,15}(?![\d.]?\d)/g, ok: isCard },
  { name: 'Aadhaar number', re: /(?<![\d.])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?![\d.]?\d)/g, ok: isAadhaar },
  { name: 'PAN (tax number)', re: /\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/g },
];

// -> { text, found: [names] }: each one replaced by "[card number removed]".
function redact(text) {
  let out = String(text == null ? '' : text);
  const found = new Set();
  for (const k of KINDS) {
    out = out.replace(k.re, (...m) => {
      if (k.ok && !k.ok(m[0])) return m[0];
      found.add(k.name);
      return k.part ? `${m[1]}${m[2]}[${k.name} removed]` : `[${k.name} removed]`;
    });
  }
  return { text: out, found: [...found] };
}

const find = (text) => redact(text).found;

// The same for an address, where a space is "+" or "%20".
function findInUrl(url) {
  let u = String(url || '');
  try { u = decodeURIComponent(u.replace(/\+/g, ' ')); } catch { /* as it is */ }
  return find(u.replace(/^https?:\/\/[^/?#]*/i, '').replace(/[/?&#]/g, ' '));
}

// Chat messages for the online AI: the text of each, redacted. Pictures can't be checked.
function redactMessages(messages) {
  const found = new Set();
  const one = (t) => { const r = redact(t); r.found.forEach((x) => found.add(x)); return r.text; };
  const out = (messages || []).map((m) => ({
    ...m,
    content: typeof m.content === 'string' ? one(m.content)
      : Array.isArray(m.content) ? m.content.map((p) => (p && p.type === 'text' ? { ...p, text: one(p.text) } : p)) : m.content,
  }));
  return { messages: out, found: [...found] };
}

module.exports = { redact, find, findInUrl, redactMessages };
