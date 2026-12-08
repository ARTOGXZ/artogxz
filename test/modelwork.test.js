'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { ModelWork } = require('../app/lib/modelwork');

test('model work: what the model did in the last hour, largest first', () => {
  let t = 0;
  const w = new ModelWork({ now: () => t });
  assert.strictEqual(w.text(), 'The model has not worked in the last hour.');
  w.add('answer', 120000); w.add('answer', 60000); w.add('listening', 4000); w.add('listening', 5000); w.add('nonsense', 1000);
  t = 1000;
  assert.strictEqual(w.text(), 'In the last hour the model worked 3.2 min: answering you 3.0 min (2 times); checking sounds the wake word picked up 9 s (2 times); other 1 s (1 time).');
  assert.strictEqual(w.count('listening'), 2);
  t = 61 * 60 * 1000;
  assert.strictEqual(w.text(), 'The model has not worked in the last hour.', 'older work drops out');
  w.add('answer', 0);
  assert.strictEqual(w.summary().calls, 0, 'nothing for no time');
});
