'use strict';
// SVG (Scalable Vector Graphics). In answers, a ```svg code block is shown as the picture it draws,
// with the code one click away (decorate). The picture is an <img> of a data: URL, so nothing in
// the SVG can run (no scripts, no links, no outside files). toDataUrl/toRaster are also used for
// SVG attachments and previews.
(function (root) {
  const looksLikeSvg = (t) => /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(String(t || ''));

  function toDataUrl(svg) {
    let t = String(svg || '').trim();
    // An SVG without the namespace isn't drawn as an image: add it.
    if (/<svg\b(?![^>]*\sxmlns=)/i.test(t)) t = t.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    const bytes = new TextEncoder().encode(t);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return `data:image/svg+xml;base64,${btoa(bin)}`;
  }

  // A raster copy (JPEG on white) for a model that sees images: at least 512 px on the long side.
  async function toRaster(svg, maxEdge = 1024) {
    const img = new Image();
    img.src = toDataUrl(svg);
    await img.decode();
    let w = img.naturalWidth || 512;
    let h = img.naturalHeight || 512;
    const k = Math.min(maxEdge / Math.max(w, h), Math.max(1, 512 / Math.max(w, h)));
    w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.9);
  }

  // Each ```svg block (or a code block that is an SVG) in a rendered answer becomes the picture,
  // with "Code" to show the SVG and the block's own buttons. onSave(svgText): an extra button.
  function decorate(bubble, { onSave = null } = {}) {
    if (!bubble) return;
    for (const pre of bubble.querySelectorAll('pre')) {
      if (pre.dataset.svgDone) continue;
      const code = pre.querySelector('code');
      const text = (code || pre).textContent;
      const isSvg = (code && /language-(svg|xml)\b/.test(code.className) && looksLikeSvg(text)) || looksLikeSvg(text);
      if (!isSvg || !/<\/svg>\s*$/i.test(text.trim())) continue;
      pre.dataset.svgDone = '1';
      const fig = document.createElement('figure');
      fig.className = 'svg-figure';
      const img = document.createElement('img');
      img.alt = 'Drawing';
      img.src = toDataUrl(text);
      img.onerror = () => { fig.classList.add('broken'); img.replaceWith(Object.assign(document.createElement('div'), { className: 'svg-broken', textContent: 'This SVG has a mistake and can\'t be drawn; the code is below.' })); pre.hidden = false; };
      const bar = document.createElement('div');
      bar.className = 'svg-bar';
      const show = document.createElement('button');
      show.type = 'button';
      show.textContent = 'Code';
      show.onclick = () => { pre.hidden = !pre.hidden; show.textContent = pre.hidden ? 'Code' : 'Hide code'; };
      bar.append(show);
      if (onSave) {
        const save = document.createElement('button');
        save.type = 'button';
        save.textContent = 'Save to vault';
        save.onclick = () => onSave(text);
        bar.append(save);
      }
      fig.append(img, bar);
      pre.before(fig);
      pre.hidden = true;
    }
  }

  const api = { looksLikeSvg, toDataUrl, toRaster, decorate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiSvg = api;
})(typeof self !== 'undefined' ? self : this);
