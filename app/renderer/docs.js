'use strict';
// Reads the text of PDF and Word (.docx) files, so they can be attached like text files
// (long ones are read in parts; see app/lib/workflows.js). Nothing is changed or sent.
//   PDF:  pdf.js (Mozilla, Apache-2.0, vendor/pdfjs), page by page. Scanned PDFs (pictures
//         of pages, no text layer) give no text; there is no text recognition (OCR).
//   DOCX: a .docx file is a zip; word/document.xml holds the text in <w:t> elements.
//         Paragraphs, tabs, line breaks and table cells are kept. Older .doc files are not read.
(function (root) {
  // Where this file was loaded from, so pdf.js's worker is found next to it on the computer
  // (renderer/) and on the phone (/static/).
  const HERE = typeof document !== 'undefined' && document.currentScript ? document.currentScript.src : '';
  // ---------- zip (for .docx) ----------
  // inflateRaw(Uint8Array) -> Promise<Uint8Array>: raw DEFLATE, from the browser or Node.
  async function readZipEntry(bytes, name, inflateRaw) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    // The end-of-central-directory record is in the last 64 KB + 22 bytes.
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('not a zip file');
    const count = v.getUint16(eocd + 10, true);
    let p = v.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    for (let k = 0; k < count && p + 46 <= b.length; k++) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error('damaged zip file');
      const method = v.getUint16(p + 10, true);
      const csize = v.getUint32(p + 20, true);
      const nlen = v.getUint16(p + 28, true);
      const xlen = v.getUint16(p + 30, true);
      const clen = v.getUint16(p + 32, true);
      const local = v.getUint32(p + 42, true);
      const entry = dec.decode(b.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (entry !== name) continue;
      if (v.getUint32(local, true) !== 0x04034b50) throw new Error('damaged zip file');
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = b.subarray(start, start + csize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new Error(`unsupported compression (${method})`);
    }
    return null;
  }

  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const decodeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e] != null ? ENTITIES[e] : m;
  });

  // word/document.xml -> plain text: one line per paragraph, table cells joined with " | ".
  function docxText(xml) {
    const body = String(xml || '');
    const paragraph = (p) => {
      let out = '';
      for (const m of p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>/g)) {
        if (m[1] != null) out += decodeXml(m[1]);
        else if (m[0].startsWith('<w:tab')) out += '\t';
        else out += '\n';
      }
      return out;
    };
    const lines = [];
    // Tables: each row on one line. Everything else: one line per paragraph.
    const parts = body.split(/(<w:tbl>[\s\S]*?<\/w:tbl>)/);
    for (const part of parts) {
      if (part.startsWith('<w:tbl>')) {
        for (const row of part.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) || []) {
          const cells = (row.match(/<w:tc[ >][\s\S]*?<\/w:tc>/g) || []).map((c) => (c.match(/<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) || []).map(paragraph).join(' ').trim());
          lines.push(cells.join(' | '));
        }
      } else {
        for (const p of part.match(/<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) || []) lines.push(paragraph(p));
      }
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  async function readDocx(bytes, inflateRaw) {
    const xml = await readZipEntry(bytes, 'word/document.xml', inflateRaw);
    if (!xml) throw new Error('this is not a Word document (.docx)');
    return docxText(new TextDecoder().decode(xml));
  }

  // ---------- PDF (in the page only) ----------
  async function readPdf(bytes) {
    const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = HERE ? new URL('vendor/pdfjs/pdf.worker.min.mjs', HERE).href : 'vendor/pdfjs/pdf.worker.min.mjs';
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false });
    let doc;
    try {
      doc = await task.promise;
    } catch (err) {
      task.destroy();
      if (err && err.name === 'PasswordException') throw new Error('this PDF is protected with a password');
      throw new Error(`this PDF could not be read (${err && err.message ? err.message : err})`);
    }
    const pages = [];
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const content = await page.getTextContent();
        let text = '';
        for (const it of content.items) {
          if (typeof it.str !== 'string') continue;
          text += it.str;
          if (it.hasEOL) text += '\n';
          else if (it.str && !/\s$/.test(it.str)) text += ' ';
        }
        pages.push(text.replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim());
        page.cleanup();
      }
    } finally {
      task.destroy(); // frees the document and its worker
    }
    const withText = pages.filter((p) => p.length > 20).length;
    const text = pages.map((p, i) => `[Page ${i + 1}]\n${p}`).join('\n\n');
    return { text, pages: pages.length, pagesWithText: withText };
  }

  async function browserInflateRaw(data) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // What kind of document a file is, by its name or type.
  function kindOf(name, type) {
    if (/\.pdf$/i.test(name) || type === 'application/pdf') return 'pdf';
    if (/\.docx$/i.test(name) || type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
    return null;
  }

  const api = { readZipEntry, docxText, readDocx, readPdf, browserInflateRaw, kindOf, decodeXml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiDocs = api;
})(typeof self !== 'undefined' ? self : this);
