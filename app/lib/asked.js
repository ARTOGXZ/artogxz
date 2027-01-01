'use strict';
// Did the user ask for this command? A small model answering a plain question ("Does turning the
// Wi-Fi off at night save power?") sometimes adds the command itself to its answer, and it used to
// be carried out: 6 of 14 questions with Qwen3.5 9B. The model's word isn't enough any more: the
// user's own words, or the decision made before the answer (lib/decide.js), must ask for it.
//
// judge() -> 'yes'  the user asked for it: the usual rules go on (some commands still need Confirm)
//            'ask'  not clear (other languages, hints, pasted text): only after the user's Confirm
//            'no'   a question, or a request for words: not carried out
// Only the user's own words are read, never a file, a page, a search result or the model's answer.

// Commands that change something on the computer or start something. Not here: looking things up,
// web pages, files, the calendar and git, which have rules of their own in main.js.
const TOPIC = {
  volume: /\b(volume|sound|audio|un-?mute|mute|loud\w*|quiet\w*|soft\w*|silen\w+|music|speakers?|it (up|down)|(up|down) (a bit|a little))\b/,
  media: /\b(music|songs?|tracks?|play|playing|playback|pause|resume|skip|next|previous|stop|podcast|album|playlist|video|spotify)\b/,
  wifi: /\b(wi-?\s?fi|wireless|internet|network|online|offline)\b/,
  dark_mode: /\b(dark|light mode|night mode|appearance|theme)\b/,
  lock_screen: /\block\b/,
  timer: /\b(timers?|minutes?|mins?|hours?|hrs?|seconds?|secs?|alarm|count ?down|pomodoro)\b/,
  remind: /\b(remind\w*|forget|alarm|wake me|nudge|alert me|remember to)\b/,
  cancel_timer: /\b(timers?|reminders?|alarms?|count ?down)\b/,
  copy: /\b(copy|clipboard)\b/,
  new_chat: /\b(chat|conversation|start over|start again|fresh)\b/,
  dictate: /\b(notes?|dictat\w+|write (this |it |that )?down|jot|take (this |it |that )?down)\b/,
  automation: /\b(every|each|daily|weekly|digest|schedul\w+|automat\w+|routine|mornings?|evenings?)\b/,
  shortcut: /\b(shortcut|run|focus|do not disturb)\b/,
  open_app: /\b(open|launch|start|run|switch to|go to|bring up|pull up|show)\b/,
  device: /\b(lights?|lamps?|tv|television|projector|plugs?|sockets?|fan|bulbs?|hdmi ?\d?|brightness|input)\b/,
};
// Can't wait for a Confirm (the window itself carries them out): unclear means not done.
const NO_CONFIRM = ['new_chat', 'dictate'];

