'use strict';
// Workflows: jobs too big for one answer, split by the app into small steps the model
// does one at a time. Small models do much better on a short, focused step than on one
// long prompt, and the context window stops being the limit.
//
// Long documents: a text file longer than the mode can take in one go is read in parts.
// For each part the model writes short notes about what matters for the question; the
// answer is then written from the notes. The chat keeps the notes, not the whole file,
// so later questions about it stay quick.

const CHARS_PER_TOKEN = 3.0;   // conservative for prose and code
const NOTE_TOKENS = 250;       // the most each part's notes may take
const PROMPT_TOKENS = 700;     // instructions and the question around each part
const MAX_DOC_CHARS = 300000;  // about 100,000 tokens; reading more would take very long

function limits({ contextTokens, maxAnswerTokens }) {
  const chunkChars = Math.floor((contextTokens - PROMPT_TOKENS - NOTE_TOKENS) * CHARS_PER_TOKEN * 0.9);
  // The final answer must fit every part's notes, the question and the answer.
  const maxParts = Math.max(2, Math.floor((contextTokens - maxAnswerTokens - 2000) / (NOTE_TOKENS + 15)));
  return { chunkChars, maxParts, maxChars: Math.min(MAX_DOC_CHARS, chunkChars * maxParts) };
}

// Splits text into parts of at most size characters, at a blank line, line end or
// sentence end where possible.
function chunk(text, size) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(text.length, i + size);
    if (end < text.length) {
      const window = text.slice(i + Math.floor(size * 0.6), end);
      const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf('. '));
      if (cut > 0) end = i + Math.floor(size * 0.6) + cut + 1;
    }
    out.push(text.slice(i, end));
    i = end;
  }
  return out;
}

function partPrompt({ name, question, index, total, text }) {
  return [
    {
      role: 'system',
      content: `You are reading part ${index} of ${total} of the document "${name}" for the user. Write short notes with only the facts from this part that help with the user's request: `
        + 'names, numbers, dates and quotes exactly as written. Use bullet points, at most 150 words. If nothing in this part helps, write only: Nothing relevant.',
    },
    { role: 'user', content: `The user's request: ${question || 'Summarise the document.'}\n\nPart ${index} of ${total}:\n${text}` },
  ];
}

// The text that replaces the document in the conversation.
function notesText({ name, chars, notes, cut }) {
  const kept = notes.map((n, i) => ({ n: n.trim(), i })).filter((x) => x.n && !/^nothing relevant\.?$/i.test(x.n));
  const lines = [`Document "${name}" (${chars.toLocaleString('en-US')} characters${cut ? `, of which the first ${cut.toLocaleString('en-US')} were read` : ''}). `
    + `It was too long to read at once, so it was read in ${notes.length} parts; below are the notes from each part, in order. Answer from these notes, and say if something the user asks about is not in them.`];
  if (!kept.length) lines.push('(None of the parts had anything relevant to the request.)');
  for (const x of kept) lines.push(`[Part ${x.i + 1}]\n${x.n}`);
  return lines.join('\n\n');
}

// Reads one long document. chat(messages, maxTokens) -> text. progress(index, total).
async function readLongDocument({ doc, question, plan, chat, progress = () => {}, pause = async () => {} }) {
  const lim = limits({ contextTokens: plan.tier.contextTokens, maxAnswerTokens: plan.tier.maxAnswerTokens });
  const full = String(doc.text || '');
  const text = full.slice(0, lim.maxChars);
  const parts = chunk(text, lim.chunkChars);
  const notes = [];
  for (let i = 0; i < parts.length; i++) {
    progress(i + 1, parts.length);
    await pause(); // lets the computer cool down between parts when it is hot
    notes.push(await chat(partPrompt({ name: doc.name, question, index: i + 1, total: parts.length, text: parts[i] }), NOTE_TOKENS));
  }
  return notesText({ name: doc.name, chars: full.length, notes, cut: full.length > text.length ? text.length : 0 });
}

module.exports = { limits, chunk, partPrompt, notesText, readLongDocument, MAX_DOC_CHARS, NOTE_TOKENS };
