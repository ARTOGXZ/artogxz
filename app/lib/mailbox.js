'use strict';
// A small view of the Gmail inbox for the morning summary: the newest mails (read or not), each
// readable in full in Aeva, and three things that can be done to it: mark it read, archive it
// (Gmail: the Inbox label is taken off; the mail stays in All Mail) or reply (Aeva drafts it; the
// user sends). Nothing is ever deleted. Over IMAP with the same app password as the summary,
// through the network guard; only while the vault is unlocked (main.js).
const { ImapClient } = require('./imap');
const { parseMessage } = require('./mime');

const QUERY = 'in:inbox -category:promotions -category:social';

// "check mail", "check my email", "any new mail?", "what's in my inbox": shown from the Inbox here,
// not by opening the Mail app (main.js). "open mail" still opens the app.
const MAIL_CHECK = /^(?:(?:hey |ok )?aeva[,.]?\s*)?(?:(?:can you |could you |please |pls )?(?:check|show|read|see|look at|go through)(?: me)?(?: my| the| for)?(?: new| latest| unread| recent)? (?:e-?mails?|mails?|inbox|gmail)(?: for me)?(?: now| today)?|(?:any|do i have(?: any)?|is there(?: any)?|are there(?: any)?|got any|did i get(?: any)?) (?:new |unread )?(?:e-?mails?|mails?)(?: today| now)?|what'?s (?:new )?in my (?:inbox|mail|e-?mail|gmail))\s*(?:please|pls)?\s*[?.!]*$/i;
const isMailCheck = (text) => MAIL_CHECK.test(String(text || '').trim());

class Mailbox {
  // accounts: the SecretFile with { gmail: { user, password } }; imap: options for tests.
  constructor({ accounts, guard, imap = {}, log = () => {} }) {
    Object.assign(this, { accounts, guard, imap, log });
  }

  async session(fn) {
    const acct = this.accounts.get('gmail');
    if (!acct) throw new Error('Gmail isn\'t connected (Settings → Mail & Calendar)');
    const c = new ImapClient({ ...this.imap, guard: this.guard });
    try {
      await c.connect();
      await c.login(acct.user, acct.password);
      const out = await fn(c, acct);
      await c.logout();
      return out;
    } finally {
      c.close();
    }
  }

  // The newest `limit` mails in the inbox (Primary and Updates; not Promotions or Social).
  // Read-only: nothing is marked read by looking.
  recent(limit = 8) {
    return this.session(async (c, acct) => {
      await c.examine('INBOX');
      const uids = (await c.search(QUERY)).sort((a, b) => b - a).slice(0, Math.max(1, Math.min(20, limit)));
      const raw = await c.fetch(uids, 60000, { flags: true });
      return raw.map((r) => {
        const m = parseMessage(r.raw, { maxChars: 4000 });
        const search = m.messageId ? `#search/rfc822msgid%3A${encodeURIComponent(m.messageId)}` : '#inbox';
        return {
          uid: r.uid,
          from: m.from.name || m.from.address,
          address: m.from.address,
          subject: m.subject,
          snippet: m.text.replace(/\s+/g, ' ').slice(0, 140),
          text: m.text,
          unread: !(r.flags || []).some((f) => /^\\Seen$/i.test(f)),
          warning: m.warning || '',
          date: (r.date && !Number.isNaN(r.date.getTime()) ? r.date : m.date || new Date()).toISOString(),
          open: `https://mail.google.com/mail/?authuser=${encodeURIComponent(acct.user)}${search}`,
        };
      }).sort((a, b) => b.date.localeCompare(a.date));
    });
  }

  // 'read' (mark as read) or 'archive' (take the Inbox label off). uid: from recent().
  act(uid, what) {
    const n = Math.floor(Number(uid));
    if (!Number.isFinite(n) || n <= 0) return Promise.reject(new Error('no such mail'));
    if (!['read', 'archive'].includes(what)) return Promise.reject(new Error('unknown action'));
    return this.session(async (c) => {
      await c.select('INBOX');
      if (what === 'read') await c.command(`UID STORE ${n} +FLAGS.SILENT (\\Seen)`);
      else await c.command(`UID STORE ${n} -X-GM-LABELS.SILENT (\\Inbox)`);
      this.log(`[mailbox] ${what === 'read' ? 'marked a mail read' : 'archived a mail'}`);
      return { ok: true, message: what === 'read' ? 'Marked as read.' : 'Archived (it is still in All Mail).' };
    });
  }
}

module.exports = { Mailbox, QUERY, isMailCheck };
