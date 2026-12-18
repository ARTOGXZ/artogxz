'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../app/renderer/messagetags');
const { systemPrompt } = require('../app/lib/prompt');

const EMAIL = 'Here is a draft.\n<message_draft kind="email" to="sam@example.com" subject="Friday review">Hi Sam,\n\nSee you Friday at 3.\n\nArto</message_draft>';
const WA = 'Sure.\n<message_draft kind="whatsapp" to="+91 98765 43210">Running 10 minutes late!</message_draft>';

test('drafts are read from the answer, at most 3', () => {
  assert.deepStrictEqual(M.parse(EMAIL), [{ kind: 'email', to: 'sam@example.com', subject: 'Friday review', body: 'Hi Sam,\n\nSee you Friday at 3.\n\nArto' }]);
  assert.deepStrictEqual(M.parse(WA), [{ kind: 'whatsapp', to: '+91 98765 43210', subject: '', body: 'Running 10 minutes late!' }]);
  assert.strictEqual(M.parse(EMAIL.repeat(5)).length, 3);
  assert.deepStrictEqual(M.parse('<message_draft kind="email"></message_draft>'), []);
});

test('the chat shows a line instead, and the voice doesn\'t read the draft out', () => {
  assert.match(M.display(EMAIL), /\*✉️ Email: “Friday review”, drafted below\. Nothing is sent until you send it\.\*/); // no address: the card shows it, checked
  assert.doesNotMatch(M.display(EMAIL), /See you Friday/);
  assert.strictEqual(M.display('Writing it now. <message_draft kind="email" to="a@b.c">Hi', { streaming: true }), 'Writing it now. ');
  assert.match(M.strip(EMAIL), /The email is drafted below\./);
  assert.doesNotMatch(M.strip(EMAIL), /See you Friday/);
});

test('the Gmail and WhatsApp addresses for the buttons', () => {
  const [e] = M.parse(EMAIL);
  const g = new URL(M.gmailCompose(e));
  assert.strictEqual(g.hostname, 'mail.google.com');
  assert.deepStrictEqual([g.searchParams.get('to'), g.searchParams.get('su'), g.searchParams.get('body')], ['sam@example.com', 'Friday review', 'Hi Sam,\n\nSee you Friday at 3.\n\nArto']);
  const [w] = M.parse(WA);
  const u = new URL(M.whatsappLink(w));
  assert.deepStrictEqual([u.hostname, u.pathname, u.searchParams.get('phone'), u.searchParams.get('text')], ['web.whatsapp.com', '/send', '919876543210', 'Running 10 minutes late!']);
  assert.strictEqual(M.whatsappLink({ to: 'Mom', body: 'hi' }), 'https://web.whatsapp.com/');
  assert.strictEqual(M.whatsappNumber('12'), '');
  // Without the country code: not used (98 would be read as Iran's code); said so instead.
  assert.strictEqual(M.whatsappNumber('98765 43210'), '');
  assert.strictEqual(M.localNumber('98765 43210'), true);
  assert.strictEqual(M.whatsappNumber('0091 98765 43210'), '919876543210');
  assert.strictEqual(M.whatsappNumber('919876543210'), '919876543210');
  assert.strictEqual(M.localNumber('Mom'), false);
});

test('the model is told how to draft, and never to say it was sent', () => {
  const p = systemPrompt({ hw: { osName: 'macOS', totalRamGB: 16 }, plan: { tier: { label: 'Standard' }, model: { name: 'Gemma' } }, inputs: [], canAct: true, platform: 'darwin' });
  assert.match(p, /<message_draft kind="email"/);
  assert.match(p, /Never say it was sent/);
});

test('a drafted address or number the user never gave is left out (the model invented "your_manager@cred.com")', () => {
  const M = require('../app/renderer/messagetags');
  const known = M.contactsIn('write a mail to my manager for a sick leave. Sam is sam.lee@example.com, call +91 98765 43210');
  assert.deepStrictEqual(known, ['sam.lee@example.com', '919876543210']);
  const invented = M.parse('<message_draft kind="email" to="your_manager@cred.com" subject="Sick Leave">Dear…</message_draft>', { known });
  assert.deepStrictEqual([invented[0].to, invented[0].guessed], ['', true]);
  const given = M.parse('<message_draft kind="email" to="Sam.Lee@example.com" subject="Hi">Hi</message_draft>', { known });
  assert.deepStrictEqual([given[0].to, Boolean(given[0].guessed)], ['Sam.Lee@example.com', false]);
  const mixed = M.parse('<message_draft kind="email" to="sam.lee@example.com, boss@cred.com" subject="Hi">Hi</message_draft>', { known });
  assert.deepStrictEqual([mixed[0].to, mixed[0].guessed], ['sam.lee@example.com', true]);
  const wa = M.parse('<message_draft kind="whatsapp" to="+91 98765 43210">On my way</message_draft><message_draft kind="whatsapp" to="+1 555 0100 222">Hi</message_draft>', { known });
  assert.deepStrictEqual(wa.map((d) => [d.to, Boolean(d.guessed)]), [['+91 98765 43210', false], ['', true]]);
  // Without a list (an older answer), nothing is changed.
  assert.strictEqual(M.parse('<message_draft kind="email" to="x@y.com">Hi</message_draft>')[0].to, 'x@y.com');
  // The chat line doesn't repeat the address (it may be made up; the card shows it, checked).
  assert.doesNotMatch(M.display('<message_draft kind="email" to="your_manager@cred.com" subject="Sick Leave">Dear…</message_draft>'), /cred\.com|manager/);
});

test('the gaps a model leaves in a draft ("[Manager\'s Name]") are found; links and checkboxes are not gaps', () => {
  const M = require('../app/renderer/messagetags');
  assert.deepStrictEqual(M.placeholders("Dear [Manager's Name],\nI am unwell.\nRegards,\n[Your Name]\n[Your Name]"), ["[Manager's Name]", '[Your Name]']);
  assert.deepStrictEqual(M.placeholders('See [the doc](https://x.y) and [ ] done, [x] done'), []);
  assert.deepStrictEqual(M.placeholders('Hi Sam, see you Friday.'), []);
});
