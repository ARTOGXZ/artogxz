'use strict';
// "Try again": the user wants a better answer to the question before. The model on its own
// takes "try again" as a new question and answers something else (seen with "Try again." after
// a screen question), so the app asks the previous question again, with a note to do better.
// The screen is looked at again, a search is made again, and so on, as for the first time.

const RETRY = /^(please )?(try (that |it |this )?again|retry|again|one more time|redo( that| it)?|answer (that |it )?again|do better|give it another (try|go|shot)|have another (go|try))( please)?$/;

// Filler that speech-to-text adds at the end ("Try again. You know.").
function clean(text) {
  return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(hey |ok |okay )?(aeva|eva|ava) /, '')
    .replace(/ (you know|so much|yeah|thanks|thank you)$/, '');
}

function isRetry(text) {
  return RETRY.test(clean(text));
}

const NOTE = '[The user asked you to try again. Answer the question below again, better than your previous answer: look and think again, check your facts, and don\'t repeat the same answer. If the question was unclear, say what you understood and ask one short question.]';

// history: [{ role, parts }]. Returns a new history whose last message is the previous question
// asked again (its text and images, not a recording), or null when this isn't a retry.
function retryOf(history) {
  const h = Array.isArray(history) ? history : [];
  const last = h[h.length - 1];
  if (!last || last.role !== 'user') return null;
  const texts = last.parts.filter((p) => p.type === 'text');
  if (!texts.length || !isRetry(texts[texts.length - 1].text)) return null;
  // Said twice in a row: the question before both, not the first "try again".
  const asks = (m) => { const x = m.parts.filter((p) => p.type === 'text'); return x.length > 0 && isRetry(x[x.length - 1].text); };
  const prev = [...h.slice(0, -1)].reverse().find((m) => m.role === 'user' && !asks(m));
  if (!prev) return null;
  // A spoken question the model heard (no transcript): the recording is the question, so it goes too.
  const heardOnly = !prev.parts.some((p) => p.type === 'text' && p.text.trim() && !/^Answer the question in this voice message/.test(p.text) && !/^\[/.test(p.text));
  const kept = prev.parts.filter((p) => p.type === 'text' || p.type === 'image' || (heardOnly && p.type === 'audio'));
  if (!kept.some((p) => p.type === 'text' && p.text.trim())) return null;
  return [...h.slice(0, -1), { ...last, parts: [{ type: 'text', text: NOTE }, ...kept] }];
}

module.exports = { isRetry, retryOf, NOTE };
