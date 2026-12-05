'use strict';
// Documents on the phone page, end to end in Chromium at iPhone size (not part of `npm test`:
// it needs a browser). Run: NODE_PATH=<folder with playwright> node test/e2e/phone-docs.e2e.js
// The real phone server (lib/remote.js) serves the real phone page; a paired "phone" picks a
// PDF, a Word file and a long text file; the text is read on the phone (pdf.js, docs.js) and
// sent; the test checks what reached the computer's chat handler.

const { chromium } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { RemoteServer } = require('../../app/lib/remote');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aeva-phone-docs-'));
const ok = (m) => console.log(`ok - ${m}`);

// A small PDF with one line of text (pdf.js rebuilds the offsets table, which isn't exact here).
function makePdf(file, line) {
  const stream = `BT /F1 18 Tf 72 720 Td (${line}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(file, out);
}

// A real .docx: a zip with word/document.xml (deflated).
function makeDocx(file, paragraphs) {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`;
  const entries = [['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'], ['word/document.xml', xml]];
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, text] of entries) {
    const raw = Buffer.from(text); const data = zlib.deflateRawSync(raw); const crc = zlib.crc32(raw); const n = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(n.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, n, data); centrals.push(central, n); offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(file, Buffer.concat([...locals, cd, end]));
}

(async () => {
  const pdf = path.join(dir, 'Report.pdf');
  const docx = path.join(dir, 'Plan.docx');
  const long = path.join(dir, 'Notes.txt');
  makePdf(pdf, 'Quarterly revenue was 42 crore');
  makeDocx(docx, ['Project Falcon starts in March.', 'Budget: 3 lakh.']);
  fs.writeFileSync(long, `${'A long line of meeting notes. '.repeat(800)}THE END`);

  const chats = [];
  const srv = new RemoteServer({
    dataDir: dir,
    staticDir: path.join(__dirname, '..', '..', 'app', 'renderer'),
    handlers: {
      state: () => ({ name: 'Aeva', phase: 'ready', model: 'Gemma 4 E4B', mode: 'Standard', photos: true, files: true, maxFileChars: 12000, voice: { ready: false }, vault: 'none', live: {} }),
      chat: async ({ history, reply }) => { chats.push(history); reply({ type: 'delta', content: 'Read them.' }); reply({ type: 'done', tokensPerSecond: 10 }); },
      tts: async () => ({ wav: Buffer.from('RIFF') }),
    },
  });
  const port = await srv.start(0);
  const base = `http://127.0.0.1:${port}`;
  const code = srv.currentCode().value;
  const res = await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', Origin: base }, body: JSON.stringify({ code }) });
  assert.strictEqual(res.status, 200);
  const [name, value] = res.headers.get('set-cookie').split(';')[0].split('=');

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await ctx.addCookies([{ name, value, url: base }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(base);
  await page.waitForSelector('#btn-doc:not([hidden])');
  ok('the document button shows on the phone (the computer\'s mode reads files)');

  await page.setInputFiles('#doc-file', [pdf, docx, long]);
  await page.waitForFunction(() => document.querySelectorAll('.doc-thumb').length === 3 && !document.querySelector('.doc-thumb.busy'), null, { timeout: 20000 });
  const chips = await page.$$eval('.doc-thumb', (n) => n.map((x) => x.innerText.replace(/\s+/g, ' ').replace('×', '').trim()));
  console.log('   waiting to send:', chips.join(' | '));
  assert.match(chips[0], /Report\.pdf PDF, 1 page/);
  assert.match(chips[1], /Plan\.docx Word document/);
  await page.screenshot({ path: path.join(dir, 'phone-docs.png') });
  ok('a PDF, a Word file and a text file were read on the phone');

  await page.fill('#input', 'Summarise these');
  await page.click('#btn-send');
  for (let i = 0; i < 40 && !chats.length; i++) await page.waitForTimeout(100);
  const last = chats[0][chats[0].length - 1];
  const texts = last.parts.filter((p) => p.type === 'text').map((p) => p.text);
  const docs = last.parts.filter((p) => p.type === 'document');
  assert.ok(texts.some((t) => /File "Report\.pdf" \(PDF, 1 page\):[\s\S]*Quarterly revenue was 42 crore/.test(t)), 'PDF text in the question');
  assert.ok(texts.some((t) => /File "Plan\.docx" \(Word document\):[\s\S]*Project Falcon starts in March\.\nBudget: 3 lakh\./.test(t)), 'Word text in the question');
  assert.ok(texts.some((t) => /File "Notes\.txt", long, read in parts:/.test(t)));
  assert.strictEqual(docs.length, 1);
  assert.strictEqual(docs[0].name, 'Notes.txt');
  assert.match(docs[0].text, /THE END$/);
  assert.ok(texts.includes('Summarise these'));
  ok('the computer got the PDF and Word text in the question, and the long file as a document to read in parts');
  await page.waitForSelector('.msg.user .doc-chip');
  const sent = await page.$$eval('.msg.user .doc-chip', (n) => n.map((x) => x.textContent));
  const bubble = await page.textContent('.msg.user .bubble');
  assert.deepStrictEqual(sent, ['📄 Report.pdf', '📄 Plan.docx', '📄 Notes.txt']);
  assert.strictEqual(bubble.trim(), 'Summarise these');
  await page.screenshot({ path: path.join(dir, 'phone-sent.png') });
  ok('the sent question shows the files as names, not their whole text');
  assert.deepStrictEqual(errors, []);
  await browser.close();
  await srv.stop();
  console.log(`all phone document checks passed (screenshots in ${dir})`);
})().catch((e) => { console.error(e); process.exit(1); });
