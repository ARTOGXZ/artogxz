'use strict';
// Models sometimes write math notation for simple symbols: "$\rightarrow$", "$\times$",
// "$25^\circ$C". Aeva has no math typesetting, so those showed as raw text. convert() turns
// a $…$ or \(…\) span into plain characters when everything in it is a known symbol, a
// number, a letter or simple punctuation. Anything else (real formulas, prices such as
// "$5 and $10") is left as written. Code (`…` and ``` blocks) is never touched.
(function (root) {
  const SYMBOLS = {
    rightarrow: '→', to: '→', leftarrow: '←', gets: '←', leftrightarrow: '↔', uparrow: '↑', downarrow: '↓',
    Rightarrow: '⇒', implies: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔', longrightarrow: '⟶', mapsto: '↦',
    times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', neq: '≠', ne: '≠',
    approx: '≈', sim: '∼', equiv: '≡', propto: '∝', infty: '∞', degree: '°', circ: '°', checkmark: '✓', ldots: '…', dots: '…', cdots: '⋯',
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π',
    sigma: 'σ', Sigma: 'Σ', tau: 'τ', phi: 'φ', omega: 'ω', Omega: 'Ω', sum: 'Σ', prod: '∏', partial: '∂', nabla: '∇',
    in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩', forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
    percent: '%', '%': '%', '$': '$', '&': '&', '#': '#', ',': ' ', ';': ' ', quad: ' ', qquad: '  ',
  };
  const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', n: 'ⁿ' };
  const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋' };
  const SPAN = /\$([^$\n]{1,60})\$|\\\(([^\n]{1,60}?)\\\)/g;

  // One math span to plain text, or null when it has something we don't know.
  function plain(src) {
    let s = src.trim();
    if (!s) return null;
    // A price ("$5 and $10") would look like a span: it needs at least one backslash command, ^ or _.
    if (!/[\\^_]/.test(s)) return null;
    s = s.replace(/\\text\{([^{}]*)\}|\\mathrm\{([^{}]*)\}/g, (_m, a, b) => a || b || '');
    s = s.replace(/\^\s*\\circ/g, '°').replace(/\^\s*\{\\circ\}/g, '°');
    let bad = false;
    s = s.replace(/\\([a-zA-Z]+|[%$&#,;])/g, (_m, name) => {
      if (Object.prototype.hasOwnProperty.call(SYMBOLS, name)) return SYMBOLS[name];
      bad = true;
      return '';
    });
    if (bad) return null;
    const script = (map) => (_m, a, b) => {
      const t = a != null ? a : b;
      const out = [...t].map((c) => map[c]);
      if (out.some((c) => !c)) { bad = true; return ''; }
      return out.join('');
    };
    s = s.replace(/\^\{([^{}]*)\}|\^(.)/g, script(SUP)).replace(/_\{([^{}]*)\}|_(.)/g, script(SUB));
    if (bad || /[\\{}^_]/.test(s)) return null;
    return s.replace(/\s+/g, ' ').trim();
  }

  // Tries a span at each "$" or "\(": when one isn't math (a price), the next "$" is tried, so
  // "costs $20, about $\approx$ 3 hours" still converts the second one.
  function convertText(text) {
    let out = '';
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === '$' || (c === '\\' && text[i + 1] === '(')) {
        SPAN.lastIndex = i;
        const m = SPAN.exec(text);
        if (m && m.index === i) {
          const p = plain(m[1] != null ? m[1] : m[2]);
          if (p != null) { out += p; i += m[0].length; continue; }
        }
      }
      out += c;
      i++;
    }
    return out;
  }

  // The whole answer: code blocks and inline code are kept as they are.
  function convert(text) {
    const t = String(text || '');
    if (!/\$|\\\(/.test(t)) return t;
    return t.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/).map((part, i) => (i % 2 ? part : convertText(part))).join('');
  }

  const api = { convert, plain };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiMath = api;
})(typeof self !== 'undefined' ? self : this);
