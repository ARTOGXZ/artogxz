'use strict';
// Dictation notes: what the user says after "Aeva, take a note", word for word, in a plain
// text file on this computer: Documents/Aeva Notes/<date>.txt (one file per day; each
// dictation starts with the time). This is the only place Aeva writes files outside the
// drive, and it only ever adds to these files: it never changes or deletes anything.
//
// The words come from the model hearing the recording (or, in Basic mode, the separate
// speech-to-text), not from the model's answer, so they are not reworded.

const fs = require('fs');
const path = require('path');

const MAX_PIECE = 10000; // characters per spoken piece

// "Stop", "that's all", "end the note": said on its own, it ends the dictation. Said at the
// end of a longer piece, only the longer forms count ("the bus stop" stays in the note).
const STOP_ALONE = /^\W*(stop|done|finish(ed)?|that'?s (all|it)|end (the )?note|stop (the )?(dictation|dictating|note|taking (a )?notes?))\W*$/i;
const STOP_AT_END = /[\s,;:-]+(that'?s all|end (the )?note|stop (the )?(dictation|dictating|note|taking (a )?notes?))\W*$/i;

const pad = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// One spoken piece -> { text to keep, whether it ends the dictation }.
function splitStop(raw) {
  const text = String(raw || '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_PIECE);
  if (!text) return { text: '', stop: false };
  if (STOP_ALONE.test(text)) return { text: '', stop: true };
  const m = text.match(STOP_AT_END);
  if (m) return { text: text.slice(0, m.index).trim(), stop: true };
  return { text, stop: false };
}

class Notes {
  constructor({ home = require('os').homedir(), openPath = null, now = () => new Date() } = {}) {
    this.dir = path.join(home, 'Documents', 'Aeva Notes');
    this.openPath = openPath;
    this.now = now;
    this.sessions = new Map(); // id -> { file, started, wrote }
    this.nextId = 1;
  }

  // A new dictation. Nothing is written until something is said.
  start() {
    const started = this.now();
    const id = this.nextId++;
    this.sessions.set(id, { file: path.join(this.dir, `${dayOf(started)}.txt`), started, wrote: false });
    return { id, file: this.sessions.get(id).file };
  }

  // Adds a spoken piece to the note. Returns { ok, file, text, stop }.
  add(id, raw) {
    const s = this.sessions.get(Number(id));
    if (!s) return { ok: false, error: 'that note was already finished' };
    const { text, stop } = splitStop(raw);
    if (!text) return { ok: true, file: s.file, text: '', stop };
    fs.mkdirSync(this.dir, { recursive: true });
    let head = '';
    if (!s.wrote) {
      const exists = fs.existsSync(s.file) && fs.statSync(s.file).size > 0;
      head = `${exists ? '\n' : ''}— ${pad(s.started.getHours())}:${pad(s.started.getMinutes())} —\n`;
      s.wrote = true;
    }
    fs.appendFileSync(s.file, `${head}${text}\n`);
    return { ok: true, file: s.file, text, stop };
  }

  // Ends a dictation; opens the note if anything was written (TextEdit, Notepad…).
  async finish(id, { open = true } = {}) {
    const s = this.sessions.get(Number(id));
    if (!s) return { ok: false };
    this.sessions.delete(Number(id));
    if (!s.wrote) return { ok: true, wrote: false };
    if (open && this.openPath) {
      const err = await this.openPath(s.file);
      if (err) return { ok: true, wrote: true, file: s.file, error: err };
    }
    return { ok: true, wrote: true, file: s.file };
  }
}

module.exports = { Notes, splitStop, dayOf };
