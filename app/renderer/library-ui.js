'use strict';
/* global $, el, pai, toast, PaiDocs, openVault, vaultTab: writable, vaultFolder: writable, renderVault, navStack */
// Settings → Knowledge library (main.js library:*): the offline encyclopedia (a Kiwix copy of
// Wikipedia, lib/encyclopedia.js) and the user's own documents (the vault's Files › Library
// folder, lib/library.js). Also reads PDF and Word files for the library when main.js asks.

let libraryEditions = null; // [{ id, label, about, file, date, size }] from Kiwix, once per visit
let libraryShown = false;

const gb = (n) => `${(n / 1024 ** 3).toFixed(n >= 10 * 1024 ** 3 ? 0 : 1)} GB`;

function libRow(label, value) {
  const r = el('div', 'cell');
  r.append(el('span', 'label', label));
  if (value != null) r.append(el('span', 'value', value));
  return r;
}
function libButton(label, onclick, cls = 'cell accent') {
  const b = el('button', cls);
  b.append(el('span', 'label', label));
  b.onclick = onclick;
  return b;
}

async function renderLibraryPage(st) {
  const body = $('#library-body');
  if (!body) return;
  libraryShown = true;
  const s = st || await pai.library('status');
  if (!s) return;
  const e = s.encyclopedia || {};
  const d = e.download;
  body.replaceChildren();
  body.append(el('p', 'footnote', 'Two kinds of knowledge Aeva reads on this computer, so answers don\'t wait for the web: an offline Wikipedia for general knowledge, and your own documents.'));

  // ---------- the offline encyclopedia ----------
  body.append(el('p', 'group-title', 'Offline encyclopedia'));
  const g = el('div', 'group');
  if (e.info) {
    g.append(libRow(e.info.title, e.info.date ? `copy of ${e.info.date}` : ''));
    g.append(libRow('Articles', e.info.articles ? e.info.articles.toLocaleString() : '—'));
    g.append(libRow('Size on the drive', gb(e.info.size)));
  } else if (e.error) {
    g.append(libRow('Could not be opened', ''));
    g.append(el('p', 'footnote', e.error));
  }
  if (d && (d.state === 'downloading' || d.state === 'checking')) {
    const pct = d.total ? Math.floor((d.got / d.total) * 100) : 0;
    g.append(libRow(d.state === 'checking' ? 'Checking the file…' : `Downloading ${d.file}`, d.state === 'checking' ? '' : `${gb(d.got)} of ${gb(d.total)} (${pct}%)`));
    if (d.state === 'downloading') g.append(libButton('Stop (you can resume later)', async () => { await pai.library('stop'); }, 'cell danger'));
  } else if (d && (d.state === 'failed' || d.state === 'stopped')) {
    g.append(libRow(d.state === 'stopped' ? 'Download stopped' : 'Download didn\'t work', ''));
    g.append(el('p', 'footnote', d.error || ''));
    g.append(libButton('Resume the download', () => startDownload(d.file, s)));
  }
  body.append(g);

  const busy = d && (d.state === 'downloading' || d.state === 'checking');
  if (!e.info && !busy) {
    const g2 = el('div', 'group');
    if (!libraryEditions) {
      g2.append(libRow('Looking up the editions on Kiwix…', ''));
      pai.library('editions').then((r) => {
        libraryEditions = r && r.editions ? r.editions : [];
        if (r && r.error) toast(`Kiwix's list could not be read: ${r.error}`, 'error');
        renderLibraryPage();
      });
    } else if (!libraryEditions.length) {
      g2.append(libRow('No editions found', ''));
    } else {
      for (const x of libraryEditions) {
        const b = libButton(`Download “${x.label}” (${x.size}B, ${x.date})`, () => {
          if (!window.confirm(`Download ${x.file} (${x.size}B) from Kiwix (mirror.download.kiwix.org) onto the drive? It goes straight to Kiwix, not through Hide my IP. It can be stopped and resumed, and is checked against Kiwix's checksum when done.`)) return;
          startDownload(x.file, s);
        });
        g2.append(b);
        g2.append(el('p', 'footnote', x.about));
      }
    }
    body.append(g2);
  }
  const g3 = el('div', 'group');
  g3.append(libButton('Open the encyclopedia folder', () => pai.library('openFolder'), 'cell'));
  if (e.info) {
    g3.append(libButton('Remove the encyclopedia', async () => {
      if (!window.confirm(`Delete ${e.info.file} (${gb(e.info.size)}) from the drive? You can download it again later.`)) return;
      await pai.library('remove');
      libraryEditions = null;
      renderLibraryPage();
    }, 'cell danger'));
  }
  body.append(g3);
  body.append(el('p', 'footnote', 'Before searching the web for something that doesn\'t change (history, science, places, people, how things work), Aeva looks it up here: an answer in a fraction of a second, even with no internet. News, prices and anything current still go to the web. “Introductions” editions hold the first section and info box of each article. You can also copy a .zim file from download.kiwix.org into the folder yourself.' + (s.webSearch ? '' : ' Web search is off, so every look-up uses this encyclopedia only.')));

  // ---------- the user's documents ----------
  body.append(el('p', 'group-title', 'Your documents'));
  const dc = s.docs || {};
  const g4 = el('div', 'group');
  if (dc.locked) {
    g4.append(libRow('Unlock the vault to use your documents', ''));
  } else {
    g4.append(libRow('Documents', `${dc.indexed} of ${dc.files} read`));
    g4.append(libRow('Passages', String(dc.passages)));
    if (dc.working) g4.append(libRow(`Reading ${dc.working}…`, ''));
    g4.append(libButton('Open the Library folder', () => {
      vaultTab = 'files';
      vaultFolder = 'Library';
      openVault();
      if (typeof renderVault === 'function') renderVault();
    }));
    g4.append(libButton('Read new and changed documents now', async () => { const r = await pai.library('update'); if (r && r.error) toast(r.error, 'error'); }, 'cell'));
  }
  body.append(g4);
  for (const x of dc.skipped || []) body.append(el('p', 'footnote', `Not read: ${x.name}: ${x.why}.`));
  if ((dc.cut || []).length) body.append(el('p', 'footnote', `Only the first part was read of: ${dc.cut.join(', ')} (very long).`));
  body.append(el('p', 'footnote', 'Put PDFs, Word (.docx), text, Markdown, CSV and web pages in the vault\'s Files › Library folder. Aeva reads each one once, on this computer, and keeps what it read encrypted in the vault. When a question is about something in them, the closest passages go with it, and Aeva says which document and page she used. Scanned PDFs without a text layer can\'t be read.'));
  // ---------- public guides (official documentation on the drive) ----------
  body.append(el('p', 'group-title', 'Guides'));
  const gd = s.guides || {};
  const g5 = el('div', 'group');
  g5.append(libRow('Guides', `${gd.indexed || 0} of ${gd.files || 0} read`));
  g5.append(libRow('Passages', String(gd.passages || 0)));
  if (gd.working) g5.append(libRow(`Reading ${gd.working}…${gd.progress != null ? ` ${gd.progress}%` : ''}`, ''));
  g5.append(libButton('Open the guides folder', async () => { const r = await pai.library('openGuides'); if (r && r.error) toast(r.error, 'error'); }));
  g5.append(libButton('Read new and changed guides now', async () => { await pai.library('updateGuides'); }, 'cell'));
  body.append(g5);
  body.append(el('p', 'footnote', 'Official documentation saved on the drive as Markdown or text files (Aeva System › data › library › guides), not in the vault, since it is public. Aeva reads new guides once, slowly so the computer stays cool, and then uses the closest passages when a question is about them, naming the guide and the page it came from.'));
}

