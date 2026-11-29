'use strict';
// For a voice question to a model that can hear: the model is asked to start its answer
// with <heard>the words it heard</heard>. That text replaces the separate speech-to-text
// (Moonshine tiny) in the chat, because the model itself understands the recording better.
// HeardFilter takes the tag out of the streamed answer, so it is never shown or read aloud.
// If the model doesn't write the tag, the answer passes through unchanged and the app
// keeps the speech-to-text transcript.

const NOTE = '[This question is a voice recording. Start your answer with <heard>the exact words the user said, in their language</heard>, then answer. '
  + 'Write only their words inside the tag, with no comments.]';

const OPEN = '<heard>';
const CLOSE = '</heard>';
const MAX_HEARD = 1500; // characters; a longer tag is not a transcript

class HeardFilter {
  constructor() {
    this.buf = '';
    this.state = 'start'; // start: not decided yet; inside: in the tag; pass: no (more) tag
    this.heard = null;
  }

  // Takes a piece of the streamed answer; returns the part to show (maybe '').
  push(chunk) {
    if (this.state === 'pass') return chunk;
    this.buf += chunk;
    if (this.state === 'start') {
      const t = this.buf.trimStart();
      if (t.length < OPEN.length && OPEN.startsWith(t.toLowerCase())) return '';
      if (!t.toLowerCase().startsWith(OPEN)) return this.release(this.buf);
      this.state = 'inside';
    }
    const t = this.buf.trimStart();
    const end = t.toLowerCase().indexOf(CLOSE);
    if (end < 0) {
      if (t.length > MAX_HEARD + OPEN.length + CLOSE.length) return this.release(t.slice(OPEN.length));
      return '';
    }
    const words = t.slice(OPEN.length, end).replace(/\s+/g, ' ').trim();
    if (words) this.heard = words;
    return this.release(t.slice(end + CLOSE.length).trimStart());
  }

  // At the end of the answer: whatever was held back.
  end() {
    if (this.state === 'pass') return '';
    const t = this.buf.trimStart();
    return this.release(this.state === 'inside' ? t.slice(OPEN.length) : this.buf);
  }

  release(text) {
    this.state = 'pass';
    this.buf = '';
    return text;
  }
}

module.exports = { HeardFilter, NOTE };
