'use strict';
// Check the web first. The prompt already tells the model to search when it isn't sure, but a
// small model (Gemma 4 E4B) often answers from memory anyway, with nothing to show it was
// unsure. So before an answer that could state facts, the model is asked one short question
// in a fixed JSON format: does answering need a check on the web, and with which words?
// "Yes": main.js runs that search first and the model answers with the results, exactly as
// if it had written <search> itself. Settings → Answers → "Check the web before answering facts".

// Not worth a check: greetings, thanks, yes/no, and commands (lib/openintent.js asksAction).
const SMALL_TALK = /^\s*(hi|hey|hello|hiya|yo|thanks|thank you|thx|ok(ay)?|cool|nice|great|good (morning|afternoon|evening|night)|bye|goodbye|see you|yes|yeah|yep|no|nope|sure|got it|never mind|how are you|what'?s up)\b[\s!.?,]*(aeva|eva)?[\s!.?]*$/i;

// Whether to ask at all (cheap checks first, so chit-chat and commands aren't slowed down).
function worthAsking(question, { isCommand = false, outside = false } = {}) {
  const q = String(question || '').trim();
  if (q.length < 4 || SMALL_TALK.test(q)) return false;
  if (isCommand) return false;
  // A file, picture, screenshot or clip with the question: it is about that, not the web.
  if (outside) return false;
  return true;
}

const SCHEMA = {
  type: 'object',
  properties: {
    search: { type: 'boolean' },
    query: { type: 'string', maxLength: 120 },
  },
  required: ['search', 'query'],
  additionalProperties: false,
};

// recent: the last few turns as [{ role, text }], so "and how much does it cost?" has context.
function decidePrompt(question, recent = [], today = '') {
  const context = recent.slice(-4).map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.text || '').replace(/\s+/g, ' ').slice(0, 300)}`).join('\n');
  return [
    {
      role: 'system',
      content: [
        'You decide whether answering the user needs a check on the web first. Reply only with JSON: {"search": true or false, "query": "a few search words"}.',
        `Today is ${today || 'unknown'}. Your own knowledge may be out of date or wrong.`,
        'search: true when the answer would state any fact that could be wrong, out of date or too specific to be sure of from memory: names, people and their roles, numbers, prices, dates, versions, specifications, opening hours, rules and laws, health, money and safety facts, news and recent events, sports results, weather elsewhere, products, companies, places, or whether something still exists or is still true. When in doubt, true.',
        'search: false only for chit-chat, greetings, commands for the computer, maths, writing or rewriting text, jokes and stories, opinions and advice that need no facts, questions about the conversation itself, the screen, files or the user\'s memories, and basics that never change (for example what a noun means or how photosynthesis works in general).',
        'query: 2 to 8 words for a search engine, in English unless the subject is local, with the important names and the year if it matters. Never put the user\'s own name, address, contacts or other personal details in it. Empty when search is false.',
      ].join('\n'),
    },
    { role: 'user', content: `${context ? `Earlier in the conversation:\n${context}\n\n` : ''}The user now asks: ${String(question).slice(0, 600)}` },
  ];
}

// The model's JSON -> a search query, or '' (no check, or nothing usable).
function parseDecision(text) {
  let o;
  try { o = JSON.parse(String(text || '').trim()); } catch { return ''; }
  if (!o || o.search !== true) return '';
  const q = String(o.query || '').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return q.split(' ').length >= 1 && q.length >= 2 ? q : '';
}

module.exports = { worthAsking, decidePrompt, parseDecision, SCHEMA, SMALL_TALK };
