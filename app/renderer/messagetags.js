'use strict';
// Drafts of a message the user asked Aeva to write (an email or a WhatsApp message):
//   <message_draft kind="email" to="sam@example.com" subject="Friday">body</message_draft>
//   <message_draft kind="whatsapp" to="+91 98765 43210">text</message_draft>
// Nothing is sent from these. Under the answer the app shows the draft, editable, with what the
// user can do with it: an email can be sent from their Gmail with Send, or opened in Gmail in
// Aeva's browser; a WhatsApp message opens in WhatsApp Web in Aeva's browser, typed into the chat
// box, for the user to press Send there. parse() lists them; display() puts a short line in the
// chat instead; strip() is what the voice says instead.
(function (root) {
  const TAG = /<message_draft\b([^>]*)>([\s\S]*?)<\/message_draft\s*>/gi;
  const OPEN_END = /<message_draft\b[\s\S]*$/i;
  const PARTIAL_END = /<\/?(m|me|mes|mess|messa|messag|message|message_\w*)?$/i;
  const MAX = 3;

  function readAttrs(s) {
    const out = {};
    String(s || '').replace(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g, (_m, k, a, b, c) => {
      out[k.toLowerCase()] = (a != null ? a : b != null ? b : c).trim();
      return '';
    });
    return out;
  }

  function toDraft(attrs, body) {
    const a = readAttrs(attrs);
    const kind = /whats/i.test(a.kind || '') ? 'whatsapp' : 'email';
    const text = String(body || '').trim().slice(0, 8000);
    if (!text) return null;
    return { kind, to: String(a.to || '').trim().slice(0, 200), subject: kind === 'email' ? String(a.subject || '').trim().slice(0, 200) : '', body: text };
  }

  function parse(text) {
    const out = [];
    for (const m of String(text || '').matchAll(TAG)) {
      const d = toDraft(m[1], m[2]);
      if (d) out.push(d);
      if (out.length >= MAX) break;
    }
    return out;
  }

  const esc = (s) => String(s).replace(/[<>*_`[\]]/g, ' ');
  const what = (d) => (d.kind === 'whatsapp' ? `💬 WhatsApp message${d.to ? ` to ${esc(d.to)}` : ''}` : `✉️ Email${d.to ? ` to ${esc(d.to)}` : ''}${d.subject ? `: “${esc(d.subject)}”` : ''}`);

  function display(text, { streaming = false } = {}) {
    let out = String(text || '').replace(TAG, (_m, attrs, body) => {
      const d = toDraft(attrs, body);
      return d ? `\n\n*${what(d)}, drafted below. Nothing is sent until you send it.*\n\n` : '';
    });
    if (streaming) out = out.replace(OPEN_END, '').replace(PARTIAL_END, '');
    return out;
  }

  function strip(text) {
    return String(text || '').replace(TAG, (_m, attrs) => (/whats/i.test(readAttrs(attrs).kind || '') ? ' The message is drafted below. ' : ' The email is drafted below. '))
      .replace(OPEN_END, '');
  }

  // Addresses for the buttons. A WhatsApp number: digits only, with the country code.
  function gmailCompose(d) {
    const q = new URLSearchParams({ view: 'cm', fs: '1', to: d.to || '', su: d.subject || '', body: d.body || '' });
    return `https://mail.google.com/mail/?${q}`;
  }
  function whatsappNumber(to) {
    const digits = String(to || '').replace(/[^\d+]/g, '');
    return /^\+?\d{8,15}$/.test(digits) ? digits.replace(/^\+/, '') : '';
  }
  function whatsappLink(d) {
    const n = whatsappNumber(d.to);
    return n ? `https://web.whatsapp.com/send?${new URLSearchParams({ phone: n, text: d.body })}` : 'https://web.whatsapp.com/';
  }

  const api = { parse, display, strip, gmailCompose, whatsappLink, whatsappNumber, MAX };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiMessageTags = api;
})(typeof self !== 'undefined' ? self : this);
