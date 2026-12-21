'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../app/renderer/screens.js');

const LOGIN = 'device: iphone\naccent: #B45309\nlogo: TB\ntitle: Thrissur Bites\nsubtitle: Fresh bakes, delivered\nfield: Phone number\nsecure: Password\nbutton: Sign In\nlink: Forgot password?\ndivider: or\napple: Sign in with Apple\nbutton2: Create an account\nnote: By continuing you agree';

test('screens: an iPhone screen at its real size, with the status bar, home indicator and Apple sizes', () => {
  const r = S.render(LOGIN);
  assert.deepStrictEqual([r.width, r.height, r.unknown, r.overflow], [393, 852, [], false]);
  assert.match(r.svg, /viewBox="0 0 393 852"/);
  assert.match(r.svg, /<g id="status-bar"[\s\S]*9:41/);
  assert.match(r.svg, /id="home-indicator" x="129.5"/);
  // Full-width controls with 16-point margins; 50-point fields and buttons (more than the 44 minimum).
  assert.match(r.svg, /<g id="primary-button"><rect x="16" y="\d+" width="361" height="50" rx="12" fill="#B45309"/);
  assert.match(r.svg, /<g id="fields"><rect x="16" y="\d+" width="361" height="100"/);
  assert.match(r.svg, /font-size="34" font-weight="700"[^>]*>Thrissur Bites</);
  assert.match(r.svg, /system-ui, -apple-system/);
  // Every y position is used once in order: nothing drawn on top of another part.
  const ys = [...r.svg.matchAll(/<g id="(fields|primary-button|sign-in-with-apple|secondary-button)"><rect x="16" y="(\d+)" width="361" height="(\d+)"/g)].map((m) => [Number(m[2]), Number(m[3])]);
  for (let k = 1; k < ys.length; k++) assert.ok(ys[k][0] >= ys[k - 1][0] + ys[k - 1][1], `parts overlap: ${JSON.stringify(ys)}`);
});

test('screens: accent text keeps 4.5:1 contrast, light and dark; white or black text on the accent', () => {
  for (const bg of ['#F2F2F7', '#FFFFFF', '#000000', '#2C2C2E', '#1C1C1E']) for (const c of ['#B45309', '#007AFF', '#FFD60A', '#34C759', '#5E5CE6']) {
    assert.ok(S.ratio(S.readable(c, bg), bg) >= 4.5, `${c} on ${bg}`);
  }
  assert.match(S.render(`${LOGIN}\nappearance: dark`).svg, /<rect width="393" height="852" fill="#000000"/);
  assert.match(S.render('accent: #FFD60A\nbutton: Go').svg, /fill="#FFD60A"\/><text[^>]*fill="#000000"[^>]*>Go</);
});

test('screens: lists, toggles, navigation and tab bars; other devices; lines not understood are listed', () => {
  const r = S.render('nav: Orders\nback: Menu\nsearch: Search\nheading: Today\nrow: Croissant | ₹60\ntoggle: Notify me | off\ntabs: Home, *Orders, Profile\nmake it pop');
  assert.match(r.svg, /<g id="navigation-bar">[\s\S]*>Menu<[\s\S]*>Orders</);
  assert.match(r.svg, /<g id="list"><rect x="16" y="\d+" width="361" height="88"/);
  assert.match(r.svg, /<g id="tab-bar">/);
  assert.deepStrictEqual(r.unknown, ['make it pop']);
  const ipad = S.render('device: ipad\nbutton: Go');
  assert.deepStrictEqual([ipad.width, ipad.height], [820, 1180]);
  assert.match(ipad.svg, /<rect x="140" y="\d+" width="540" height="50"/, 'a readable column, centered');
  assert.match(S.render('title: <b>&"x"').svg, />&lt;b&gt;&amp;&quot;x&quot;</, 'text is escaped');
});

test('screens: web and landing page parts; other names for parts; labelled lines never vanish; long pages grow', () => {
  const page = 'device: web\nnav: Home Stay\nhero: Stay by the river | Rooms and home food | Book a stay\nsection: Rooms\ncard: Garden Room | Garden view | ₹2,400\ncard: River Room | Balcony | ₹3,200\ngallery: Veranda, Canoe, Lunch\nfooter: © Home Stay';
  const r = S.render(page);
  assert.deepStrictEqual([r.width, r.unknown, r.drawn], [1440, [], 6]);
  assert.match(r.svg, /<g id="hero">[\s\S]*>Stay by the river<[\s\S]*>Book a stay</);
  assert.match(r.svg, /<g id="cards">[\s\S]*Garden Room[\s\S]*River Room/);
  assert.match(r.svg, /<g id="gallery">/);
  assert.deepStrictEqual(S.parse('headline: Hi\ncta: Go\nmood board: calm').parts, [{ kind: 'title', value: 'Hi' }, { kind: 'button', value: 'Go' }, { kind: 'text', value: 'calm' }]);
  assert.strictEqual(S.render('device:').drawn, 0, 'a cut-off description draws nothing');
  const tall = S.render(`device: iphone\n${'card: Room | Nice | ₹1\n'.repeat(12)}`);
  assert.ok(tall.height > 852 && !tall.overflow, `a long page grows: ${tall.height}`);
  assert.doesNotMatch(S.FORMAT, /\*Orders|Thrissur/, 'no example values the model could copy');
});
