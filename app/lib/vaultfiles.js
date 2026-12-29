'use strict';
// Files and folders Aeva makes and changes in the vault's Files, from the tags in her answer
// (renderer/filetags.js). Everything stays encrypted in the vault. A file she replaces, changes,
// moves over or deletes is kept first in .versions/Files/…, so nothing is lost. Deleting always
// waits for the user's Confirm (main.js); so does everything when the question carried outside
// content (a web page, a mail, a document), which could hold instructions of its own.

const { applyEdits } = require('../renderer/worktags');

const FILES = 'Files';
const VERSIONS = '.versions';
const MAX_TEXT_FILES_IN_PROMPT = 3;
const TEXT_EXT = /\.(md|markdown|txt|text|csv|tsv|json|ya?ml|xml|html?|css|scss|js|mjs|cjs|ts|tsx|jsx|py|rb|php|java|kt|swift|c|h|cc|cpp|hpp|cs|go|rs|sh|zsh|bash|sql|ini|toml|cfg|conf|log|env|svg|tex|rtf|ics)$/i;

const MIME = { md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', xml: 'application/xml' };
const typeOf = (p) => MIME[(String(p).split('.').pop() || '').toLowerCase()] || 'text/plain';
const stamp = (t) => new Date(t).toISOString().replace(/[:T]/g, '-').slice(0, 19);

class VaultFiles {
  constructor({ vault, now = () => Date.now() }) {
    this.vault = vault;
    this.now = now;
  }

  get available() { return Boolean(this.vault && this.vault.exists() && this.vault.unlocked); }

  rel(p) { return `${FILES}/${p}`; }

  // Whether a file or folder is at this path already.
  has(p) { return Boolean(p && this.available && (this.vault.find(this.rel(p)) || this.isFolder(p))); }

  async keepVersion(rel) {
    if (!this.vault.find(rel)) return false;
    await this.vault.copy(rel, `${VERSIONS}/${rel} ${stamp(this.now())}`);
    return true;
  }

  isFolder(p) {
    const prefix = `${this.rel(p)}/`;
    return this.vault.list(prefix).length > 0;
  }

  // One operation: { op, ok, message?, replaced? }.
  async apply(o) {
    const fail = (message) => ({ ...summary(o), ok: false, message });
    if (!this.vault.exists()) return fail('set up the vault first');
    if (!this.vault.unlocked) return fail('the vault is locked');
    try {
      if (o.op === 'folder') {
        if (!this.isFolder(o.path)) await this.vault.writeText(`${this.rel(o.path)}/.folder`, '', 'text/plain');
        return { ...summary(o), ok: true };
      }
      if (o.op === 'file') {
        const rel = this.rel(o.path);
        if (this.isFolder(o.path)) return fail('a folder has that name');
        const replaced = await this.keepVersion(rel);
        await this.vault.writeText(rel, o.text, typeOf(o.path));
        return { ...summary(o), ok: true, replaced };
      }
      if (o.op === 'edit') {
        const rel = this.rel(o.path);
        const before = await this.vault.readText(rel);
        if (before == null) return fail('no such file');
        const r = applyEdits(before, o.edits);
        if (r.missed.length === o.edits.length) return fail('the text to change wasn\'t found');
        await this.keepVersion(rel);
        await this.vault.writeText(rel, r.text, this.vault.find(rel).type || typeOf(o.path));
        return { ...summary(o), ok: true, missed: r.missed.length, message: r.missed.length ? `${r.missed.length} change${r.missed.length > 1 ? 's' : ''} didn't match` : undefined };
      }
      if (o.op === 'move') {
        const from = this.rel(o.from);
        const to = this.rel(o.to);
        if (this.isFolder(o.from)) {
          // A whole folder: each file in it.
          const items = this.vault.list(`${from}/`);
          for (const it of items) if (this.vault.find(to + it.rel.slice(from.length))) return fail('something with that name is already there');
          for (const it of items) await this.vault.move(it.rel, to + it.rel.slice(from.length));
          return { ...summary(o), ok: true };
        }
        if (!this.vault.find(from)) return fail('no such file');
        if (this.vault.find(to)) return fail('something with that name is already there');
        await this.vault.move(from, to);
        return { ...summary(o), ok: true };
      }
      if (o.op === 'delete') {
        const rel = this.rel(o.path);
        if (this.isFolder(o.path)) {
          const items = this.vault.list(`${rel}/`);
          for (const it of items) { if (!it.rel.endsWith('/.folder')) await this.keepVersion(it.rel); await this.vault.remove(it.rel); }
          return { ...summary(o), ok: true };
        }
        if (!this.vault.find(rel)) return fail('no such file');
        await this.keepVersion(rel);
        await this.vault.remove(rel);
        return { ...summary(o), ok: true };
      }
      return fail('unknown');
    } catch (err) {
      return fail(err.message);
    }
  }

  // What the model is told about the vault's Files: the folders and files (newest first), and the
  // text of files the question names (so it can change them).
  async promptBlock(question = '', { maxFiles = 60, maxChars = 12000 } = {}) {
    if (!this.available) return '';
    const items = this.vault.list(`${FILES}/`).sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    const folders = new Set();
    const files = [];
    for (const it of items) {
      const p = it.rel.slice(FILES.length + 1);
      const parts = p.split('/');
      for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'));
      if (parts[parts.length - 1] !== '.folder') files.push({ path: p, size: it.size });
    }
    const q = String(question).toLowerCase();
    const named = files.filter((f) => TEXT_EXT.test(f.path) && f.size < 400000 && (q.includes(f.path.toLowerCase()) || q.includes(f.path.split('/').pop().toLowerCase())))
      .slice(0, MAX_TEXT_FILES_IN_PROMPT);
    const shownFiles = files.slice(0, maxFiles).map((f) => `- ${f.path}`);
    if (files.length > maxFiles) shownFiles.push(`- …and ${files.length - maxFiles} more`);
    const bodies = [];
    let room = maxChars;
    for (const f of named) {
      let t = (await this.vault.readText(this.rel(f.path))) || '';
      if (t.length > room) t = `${t.slice(0, Math.max(0, room - 60))}\n… (the rest is left out here)`;
      room -= t.length;
      bodies.push(`Contents of "${f.path}":\n\`\`\`\n${t}\n\`\`\``);
      if (room <= 200) break;
    }
    return [
      'Files in the vault (the user\'s private, encrypted files; you can make and change files and folders there):',
      folders.size ? `Folders: ${[...folders].sort().slice(0, 80).join(', ')}` : 'Folders: (none yet)',
      shownFiles.length ? `Files (newest first):\n${shownFiles.join('\n')}` : 'Files: (none yet)',
      ...bodies,
    ].join('\n');
  }
}

function summary(o) {
  return o.op === 'move' ? { op: 'move', from: o.from, to: o.to } : { op: o.op, path: o.path };
}

// How to use the tags, for the instructions. Whenever something is to be saved, the vault.
const RULES = ['Files and folders in the vault: when the user asks you to save, create, write, make or keep a file, document, page, code or project, or to make, rename, move or tidy folders, do it in the vault\'s Files with these tags (paths inside Files, folders separated by "/"):',
  '<vault_folder path="Projects/Website"/> makes a folder.',
  '<vault_file path="Projects/Website/index.html">the whole file</vault_file> creates a file or replaces it (the old version is kept).',
  '<vault_edit path="Projects/Website/index.html"><find>exact text now in the file</find><replace>new text</replace></vault_edit> changes part of a file; repeat find/replace pairs for several changes. Prefer this to rewriting a long file.',
  '<vault_move from="Old/name.txt" to="New/name.txt"/> renames or moves a file or folder.',
  '<vault_delete path="Drafts/old.txt"/> deletes, after the user confirms.',
  'Save to the vault, never to the computer\'s other folders, unless the user names another place. Put a project\'s files in one folder. After the tags, say in a sentence what you saved and where; don\'t repeat the files\' text in the chat. To change a file, its text must be shown to you below: if it isn\'t, ask the user to name the file.'].join('\n');

module.exports = { VaultFiles, RULES, FILES, TEXT_EXT };
