'use strict';
// Runs JavaScript from the Work tab (renderer/work-ui.js) in a hidden page of its own:
// Chromium's sandbox, no Node, a separate in-memory session with every network request and
// permission refused, nothing kept. It is stopped after timeoutMs (an endless loop included:
// the page's process is ended). Returns { ok, output, ms }.

const MAX_OUTPUT = 20000;

// The user's code runs as an async function's body, so `await` and `return` work at the top; console output and
// the value it returns are collected.
function wrap(code) {
  return `(async () => {
  const __out = [];
  const __fmt = (a) => a.map((x) => { if (typeof x === 'string') return x; if (x instanceof Error) return x.stack || String(x); try { const j = JSON.stringify(x, null, 1); return j === undefined ? String(x) : j; } catch { return String(x); } }).join(' ');
  for (const k of ['log', 'info', 'debug', 'warn', 'error', 'table']) console[k] = (...a) => { __out.push((k === 'warn' || k === 'error' ? k + ': ' : '') + __fmt(a)); };
  try {
    // Compiled here, so a syntax error is reported with its message.
    const __f = new (async () => {}).constructor(${JSON.stringify(code)});
    const __r = await __f();
    if (__r !== undefined) __out.push('→ ' + __fmt([__r]));
  } catch (e) { __out.push('Error: ' + (e && e.stack ? e.stack.split('\\n').slice(0, 3).join('\\n') : String(e))); }
  return __out.join('\\n');
})()`;
}

let counter = 0;

async function run(code, { BrowserWindow, session, timeoutMs = 5000 }) {
  if (!code.trim()) return { ok: false, output: 'Nothing to run.' };
  const started = Date.now();
  const ses = session.fromPartition(`aeva-run-${++counter}`, { cache: false }); // in memory only
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(about|data):/.test(d.url) }));
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
  const w = new BrowserWindow({
    show: false, width: 400, height: 300,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, javascript: true, images: false, spellcheck: false },
  });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  let timer;
  const stop = () => {
    clearTimeout(timer);
    if (w.isDestroyed()) return;
    try { w.webContents.forcefullyCrashRenderer(); } catch { /* gone */ }
    w.destroy();
  };
  try {
    await w.loadURL('about:blank');
    const out = await Promise.race([
      w.webContents.executeJavaScript(wrap(code), true),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
    const ms = Date.now() - started;
    if (out === null) return { ok: false, output: `Stopped after ${Math.round(timeoutMs / 1000)} seconds (it may loop forever).`, ms };
    const text = String(out);
    return { ok: !/^Error: /m.test(text), output: text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n… (output cut)` : text || '(no output)', ms };
  } catch (err) {
    return { ok: false, output: `Error: ${err.message}`, ms: Date.now() - started };
  } finally {
    stop();
  }
}

module.exports = { run, wrap };
