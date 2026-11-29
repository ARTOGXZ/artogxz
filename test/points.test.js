'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { extract } = require('../app/renderer/points');

test('reads the requested <point> format and makes clickable markers', () => {
  const r = extract('1. Select the frame <point x="512" y="300">Frame 1</point>\n2. Click <point x="955" y="88">Auto layout</point>.');
  assert.deepStrictEqual(r.points, [
    { x: 512, y: 300, label: 'Frame 1' },
    { x: 955, y: 88, label: 'Auto layout' },
  ]);
  assert.strictEqual(r.text, '1. Select the frame [📍 Frame 1](#point-0)\n2. Click [📍 Auto layout](#point-1).');
});

test('accepts self-closing tags, single quotes and unquoted numbers', () => {
  const r = extract('<point x=100 y=\'200\' label="Layers"/> and <point y="50" x="60">Assets</point>');
  assert.deepStrictEqual(r.points.map((p) => [p.x, p.y, p.label]), [[100, 200, 'Layers'], [60, 50, 'Assets']]);
});

test('converts pixel and fractional coordinates to the 0–1000 scale', () => {
  const px = extract('<point x="1200" y="450">Share</point>', { imageSize: { width: 1600, height: 900 } });
  assert.deepStrictEqual([px.points[0].x, px.points[0].y], [750, 500]);
  const frac = extract('<point x="0.25" y="0.5">Here</point>');
  assert.deepStrictEqual([frac.points[0].x, frac.points[0].y], [250, 500]);
});

test('accepts the [y, x] JSON style used by Gemini-family models', () => {
  const r = extract('{"point": [120, 880], "label": "Prototype tab"}');
  assert.deepStrictEqual(r.points, [{ x: 880, y: 120, label: 'Prototype tab' }]);
});

test('hides an unfinished tag while the answer is still streaming', () => {
  assert.strictEqual(extract('Click here <point x="51').text, 'Click here ');
  assert.strictEqual(extract('Click here <point x="51" y="20">Auto la').text, 'Click here ');
});

test('without a screenshot of the screen the markers are plain text', () => {
  const r = extract('<point x="1" y="2">Logo</point>', { linkable: false });
  assert.strictEqual(r.text, '**📍 Logo**');
});

test('ignores tags without usable coordinates and escapes Markdown in labels', () => {
  const r = extract('<point>Nothing</point> <point x="5" y="5">[Menu]*</point>');
  assert.strictEqual(r.points.length, 1);
  assert.strictEqual(r.text, 'Nothing [📍 \\[Menu\\]\\*](#point-0)');
});
