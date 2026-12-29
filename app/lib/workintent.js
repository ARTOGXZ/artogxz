'use strict';
// Whether a question is plainly one to answer in the chat ("Which room did we book?"), so the
// instructions for writing Work documents are left out of it. Given them with every question, the
// 9B model at times wrote a document nobody asked for next to a one-line answer; without them it
// has nothing to write one with, and it reads about 900 tokens less.
//
// Only what is clearly a question counts. Anything that could be a request to write, change or
// look at something in the Work tab ("Can you make it shorter?", "Give me a poem"), another
// language, or a follow-up to a document keeps the instructions, as before.

const ASKS = /^(?:who|whom|whose|what|which|when|where|why|how|is|are|was|were|am|do|does|did|has|have|had|will|would|should|can i|could i|may i|can you (?:tell|explain|remember|recall|remind)|could you (?:tell|explain|remind)|do you (?:know|remember|think)|tell me (?:what|which|when|where|why|how|who|if|whether)|remind me (?:what|which|when|where|who|how))\b/i;
// Said before the question itself: "Thanks.", "OK, so", "In one sentence,", "Aeva,".
const LEAD = /^(?:(?:hey|hi|hello|ok|okay|thanks|thank you|great|good|nice|cool|sure|right|well|so|and|but|also|now|then|please|aeva|by the way|quick question|one more (?:thing|question)|(?:in|with) (?:one|a|two|a few|a couple of) (?:short )?(?:words?|sentences?|lines?))\b[\s,.!:;–-]*)+/i;
// Work of the kind the Work tab is for, or the tab and what is in it.
const WORDS = /\b(?:writ(?:e|es|ing|ten)|wrote|re-?write|draft|compose|design|draw(?:s|n|ing|ings)?|sketch|logo|icon|picture|pictures|image|images|illustrat\w*|diagram|diagrams|flowchart|graph|graphic|visual\w*|looks? like|plan|outline|schedule|itinerary|timetable|agenda|checklist|to-?do|list|table|chart|script|scene|story|stories|poem|song|lyrics|article|essay|blog|post|letter|speech|report|proposal|summar(?:y|ies|ise|ize)\w*|code|program|function|app|website|web ?page|page|screen|svg|html|css|python|javascript|make|create|build|generate|prepare|add|put|insert|change|edit|update|fix|improve|finish|complete|continue|extend|expand|shorten|shorter|longer|tidy|clean|convert|translate|turn|remove|delete|rename|replace|version|save|note|notes|document|documents|doc|docs|file|files|folder|project|work|workspace|editor|tab|about (?:a|an|one))\b/i;
const FOLLOW_UP = /\b(?:what|how) about\b|\bwhat if\b/i;

// answers: the texts of the latest answers before the question, as the model reads them.
function chatOnly(question, answers = []) {
  const q = String(question || '').replace(/\s+/g, ' ').trim();
  if (!q || q.length > 300 || FOLLOW_UP.test(q)) return false;
  // Asked just after a document was written: it is likely about it.
  if (answers.some((t) => /in the Work tab|<work_doc\b/i.test(String(t || '')))) return false;
  // "booking code": a word of that list with nothing to write in it.
  if (WORDS.test(q.replace(/\b(?:booking|reservation|confirmation|door|gate|access|entry|zip|postal|post|area|country|promo|discount|dress|qr|pin|alarm) codes?\b/gi, ''))) return false;
  // Every request in it counts: one sentence that asks, and none that tells her to do something.
  const parts = q.split(/(?<=[.!?])\s+/).map((s) => s.replace(LEAD, '').trim()).filter(Boolean);
  return parts.some((s) => ASKS.test(s)) && !parts.some((s) => /^(?:give|show|let|help|try|go|do|start|open|pick|suggest)\b/i.test(s) && !ASKS.test(s));
}

// The drawing is named too: she is told with every question that she can draw, and a drawing in an
// answer opens in the Work tab, so "What is 17 times 6?" at times came with a "Design.svg".
const NOTE = '[This is a question to answer here in the chat, in words: no document to write, and no picture, SVG or diagram to draw.]';

module.exports = { chatOnly, NOTE };
