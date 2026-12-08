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

const { isKnownSite, siteOf, placeQuestion } = require('../app/lib/browserintent');
const VC = require('../app/renderer/voiceconfirm');

test('detailed: place questions go to Maps; files, screen things and facts do not', () => {
  const maps = {
    'where is ARN Residency Bangalore': 'ARN Residency Bangalore',
    "Where's the nearest metro station?": 'the nearest metro station',
    'directions to Kempegowda airport': 'Kempegowda airport',
    'how do I get to MG Road': 'MG Road',
    'show Indiranagar on the map': 'Indiranagar',
    'Aeva, navigate to Cubbon Park': 'Cubbon Park',
  };
  for (const [q, place] of Object.entries(maps)) {
    const s = siteSearch(q);
    assert.ok(s && s.site === 'google maps', q);
    assert.strictEqual(s.query, place, q);
    assert.strictEqual(s.url, `https://www.google.com/maps/search/${encodeURIComponent(place)}`);
  }
  for (const q of ['where is my tax document', 'where is the settings button', 'where is it', 'where are my keys', 'what is the capital of France', 'where is the download'])
    assert.ok(!siteSearch(q) || siteSearch(q).site !== 'google maps', q);
  for (const q of ['Give me the location. The one in Bangalore.', 'what is the address?', 'how far is it from here', 'any good cafes nearby']) assert.ok(placeQuestion(q), q);
  for (const q of ['where is my tax document', 'tell me a joke', 'what is 2+2', 'where is the settings menu']) assert.ok(!placeQuestion(q), q);
});

test('detailed: well-known sites open without Confirm; strangers and redirects do not', () => {
  for (const u of ['https://duckduckgo.com/', 'https://www.google.com/maps', 'https://www.google.com/maps/search/ARN%20Residency', 'https://www.youtube.com/results?search_query=lofi',
    'https://en.wikipedia.org/wiki/Bangalore', 'https://www.amazon.in/s?k=lamp', 'https://mail.google.com/'])
    assert.ok(isKnownSite(u), u);
  for (const u of ['https://evil.com/', 'http://www.google.com/', 'https://www.google.com/url?q=https://evil.com', 'https://www.youtube.com/redirect?q=https%3A%2F%2Fevil.com',
    'https://www.google.com/search?q=x&continue=https://evil.com', 'https://google.com.evil.com/', 'https://user:pw@google.com/', 'https://www.google.com:8443/'])
    assert.ok(!isKnownSite(u), u);
});

test('detailed: the site the pane is on, for "search there"', () => {
  assert.deepStrictEqual(siteOf('https://www.google.com/maps/@12.98,77.67,14z'), { site: 'google maps', template: 'https://www.google.com/maps/search/{q}' });
  assert.strictEqual(siteOf('https://www.youtube.com/watch?v=1').site, 'youtube');
  assert.strictEqual(siteOf('https://www.google.com/search?q=x').site, 'google');
  assert.strictEqual(siteOf('https://example.com/'), null);
});

test('detailed: spoken yes/no with fillers, as speech-to-text writes them', () => {
  for (const t of ['Uh yes.', 'Uh, yes please.', 'Um yeah', 'Oh, okay go ahead.', 'Hmm, sure.', 'Well yes']) assert.strictEqual(VC.answer(t), 'yes', t);
  for (const t of ['Uh no.', 'Um, cancel', 'Oh no thanks']) assert.strictEqual(VC.answer(t), 'no', t);
  for (const t of ['Uh, what time is it?', 'um open YouTube', 'yes and then search for lamps']) assert.strictEqual(VC.answer(t), '', t);
});

test('an app that is really a website: its address; real apps stay apps', () => {
  const { websiteForApp } = require('../app/lib/browserintent');
  assert.strictEqual(websiteForApp('YouTube'), 'https://www.youtube.com');
  assert.strictEqual(websiteForApp('youtube.com'), 'https://www.youtube.com');
  assert.strictEqual(websiteForApp('Gmail app'), 'https://mail.google.com');
  assert.strictEqual(websiteForApp('Google Maps'), 'https://maps.google.com');
  for (const n of ['Spotify', 'WhatsApp', 'Calculator', 'Safari', 'Maps', '']) assert.strictEqual(websiteForApp(n), '', n);
});

test('"where is …" goes to the map only for a place; asking the way always does', () => {
  const { placeQuestion } = require('../app/lib/browserintent');
  for (const q of ['where is the digest of today?', 'where is my digest', 'where is today\'s news', 'where is my reminder', 'where is the problem in this code', 'where is it'])
    assert.ok(!siteSearch(q) && !placeQuestion(q), q);
  for (const q of ['Where is Koramangala?', 'where is the nearest pharmacy', 'where is the Eiffel Tower', 'directions to MG Road', 'show me Indiranagar on the map', 'give me the location of Lalbagh']) {
    assert.strictEqual(siteSearch(q).site, 'google maps', q);
    assert.ok(placeQuestion(q), q);
  }
});
