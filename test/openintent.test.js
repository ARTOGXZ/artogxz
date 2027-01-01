'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { wantsToOpen, linksIn, pickLink } = require('../app/lib/openintent');
const { systemPrompt } = require('../app/lib/prompt');

const ANSWER = 'Here is the link to the Akira Leather Jacket on the Crunchyroll Store: https://store.crunchyroll.com/products/akira-leather-jacket-5413505999024.html [1].';
const JACKET = 'https://store.crunchyroll.com/products/akira-leather-jacket-5413505999024.html';

test('finds web addresses without trailing punctuation or markdown brackets', () => {
  assert.deepStrictEqual(linksIn(ANSWER), [JACKET]);
  assert.deepStrictEqual(linksIn('See [the page](https://example.com/a). Or https://b.org/x?y=1, then.'), ['https://example.com/a', 'https://b.org/x?y=1']);
  assert.deepStrictEqual(linksIn('ftp://x.org javascript:alert(1) https://user:pw@evil.com/'), []);
});

test('"open it" after a link: the newest link (the screenshot case)', () => {
  assert.strictEqual(pickLink('So Can you open it please? In Uh', ['Opening the link for you now.', ANSWER, 'Yes, search for Crunchyroll and give me the link.']), JACKET);
  assert.strictEqual(pickLink('open the link', ['', 'old https://a.com/1', 'older https://b.com/2']), 'https://a.com/1');
  assert.strictEqual(pickLink('take me there', ['two links: https://a.com/1 and https://c.com/3']), 'https://c.com/3');
});

test('a site named in the question picks its link, even if older', () => {
  assert.strictEqual(pickLink('open crunchyroll', ['https://news.com/x', ANSWER]), JACKET);
});

test('no link offered when the question is not about opening a link', () => {
  assert.strictEqual(wantsToOpen('what is the price?'), false);
  assert.strictEqual(pickLink('what is the price?', [ANSWER]), null);
  assert.strictEqual(pickLink('open Spotify', [ANSWER]), null); // an app, and no link for it
  assert.strictEqual(pickLink('open that file', [ANSWER]), null);
  assert.strictEqual(pickLink('open it', ['no links here']), null);
});

test('the prompt says open_url uses the browser pane only when links open in Aeva', () => {
  const base = { hw: { osName: 'macOS', totalRamGB: 16 }, plan: { tier: { label: 'Standard' }, model: { name: 'Gemma' } }, inputs: [], canAct: true, platform: 'darwin' };
  assert.match(systemPrompt({ ...base, linksInAeva: true }), /open_url[^\n]*the pane next to the chat/);
  assert.doesNotMatch(systemPrompt({ ...base, linksInAeva: false }), /the pane next to the chat/);
});

const { asksAction, claimsAction, RESTATABLE } = require('../app/lib/openintent');
const DoTags = require('../app/renderer/dotags');
const { actionRules } = require('../app/lib/prompt');
const { Actions, missedPrompt, fromJson } = require('../app/lib/actions');

test('a missed command: asked for, and the answer claims it (the self-test case)', () => {
  assert.ok(asksAction('Open Safari.') && claimsAction('Opening Safari. Here it is to confirm'));
  assert.ok(asksAction('Eva open a new chat.') && claimsAction('Starting a new chat.'));
  assert.ok(asksAction('set a timer for 5 minutes') && claimsAction('Timer set for 5 minutes.'));
  // Not a command, or the answer doesn't claim one: nothing is restated.
  assert.ok(!asksAction('What does inflation mean?'));
  assert.ok(!claimsAction('Safari is a web browser made by Apple.'));
  assert.ok(!claimsAction('You can change it in the settings app.'));
});

test('restated commands never include links, files or browser commands', () => {
  for (const a of ['open_url', 'open_file', 'browser_open', 'browser_type', 'browser_click']) assert.ok(!RESTATABLE.includes(a), a);
  const m = missedPrompt('Open Safari.', 'Opening Safari.');
  assert.match(m[1].content, /The user asked: Open Safari\./);
  assert.deepStrictEqual(fromJson('{"action":"open_app","name":"Safari"}'), { action: 'open_app', name: 'Safari' });
  assert.strictEqual(fromJson('{"action":"none"}'), null);
});

test('new_chat: a known command, offered to the model, shown as "Start a new chat"', async () => {
  assert.deepStrictEqual(DoTags.parse('Starting a new chat. <do action="new_chat"/>'), [{ action: 'new_chat' }]);
  assert.strictEqual(DoTags.malformed('<do action="new_chat"/>').length, 0);
  assert.strictEqual(DoTags.describe({ action: 'new_chat' }), 'Start a new chat');
  assert.match(actionRules('darwin'), /action="new_chat"/);
  assert.deepStrictEqual(fromJson('{"action":"new_chat"}'), { action: 'new_chat' });
  const r = await new Actions({ platform: 'darwin', home: '/tmp', run: async () => ({ code: 0 }) }).perform({ action: 'new_chat' });
  assert.strictEqual(r.ok, true);
});

const { isBrowserApp, siteNamedIn, namedBrowser } = require('../app/lib/openintent');

test('browser apps: Aeva\'s browser unless the user names one', () => {
  for (const n of ['Safari', 'Google Chrome', 'the browser', 'web browser', 'Firefox']) assert.ok(isBrowserApp(n), n);
  for (const n of ['Spotify', 'Calculator', 'Notes']) assert.ok(!isBrowserApp(n), n);
  assert.strictEqual(namedBrowser('open youtube in Safari'), 'Safari');
  assert.strictEqual(namedBrowser('launch chrome'), 'Google Chrome');
  for (const q of ['open the browser', 'open youtube', 'on the edge of glory', 'play an opera on youtube', 'a brave new world']) assert.strictEqual(namedBrowser(q), '', q);
});

test('a site restated from "open youtube" only when the user said its name', () => {
  assert.ok(siteNamedIn('https://www.youtube.com', 'open youtube'));
  assert.ok(siteNamedIn('https://mail.google.com', 'open google mail'));
  assert.ok(!siteNamedIn('https://evil.example/steal?x=1', 'open youtube'));
  assert.ok(!siteNamedIn('https://www.youtube.com', 'open the browser'));
  assert.ok(!siteNamedIn('https://news.example.org/', 'show me the news'), 'a subdomain word is not the site\'s name');
  assert.ok(siteNamedIn('https://www.bbc.co.uk', 'open bbc'));
});

test('the prompt: no browser app unless named; Calculator, not Safari, as the app example; any app may be opened', () => {
  const rules = actionRules('darwin', [], [], true);
  assert.match(rules, /open_app" name="Calculator"/);
  // The 12B read "Only these exist" before a Spotify example as "only Spotify" and refused Calculator.
  assert.match(rules, /open any app on this computer by its name/);
  assert.doesNotMatch(rules, /Only these exist/);
  assert.doesNotMatch(rules, /open_app" name="Safari"/);
  assert.match(rules, /Don't open Safari, Chrome or another browser app unless the user names that app/);
});

const { claimsDone } = require('../app/lib/openintent');
test('an answer that says it is done, told from one that offers, explains or says it can\'t', () => {
  for (const a of ['I’ve set a 3 minute timer.', 'Timer set for 3 minutes.', 'Copied to your clipboard.', 'I have clicked Norway.', 'Done.']) assert.ok(claimsDone(a), a);
  for (const a of ['I can\'t turn Bluetooth on.', 'You could set a timer.', 'It wasn\'t copied to the clipboard.', 'Here is a haiku.', 'The timer has not been set.']) assert.ok(!claimsDone(a), a);
});
