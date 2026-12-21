'use strict';
const test = require('node:test');
const assert = require('node:assert');

test('mail: subjects and names sent as plain UTF-8 are read correctly; a bad date is no date', () => {
  const { parseMessage } = require('../app/lib/mime');
  const raw = Buffer.from('From: Café Ünal <a@b.in>\r\nSubject: Your order of ₹1,299 – shipped\r\nDate: nonsense\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nHello ₹', 'utf8');
  const m = parseMessage(raw);
  assert.strictEqual(m.subject, 'Your order of ₹1,299 – shipped');
  assert.strictEqual(m.from.name, 'Café Ünal');
  assert.strictEqual(m.text, 'Hello ₹');
  assert.strictEqual(m.date, null);
  // Old Latin-1 headers (not valid UTF-8) stay as they were.
  assert.strictEqual(parseMessage(Buffer.from('Subject: caf\xe9\r\n\r\nx', 'latin1')).subject, 'caf\xe9');
});

test('cancel: "reminder", "my reminders" or "all" as the name', () => {
  const { Actions } = require('../app/lib/actions');
  const make = () => {
    const a = new Actions({ platform: 'darwin', run: async () => '' });
    a.addTimer({ minutes: 5, label: 'Tea' });
    a.addReminder({ at: '23:59', text: 'Call Sam' });
    return a;
  };
  const kinds = (a) => a.list().map((t) => t.kind).sort().join();
  let a = make(); assert.strictEqual(a.cancelTimer('reminder')[0], true); assert.strictEqual(kinds(a), 'timer');
  a = make(); a.cancelTimer('my reminders'); assert.strictEqual(kinds(a), 'timer');
  a = make(); a.cancelTimer('all timers'); assert.strictEqual(kinds(a), 'remind');
  a = make(); a.cancelTimer('all'); assert.strictEqual(kinds(a), '');
  a = make(); a.cancelTimer(''); assert.strictEqual(kinds(a), 'remind');
  a = make(); a.cancelTimer('sam'); assert.strictEqual(kinds(a), 'timer');
  for (const x of [a]) for (const t of x.timers.values()) clearTimeout(t.handle);
});