async function startDownload(file, s) {
  let r = await pai.library('download', file);
  if (r && r.error === 'hiding-ip') {
    if (!window.confirm('Hide my IP is on. The encyclopedia is several GB, too large for Tor, so it would come straight from Kiwix\'s server, which then sees your IP address. Download it that way?')) return;
    r = await pai.library('download', file, { direct: true });
  }
  if (r && r.error) toast(r.error, 'error');
  renderLibraryPage(s);
}

pai.onLibrary((st) => {
  if (libraryShown && typeof navStack !== 'undefined' && navStack[navStack.length - 1] === 'library' && $('#sheet-settings') && !$('#sheet-settings').hidden) renderLibraryPage(st);
  const v = $('#v-library');
  if (v) {
    const d = st.encyclopedia && st.encyclopedia.download;
    v.textContent = d && d.state === 'downloading' && d.total ? `${Math.floor((d.got / d.total) * 100)}%` : st.encyclopedia && st.encyclopedia.info ? 'On' : '';
  }
});

// main.js asks the page to read a PDF or Word file from the Library (pdf.js runs only in a page).
pai.onLibraryExtract(async ({ id, name, type, bytes }) => {
  try {
    const kind = PaiDocs.kindOf(name, type);
    let text;
    if (kind === 'pdf') text = (await PaiDocs.readPdf(bytes)).text;
    else if (kind === 'docx') text = await PaiDocs.readDocx(bytes, PaiDocs.browserInflateRaw);
    else throw new Error('not a PDF or Word file');
    pai.libraryExtracted(id, { text: String(text || '') });
  } catch (err) {
    pai.libraryExtracted(id, { error: (err && err.message) || String(err) });
  }
});
