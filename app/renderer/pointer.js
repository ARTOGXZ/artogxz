'use strict';
// Draws the points passed in the URL hash: {points: [{x, y, label}], seconds}.
// x and y are 0–1000 across this window, which covers the whole screen.
(function () {
  let data = { points: [], seconds: 14 };
  try { data = JSON.parse(decodeURIComponent(location.hash.slice(1))); } catch { /* nothing to show */ }
  const W = window.innerWidth;
  const H = window.innerHeight;
  const many = data.points.length > 1;
  const nodes = data.points.map((p, i) => {
    const x = (p.x / 1000) * W;
    const y = (p.y / 1000) * H;
    const el = document.createElement('div');
    el.className = 'pt';
    if (x > W - 380) el.classList.add('flip-x'); // label on the left near the right edge
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    // A pulsing circle with a dot at the spot, and the label beside it.
    el.innerHTML = '<div class="ring"></div><div class="dot"></div><div class="label"></div>';
    const label = el.querySelector('.label');
    if (many) {
      const n = document.createElement('span');
      n.className = 'num';
      n.textContent = String(i + 1);
      label.append(n);
    }
    label.append(document.createTextNode(p.label));
    document.body.append(el);
    return el;
  });
  // Show steps one after another so the order is clear.
  nodes.forEach((el, i) => setTimeout(() => el.classList.add('on'), 120 + i * 450));
  setTimeout(() => nodes.forEach((el) => el.classList.add('off')), (data.seconds || 14) * 1000);
})();
