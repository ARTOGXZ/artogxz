'use strict';
// Finds the places the model points at in its answer and turns them into
// positions on the screenshot (0–1000 on each axis, from the top-left).
//
// The prompt asks for  <point x="X" y="Y">label</point>  on a 0–1000 scale.
// Small models don't always follow that exactly, so this also accepts:
//   <point x="X" y="Y" label="..."/>          (self-closing)
//   x/y given as pixels of the screenshot      (when either is above 1000)
//   x/y given as fractions                     (both 0–1 with decimals)
//   {"point": [Y, X], "label": "..."}          (the [y, x] order used by Gemini-family models)
(function (root) {
  const TAG = /<point\b([^>]*?)(?:\/>|>([\s\S]*?)<\/point>)/gi;
  const JSON_POINT = /\{\s*"point"\s*:\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]\s*,\s*"label"\s*:\s*"([^"]*)"\s*\}/g;

  function readAttrs(s) {
    const out = {};
    s.replace(/(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+))/g, (_m, k, a, b, c) => {
      out[k.toLowerCase()] = a != null ? a : b != null ? b : c;
      return '';
    });
    return out;
  }

  const clamp = (v) => Math.max(0, Math.min(1000, v));

  // Converts whatever scale the model used into 0–1000.
  function normalise(x, y, imageSize) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if ((x > 1000 || y > 1000) && imageSize && imageSize.width && imageSize.height) {
      return { x: clamp((x / imageSize.width) * 1000), y: clamp((y / imageSize.height) * 1000) };
    }
    if (x <= 1 && y <= 1 && (x % 1 !== 0 || y % 1 !== 0)) return { x: x * 1000, y: y * 1000 };
    return { x: clamp(x), y: clamp(y) };
  }

  const escapeMd = (s) => s.replace(/([\\[\]*_`])/g, '\\$1');

  // Returns the text with each point replaced by a "📍 label" marker, plus the points.
  // linkable: whether the markers can be clicked to show the point on screen.
  function extract(text, { imageSize = null, linkable = true } = {}) {
    const points = [];
    const marker = (label) => {
      const n = points.length - 1; // called right after the point is added
      const shown = `📍 ${escapeMd(label)}`;
      return linkable ? `[${shown}](#point-${n})` : `**${shown}**`;
    };
    let out = String(text || '').replace(TAG, (m, attrs, inner) => {
      const a = readAttrs(attrs);
      const label = String((inner != null ? inner : a.label) || '').replace(/<[^>]*>/g, '').trim();
      const p = normalise(parseFloat(a.x), parseFloat(a.y), imageSize);
      if (!p) return label;
      points.push({ ...p, label: label || `Step ${points.length + 1}` });
      return marker(points[points.length - 1].label);
    });
    out = out.replace(JSON_POINT, (m, y, x, label) => {
      const p = normalise(parseFloat(x), parseFloat(y), imageSize);
      if (!p) return m;
      points.push({ ...p, label: label.trim() || `Step ${points.length + 1}` });
      return marker(points[points.length - 1].label);
    });
    // While an answer is still streaming, hide a tag that isn't finished yet.
    out = out
      .replace(/<\/?([a-z]*)$/i, (m, p) => ('point'.startsWith(p.toLowerCase()) ? '' : m))
      .replace(/<point\b[^>]*$/i, '')
      .replace(/<point\b[^>]*>[^<]*$/i, '');
    return { text: out, points };
  }

  const api = { extract, normalise, readAttrs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiPoints = api;
})(typeof self !== 'undefined' ? self : this);