const LEAD = /^(?:(?:hey|hi|hello|ok|okay|so|now|and|then|also|please|pls|just|quickly|aeva|eva|ava|well|alright|um|uh|yes|yeah|no|sure|thanks|thank you|first|finally|after that|afterwards|kindly|actually|instead|go ahead and|let'?s)\b[\s,!.:-]*)+/;
const MODAL = /^(?:(?:can|could|would|will) you|i (?:want|need) you to|i(?:'d| would) like you to|would you mind)\s+(?:(?:please|just|kindly|go ahead and)\s+)*/;
const VERB = /^(?:turn\w*|switch\w*|set\w*|put|make|chang\w+|change|lower|raise|increase|decrease|reduce|bring|crank|mute|unmute|silence|play|pause|stop|resume|skip|next|previous|start|begin|open|launch|run|enable|disable|activate|deactivate|connect|disconnect|reconnect|lock|remind|wake|cancel|delete|remove|clear|dismiss|copy|take|write (?:this |it |that )?down|note|dictate|jot|use|add|create|give|show|go|pull|power|shut|dim|brighten|find|get|count ?down|don'?t (?:let me )?forget)\b/;
// "Volume 30", "dark mode on", "timer for ten minutes", "louder".
const SHORT = /^(?:volume|sound|timer|alarm|reminder|dark mode|light mode|wi-?\s?fi|music|lights?|lamp|tv|projector|(?:a (?:bit|little) )?(?:louder|quieter|softer)|new chat)\b/;
const TELLS = /\b(?:is|are|was|were|has|had|have|seems?|looks?|went|goes|keeps?|does|did|doesn'?t|isn'?t|makes?|helps?|saves?|works?|should|would|can|could|might|may|or|vs|versus)\b/;
const QUESTION = /^(?:what|why|how|when|where|who|whom|whose|which|is|are|am|was|were|do|does|did|has|have|had|should|shall|may|might|must|can|could|would|will|if|isn'?t|aren'?t|doesn'?t|don'?t (?:you|people|we|they)|what'?s|how'?s|who'?s|where'?s)\b/;
// Asking for words, which may be about a command or hold one ("Translate: turn off the Wi-Fi").
const WORDS = /^(?:explain|tell me|describe|write|draft|summari[sz]e|sum up|translate|compare|list|define|proofread|rewrite|rephrase|correct|fix|read|analy[sz]e|teach|(?:show|give|help|teach) me (?:how|why|what|with|some|a list|an? (?:example|explanation|summary|overview))|show how)\b/;
const NOT_WORDS = /^write (?:this |it |that )?down\b/;
const AGREES = /^(?:yes|yeah|yep|yup|sure|ok|okay|please do|do it|do that|go ahead|go for it|please|absolutely|of course)(?:[\s,!.]+(?:yes|please|do it|do that|go ahead|thanks|thank you|sure|aeva))*[\s!.]*$/;

const plain = (s) => String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').trim();

// One sentence: 'request' (with the words of the clauses that ask), 'polite' ("can you …"),
// 'question', 'words', 'later' (a question with something asked for after it) or 'other'.
function kindOf(sentence) {
  const whole = sentence.replace(LEAD, '');
  const clauses = whole.split(/\s*[,;]\s*|\s+(?:and then|and also|and|then|but)\s+/).map((c) => c.replace(LEAD, '').trim()).filter(Boolean);
  if (!clauses.length) return { kind: 'other', said: '' };
  const asks = (c) => (VERB.test(c) && !WORDS.test(c)) || NOT_WORDS.test(c) || (SHORT.test(c) && !TELLS.test(c) && !/\?$/.test(c) && c.split(/\s+/).length <= 8);
  const first = clauses[0];
  if (MODAL.test(first)) {
    const rest = [first.replace(MODAL, ''), ...clauses.slice(1)];
    if (asks(rest[0])) return { kind: 'polite', said: rest.join(' ; ') };
    return { kind: WORDS.test(rest[0]) ? 'words' : 'question', said: '' };
  }
  if (WORDS.test(first) && !NOT_WORDS.test(first)) return { kind: clauses.slice(1).some(asks) ? 'later' : 'words', said: '' };
  if (asks(first)) return { kind: 'request', said: whole };
  if (QUESTION.test(first) || /\?$/.test(sentence)) return { kind: clauses.slice(1).some(asks) ? 'later' : 'question', said: '' };
  const later = clauses.filter(asks);
  return later.length ? { kind: 'later', said: '' } : { kind: 'other', said: '' };
}

const named = (name, text) => plain(name).split(/[^\p{L}\p{N}]+/u).some((w) => w.length > 2 && text.includes(w));

// A question or a request for words, with nothing asked to be done.
function onlyAsks(question) {
  const kinds = sentences(question).map((s) => kindOf(s).kind);
  return kinds.some((k) => k === 'question' || k === 'words') && kinds.every((k) => ['question', 'words', 'other'].includes(k));
}
const sentences = (question) => plain(question).split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

// A command that is not the one asked for, only the nearest the model had: Wi-Fi for Bluetooth,
// dark mode for the brightness, dictation (which turns the microphone on) for copying to the clipboard. Never carried out.
function mistaken(a, question) {
  const q = plain(question);
  if (a && a.action === 'wifi') return /\b(bluetooth|airdrop|hotspot)\b/.test(q) && !TOPIC.wifi.test(q);
  if (a && a.action === 'dark_mode') return /\b(brightness|brighter|dimmer|dim|bluetooth|do not disturb)\b/.test(q) && !TOPIC.dark_mode.test(q);
  if (a && a.action === 'dictate') return TOPIC.copy.test(q) && !TOPIC.dictate.test(q);
  return false;
}

// a: the command. question: the user's words. decision: what lib/decide.js made of them
// ({ next, action }) or null. skill: the active skill ({ actions }) or null. before: Aeva's last answer.
function judge(a, question, { decision = null, skill = null, before = '' } = {}) {
  const topic = a && Object.prototype.hasOwnProperty.call(TOPIC, a.action) ? TOPIC[a.action] : null;
  if (!topic) return 'yes';
  if (mistaken(a, question)) return 'no';
  if (decision && decision.next === 'action' && decision.action && decision.action.action === a.action) return 'yes';
  const unclear = NO_CONFIRM.includes(a.action) ? 'no' : 'ask';
  const about = (text) => topic.test(text) || (['open_app', 'shortcut', 'device'].includes(a.action) && named(a.name || a.device, text));
  const all = sentences(question);
  // A spoken question with no words written down: Confirm; the two that can't wait are harmless.
  if (!all.length) return NO_CONFIRM.includes(a.action) ? 'yes' : 'ask';
  if (AGREES.test(plain(question))) return about(plain(before).slice(-600)) ? 'yes' : unclear;
  if (onlyAsks(question)) return 'no';
  if (skill && Array.isArray(skill.actions) && skill.actions.includes(a.action)) return 'yes';
  // A long message, one of several lines, or one that starts by asking for words may hold someone else's text.
  const pasted = question.length > 400 || /\n/.test(String(question).trim()) || ['words', 'later'].includes(kindOf(all[0]).kind);
  const kinds = all.map(kindOf);
  if (!pasted && kinds.some((k) => k.kind === 'request' && about(k.said))) return 'yes';
  // "Can you turn the Wi-Fi off?" may only be asking whether it is possible: the decision tells.
  if (!pasted && kinds.some((k) => k.kind === 'polite' && about(k.said))) return decision && decision.next !== 'action' ? unclear : 'yes';
  return unclear;
}

// A question about something Aeva has a command for: the model is told not to write one.
const TEMPTING = ['volume', 'wifi', 'dark_mode', 'lock_screen', 'timer', 'remind', 'device'];
const tempts = (question) => onlyAsks(question) && (TEMPTING.some((k) => TOPIC[k].test(plain(question))) || /\b(music|songs?)\b/.test(plain(question)));

// For the model, with such a question.
const NOTE = '[This is a question, not a request to change anything: answer it in words. Don\'t write a command that changes this computer (volume, music, Wi-Fi, dark mode, timers, reminders, apps); it would not be carried out.]';

module.exports = { mistaken, judge, onlyAsks, tempts, NOTE, GATED: Object.keys(TOPIC) };
