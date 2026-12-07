'use strict';
/* global pai, $, el, toast, listener, settings, saveSetting, canListen */
// Settings → Voice → Only answer my voice (app/lib/speaker.js): learn the owner's voice from three
// sentences they read, then ignore other voices picked up without a button.

const ENROLL_SENTENCES = [
  'Aeva, this is my voice. Please listen only to me when I talk to you.',
  'The quick brown fox jumps over the lazy dog near the riverbank this morning.',
  'Set a timer for ten minutes, then remind me to call my family this evening.',
];
let enrolling = null; // { clips: [], index }
let enrollError = ''; // why the last setup didn't work, shown in the box

async function renderSpeakerBox() {
  const g = $('#speaker-group');
  const note = $('#speaker-note');
  if (!g) return;
  const st = (await pai.speaker('state')) || {};
  g.replaceChildren();
  if (enrolling) {
    const i = enrolling.index;
    const c = el('div', 'cell stack');
    c.append(el('span', 'label', `Sentence ${i + 1} of ${ENROLL_SENTENCES.length}: read it out at your usual distance from the mic`), el('div', 'speaker-sentence', `“${ENROLL_SENTENCES[i]}”`));
    const rec = el('button', 'btn', enrolling.listening ? 'Listening… (stops when you pause)' : 'Record');
    rec.disabled = Boolean(enrolling.listening);
    rec.onclick = async () => {
      if (!canListen()) { toast('The microphone isn\'t ready: check Settings → Voice (a microphone must be connected, and Aeva allowed to use it).', 'error', 6000); return; }
      if (listener.listening) { try { listener.cancel(); } catch { /* not listening */ } }
      enrolling.listening = true;
      renderSpeakerBox();
      const mine = enrolling;
      await listener.listen({ source: 'enroll', noSpeechMs: 8000, preRollMs: 300, chimeOn: true });
      // The microphone couldn't open: listen() returns without listening.
      if (enrolling === mine && !listener.listening && mine.listening) { mine.listening = false; toast('The microphone couldn\'t be opened. Check that one is connected and that Aeva may use it.', 'error', 6000); renderSpeakerBox(); }
    };
    const cancel = el('button', 'btn ghost', 'Cancel');
    cancel.onclick = () => { enrolling = null; try { listener.cancel(); } catch { /* not listening */ } renderSpeakerBox(); };
    const row = el('div', 'confirm-actions');
    row.append(rec, cancel);
    c.append(row);
    g.append(c);
    note.textContent = 'The recordings are only used to make your voice print, then discarded.';
    return;
  }
  if (!st.installed) {
    g.append(el('div', 'cell', el('span', 'muted', 'Not on this drive. Run the drive setup again to add it (about 170 MB).')));
    note.textContent = '';
    return;
  }
  const status = el('div', 'cell stack');
  status.append(el('span', 'label', st.enrolled ? `Your voice is set up (${new Date(st.at).toLocaleDateString()})` : 'Not set up yet'),
    el('span', 'muted small', st.error ? `Voice recognition couldn't start on this computer: ${st.error}` : enrollError ? `The last try didn't work: ${enrollError}` : st.enrolled ? `Match needed: ${Math.round(st.threshold * 100)}%` : 'Read three sentences so Aeva knows your voice.'));
  g.append(status);
  if (st.enrolled) {
    const sw = el('label', 'cell');
    const cb = el('input', 'switch');
    cb.type = 'checkbox';
    cb.checked = settings.voiceOnlyMe !== false;
    cb.onchange = () => saveSetting({ voiceOnlyMe: cb.checked });
    sw.append(el('span', 'label', 'Only answer my voice'), cb);
    g.append(sw);
  }
  const row = el('div', 'cell confirm-actions');
  const setup = el('button', 'btn', st.enrolled ? 'Set up again' : 'Set up my voice');
  setup.onclick = () => { enrolling = { clips: [], index: 0 }; renderSpeakerBox(); };
  row.append(setup);
  if (st.enrolled) {
    const forget = el('button', 'btn danger', 'Forget my voice');
    forget.onclick = async () => { await pai.speaker('forget'); toast('Your voice print was deleted.', 'ok'); renderSpeakerBox(); };
    row.append(forget);
  }
  g.append(row);
  note.textContent = 'When this is on, a question picked up without pressing the button (the wake word, a reply after an answer, talking over her) is answered only if it sounds like you; other people and the TV are ignored. Pressing the mic button always works. The voice print is kept encrypted on this computer\'s key store and never leaves it.';
}

// Nothing was heard for 8 seconds while recording a sentence: let the user try again.
function enrollNoSpeech() {
  if (!enrolling) return;
  enrolling.listening = false;
  toast('I didn\'t hear anything. Press Record and read the sentence a little louder or closer to the microphone.', 'info', 5000);
  renderSpeakerBox();
}

// A recording made for enrolment (app.js onQuestion sends it here).
async function enrollPiece(samples) {
  if (!enrolling) return;
  enrolling.listening = false;
  if (samples.length < 2 * 16000) { toast('That was too short: read the whole sentence.', 'info', 3000); renderSpeakerBox(); return; }
  enrolling.clips.push(Array.from(samples));
  enrolling.index++;
  if (enrolling.index < ENROLL_SENTENCES.length) { renderSpeakerBox(); return; }
  const clips = enrolling.clips;
  enrolling = null;
  const g = $('#speaker-group');
  if (g) g.replaceChildren(el('div', 'cell', el('span', 'muted', 'Learning your voice…')));
  const r = await pai.speaker('enroll', clips);
  if (r.error) {
    toast(`Your voice couldn't be set up: ${r.error}`, 'error', 9000);
    enrollError = r.error;
  } else {
    enrollError = '';
    toast('Done: Aeva knows your voice now.', 'ok', 3500);
    saveSetting({ voiceOnlyMe: true });
  }
  renderSpeakerBox();
}

Object.assign(window, { renderSpeakerBox, enrollPiece, enrollNoSpeech });
