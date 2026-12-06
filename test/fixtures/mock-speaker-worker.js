'use strict';
// A stand-in for lib/speaker-worker.js (the native module can't run in the tests): a "voice print"
// from how often the sound crosses zero, so two tones of different pitch are two different people.
process.send({ type: 'ready', dim: 8 });
process.on('message', (m) => {
  if (!m || m.type !== 'embed') return;
  const s = m.samples;
  let z = 0;
  for (let i = 1; i < s.length; i++) if ((s[i - 1] < 0) !== (s[i] < 0)) z++;
  const f = z / s.length; // crossings per sample
  const v = Array.from({ length: 8 }, (_, k) => Math.cos(f * 40 * (k + 1)) + 0.05 * Math.sin(k));
  process.send({ type: 'embedding', id: m.id, v });
});
