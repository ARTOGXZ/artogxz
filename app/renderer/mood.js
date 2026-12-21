'use strict';
// What Aeva (the little dumpling in the orb) shows, decided from what she is doing. No AI is
// asked: these are quick rules on what the app already knows, so it costs nothing.
//   activity({ text, status, skill, checking }) — while she answers: what the answer is doing
//     now. The tag the model is writing decides (<search>, <svg>, <work_doc>, <message_draft>,
//     <do …>, <vault_…>, <remember>/<forget>/<save>, <point>); a status line or the chosen skill when there is
//     no tag. null: she is just thinking or talking.
//   idle({ hour, idleMin, thermal, rand }) — while she waits: a short thing to do, picked by the
//     time of day and how long nobody has needed her (a nap after a long while, coffee in the
//     morning, yawns late at night, fanning herself when the computer is warm, else some sass).
//   waking(phase) — while the AI model is being started and loaded.
(function (root) {
  const ACTIVITIES = ['search', 'read', 'write', 'code', 'draw', 'mail', 'remind', 'act', 'files', 'memory', 'look', 'cool', 'wake'];
  const IDLE = ['side', 'roll', 'wink', 'look', 'hum', 'stretch', 'yawn', 'coffee', 'fan', 'nap'];
  const CODE_LANG = /^(js|javascript|ts|typescript|py|python|html|css|json|sh|bash|swift|kotlin|java|c|cpp|c\+\+|go|rust|rb|ruby|php|sql)$/i;
  const REMIND = /^(timer|reminder|remind|alarm|calendar|event|cancel_reminder|cancel_timer)/i;

  // The tags. A tag counts while it is being written and for a little while after it is closed
  // (LINGER characters), so a quick <do …/> still shows.
  const LINGER = 160;
  const TAGS = [
    ['search', /<search\b/gi, /<\/search\s*>/gi],
    ['draw', /<svg\b/gi, /<\/svg\s*>/gi],
    ['draw', /```svg\b/gi, /```svg[\s\S]*?\n```/gi],
    ['work', /<work_doc\b/gi, /<\/work_doc\s*>/gi],
    ['mail', /<message_draft\b/gi, /<\/message_draft\s*>/gi],
    ['do', /<do\b/gi, /<do\b[^>]*\/>|<\/do\s*>/gi],
    ['files', /<vault_\w+\b/gi, /<vault_\w+\b[^>]*\/>|<\/vault_\w+\s*>/gi],
    ['memory', /<(remember|forget|save)\b/gi, /<\/(remember|forget|save)\s*>/gi],
    ['look', /<point\b/gi, /<point\b[^>]*\/>|<\/point\s*>/gi],
  ];
  const lastIndex = (re, s) => { re.lastIndex = 0; let m; let at = -1; while ((m = re.exec(s))) at = m.index; return at; };

  function openTag(text) {
    const s = String(text || '').slice(-6000);
    let best = null;
    for (const [kind, open, close] of TAGS) {
      const o = lastIndex(open, s);
      if (o < 0) continue;
      close.lastIndex = o;
      const c = close.exec(s);
      if (c && c.index >= o && s.length - (c.index + c[0].length) > LINGER) continue; // done a while ago
      if (!best || o > best.at) best = { kind, at: o, tag: s.slice(o, o + 300) };
    }
    if (!best) return null;
    if (best.kind === 'work') {
      const lang = (best.tag.match(/\blang\s*=\s*["']?([\w+#-]+)/i) || [])[1] || '';
      const name = (best.tag.match(/\bname\s*=\s*["']([^"']+)/i) || [])[1] || '';
      if (lang === 'svg' || /\.svg$/i.test(name)) return 'draw';
      return CODE_LANG.test(lang) || /\.(js|ts|py|html|css|json|sh|swift|java|go|rs|rb|php|sql|c|cpp)$/i.test(name) ? 'code' : 'write';
    }
    if (best.kind === 'do') {
      const action = (best.tag.match(/\baction\s*=\s*["']?([\w-]+)/i) || [])[1] || '';
      return REMIND.test(action) ? 'remind' : 'act';
    }
    return best.kind;
  }

  function fromStatus(status) {
    const s = String(status || '');
    if (!s) return null;
    if (/looking at your screen/i.test(s)) return 'look';
    if (/cool down/i.test(s)) return 'cool';
    if (/^loading\b.*\bagain\b/i.test(s)) return 'wake';
    if (/^reading\b|summariz/i.test(s)) return 'read';
    if (/search|looking into|checking|making\s+“/i.test(s)) return 'search';
    return null;
  }

  function fromSkill(skill) {
    const id = String((skill && skill.id) || skill || '');
    if (id === 'design') return 'draw';
    if (id === 'script-writing') return 'write';
    if (id === 'find-open-file') return 'files';
    return null;
  }

  function activity({ text, status, skill, checking } = {}) {
    return openTag(text) || fromStatus(status) || (checking ? 'search' : null) || (String(text || '').trim() ? null : fromSkill(skill));
  }

  // rand: a number in [0, 1) (Math.random), passed in so tests can pick.
  function idle({ hour = 12, idleMin = 0, thermal = '', rand = Math.random() } = {}) {
    if (idleMin >= 15) return 'nap';
    if (thermal === 'warm' || thermal === 'hot' || thermal === 'critical') return rand < 0.6 ? 'fan' : 'side';
    const late = hour >= 23 || hour < 5;
    const morning = hour >= 6 && hour < 11;
    const table = late ? [['yawn', 4], ['nap', idleMin >= 5 ? 3 : 0], ['roll', 1], ['look', 1]]
      : morning ? [['coffee', 4], ['stretch', 2], ['hum', 1], ['wink', 1], ['side', 1]]
        : [['side', 3], ['roll', 2], ['wink', 2], ['look', 2], ['hum', 2], ['stretch', 1], ['yawn', idleMin >= 5 ? 2 : 0]];
    const total = table.reduce((n, [, w]) => n + w, 0);
    let r = rand * total;
    for (const [name, w] of table) { if ((r -= w) < 0) return name; }
    return table[0][0];
  }

  // Starting: asleep. Checking the computer: awake, looking around. Loading the model: coffee.
  function waking(phase) {
    return { starting: 'asleep', detecting: 'scan', loading: 'coffee', cooling: 'fan' }[phase] || null;
  }

  const api = { activity, idle, waking, openTag, fromStatus, ACTIVITIES, IDLE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiMood = api;
})(typeof self !== 'undefined' ? self : this);
