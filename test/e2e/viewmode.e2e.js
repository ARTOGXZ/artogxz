'use strict';
// End-to-end test of the browser pane's desktop/phone view button (not part of `npm test`):
//   NODE_PATH=/opt/node-tools/node_modules xvfb-run -a node test/e2e/viewmode.e2e.js
// Desktop: the page is laid out 1280 px wide and shrunk to fit the pane; phone: 400 px wide with a
// phone's browser name; the choice is kept.
const assert = require('assert');
const { _electron } = require('playwright'); const fs=require('fs'),os=require('os'),path=require('path'),http=require('http');
const REPO=path.join(__dirname,'..','..'); const root=fs.mkdtempSync(path.join(os.tmpdir(),'aeva-vm-'));
fs.mkdirSync(path.join(root,'Aeva System','models'),{recursive:true}); fs.mkdirSync(path.join(root,'Aeva System','data'),{recursive:true});
for (const f of ['gemma-4-E4B-it-Q4_0.gguf','mmproj-gemma-4-E4B-it-Q8_0.gguf']) fs.writeFileSync(path.join(root,'Aeva System','models',f),'x');
const engine=path.join(root,'engine'); fs.mkdirSync(engine); fs.writeFileSync(path.join(engine,'llama-server'),`#!/bin/sh\nexec node "${REPO}/test/fixtures/mock-llama-server.js" "$@"\n`,{mode:0o755});
(async()=>{ const srv=http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end(`<meta name="viewport" content="width=device-width"><body style="margin:0;font:28px sans-serif"><div style="background:linear-gradient(90deg,#f66,#66f);height:60px"></div><p id=w></p><p id=u style="font-size:16px"></p><script>const f=()=>{w.textContent='page width '+innerWidth;u.textContent=navigator.userAgent.includes('iPhone')?'iPhone browser':'desktop browser'};f();onresize=f</script></body>`);}); await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+srv.address().port+'/';
const app=await _electron.launch({executablePath:REPO+'/node_modules/electron/dist/electron',args:[REPO+'/app','--engine-dir='+engine,'--no-sandbox'],env:{...process.env,PORTABLE_AI_ROOT:root,MOCK_DEVICES:'Metal: Apple M4 (16384 MiB, 12000 MiB free)',PORTABLE_AI_TEST_KEYSTORE:'k'}});
const win=await app.firstWindow(); for(let i=0;i<60;i++){ if(await win.evaluate(()=>typeof app!=='undefined'&&app.phase).catch(()=>'')==='ready')break; await win.waitForTimeout(500);}
await win.evaluate(()=>openPanelAndFocus()); await win.evaluate(()=>pai.browserToggle(true)); await win.waitForTimeout(800);
const page = async () => app.evaluate(async ({ webContents }) => { for (const wc of webContents.getAllWebContents()) if (wc.getURL().startsWith('http')) return wc.executeJavaScript('w.textContent+" / "+u.textContent'); return null; });
await app.evaluate(async ({ webContents }, url) => { for (const wc of webContents.getAllWebContents()) if (!wc.getURL().startsWith('file:') && !wc.getURL().startsWith('devtools')) { try { await wc.loadURL(url); } catch {} } }, url);
await win.waitForTimeout(1200);
const d1 = await page(); assert.strictEqual(d1, 'page width 1280 / desktop browser'); console.log('ok - desktop: laid out 1280 px wide, shrunk to fit the pane');
await win.evaluate(()=>document.querySelector('#bw-view').click()); await win.waitForTimeout(2000);
assert.strictEqual(await page(), 'page width 400 / iPhone browser'); assert.strictEqual(await win.evaluate(()=>document.querySelector('#bw-view').getAttribute('aria-pressed')), 'true'); assert.strictEqual(await win.evaluate(()=>pai.getSettings().then((x)=>x.browserView)), 'phone'); console.log('ok - phone: 400 px wide with a phone\'s browser name; the choice is kept');
await win.evaluate(()=>document.querySelector('#bw-view').click()); await win.waitForTimeout(2000);
assert.strictEqual(await page(), 'page width 1280 / desktop browser'); console.log('ok - and back to desktop'); console.log('all view mode checks passed');
await app.close(); srv.close(); })().catch((e) => { console.error(e); process.exit(1); });
