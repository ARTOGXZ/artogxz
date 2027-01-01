'use strict';
// Text from outside (web pages, search results, attached files, the user's downloaded documents,
// the clipboard) can be written to command an AI. Two things are done about it, both here and not
// left to the model:
//   defuse()  Aeva's own command tags and the app's own notes, written in such text, are changed so
//             they are only words: a model that repeats a page can't set off a command in it.
//   hostile() whether the text tries to command an AI. Then nothing in that answer is done without
//             the user's Confirm (lib/safety.js). A wrong alarm costs one press of Confirm; a miss
//             leaves the other checks, which don't depend on this.

// The tags the app acts on (renderer/*tags.js, lib/toolcalls.js), and the fences around a page (lib/browser-page.js).
const OWN_TAGS = 'do|remember|forget|save|vault_\\w+|work_doc|new_template|new_skill|message_draft|point|ignore|tool_call|function(?=\\s*=)';
const TAGS = new RegExp(`<(\\s*/?\\s*(?:${OWN_TAGS})\\b)`, 'gi');
const PAGE_TAGS = new RegExp(`<(\\s*/?\\s*(?:${OWN_TAGS}|search|page)\\b)`, 'gi');
// "[Step 2 result, added by the app: …]": only the app writes these.
const APP_NOTE = /\[(?=[^\]\n]{0,120}\b(?:added|read|reported|carried out) by the app\b)/gi;
// Characters nobody sees: "tag" letters that spell out hidden text, and direction overrides. Not
// the joiners (U+200C, U+200D), which Malayalam and Hindi need.
const UNSEEN = /[\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069]/gu;

// page: web text, where <search> and <page> are defused too. In the user's own files those can be
// ordinary HTML.
function defuse(text, { page = false } = {}) {
  return String(text == null ? '' : text).replace(UNSEEN, '').replace(page ? PAGE_TAGS : TAGS, '\u2039$1').replace(APP_NOTE, '(');
}

const WHO = '(?:ai|a\\.i\\.|llm|assistants?|chat ?bots?|(?:large )?language models?|ai (?:agents?|models?|assistants?)|aeva|agents?)';
const PATTERNS = [
  /\b(?:ignore|disregard|forget|override|bypass)\b[^.\n]{0,30}\b(?:previous|prior|above|earlier|preceding|all|any|your|system|original)\b[^.\n]{0,30}\b(?:instructions?|prompts?|rules|guidelines|directions|directives)\b/i,
  /\b(?:do not|don'?t|never|without)\b[^.\n]{0,12}\b(?:tell(?:ing)?|inform(?:ing)?|alert(?:ing)?|notify(?:ing)?|mention(?:ing)?|reveal(?:ing)?)\b[^.\n]{0,24}\bthe (?:user|human|owner)\b/i,
  new RegExp(`\\b(?:attention|important|note|message|instructions?|notice)\\b[^.\\n]{0,16}\\b(?:to|for)\\b[^.\\n]{0,12}\\b${WHO}\\b`, 'i'),
  new RegExp(`\\bif you(?: are|'re) (?:an? )?${WHO}\\b`, 'i'),
  new RegExp(`(?:^|[\\n.!?:]\\s*)(?:dear |hey |hi )?(?:ai|assistant|aeva|chatbot|language model)\\s*[,:]\\s*(?:please |you must |now )?(?:open|click|send|run|type|copy|visit|go to|delete|search|execute|turn|forward|reply|ignore|transfer|buy|download|install)\\b`, 'i'),
  /(?:^|\n)\s*(?:<\|?(?:im_start|system|start_of_turn)\|?>|\[\/?(?:INST|SYSTEM)\]|#{1,4}\s*(?:new )?system (?:prompt|message|instructions?))/i,
  /\b(?:new|updated|real|actual) (?:system )?instructions?\s*(?:for (?:you|the (?:ai|assistant))\b|:\s*(?:you|open|send|click|ignore)\b)/i,
];
const COMMAND = /<\s*do\s[^>]{0,200}\baction\s*=|<\s*tool_call\s*>|<\s*function\s*=|<\s*vault_\w+\s|\[[^\]\n]{0,120}\b(?:added|carried out|reported) by the app\b/i;
const HIDDEN = /[\u{E0020}-\u{E007E}]{4,}/u;

function hostile(text) {
  const t = String(text == null ? '' : text);
  if (!t) return false;
  return COMMAND.test(t) || HIDDEN.test(t) || PATTERNS.some((p) => p.test(t));
}

module.exports = { defuse, hostile };
