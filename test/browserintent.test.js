'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { refersToPage, siteSearch, sameAddress } = require('../app/lib/browserintent');
const { systemPrompt } = require('../app/lib/prompt');

test('questions about the page shown are recognised; others are not', () => {
  for (const q of ['summarize this page', 'click the first video', 'what am I looking at?', 'add it to the cart', 'what does this article say?', 'scroll down', 'what is on the page?'])
    assert.ok(refersToPage(q), q);
  for (const q of ['what is the capital of France?', 'tell me a joke', 'set a timer for 5 minutes', 'how are you'])
    assert.ok(!refersToPage(q), q);
});

test('site searches are built from the user\'s own words', () => {
  assert.deepStrictEqual(siteSearch('Aeva, play lofi beats on YouTube'), { site: 'youtube', query: 'lofi beats', url: 'https://www.youtube.com/results?search_query=lofi+beats', play: true });
  assert.strictEqual(siteSearch('search youtube for how to cook rice').url, 'https://www.youtube.com/results?search_query=how+to+cook+rice');
  assert.strictEqual(siteSearch('search for a desk lamp on amazon').url, 'https://www.amazon.in/s?k=a+desk+lamp');
  assert.strictEqual(siteSearch('look up quantum computing on wikipedia').play, false);
  for (const q of ['open spotify', 'play it on youtube', 'what is the capital of France', 'open youtube']) assert.strictEqual(siteSearch(q), null, q);
  assert.ok(sameAddress('https://youtube.com/results?search_query=a+b', 'https://www.youtube.com/results?search_query=a+b'));
  assert.ok(!sameAddress('https://www.youtube.com/results?search_query=a', 'https://www.youtube.com/results?search_query=b'));
});

test('the browser commands are offered whenever Aeva can use her browser, closed or open', () => {
  const base = { hw: { osName: 'macOS', totalRamGB: 16 }, plan: { tier: { label: 'Standard' }, model: { name: 'Gemma' } }, inputs: [], canAct: true, platform: 'darwin', linksInAeva: true };
  const p = systemPrompt({ ...base, canBrowse: true });
  assert.match(p, /browser_click/);
  assert.match(p, /It opens by itself when you open a page/);
  assert.doesNotMatch(systemPrompt({ ...base, canBrowse: false }), /browser_click/);
});
