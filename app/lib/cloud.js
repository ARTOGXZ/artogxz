'use strict';
// Online AI: Claude (Anthropic's API, through its official SDK) or any service that offers an
// OpenAI-compatible chat API (Gemini, OpenAI, OpenRouter, Mistral, Groq, …), used in place of the
// local model when the user chooses (Settings → Online AI, or "ask Claude: …").
//
// chat() takes the same arguments as the local engine (lib/engine.js) and yields the same pieces
// ({ content, reasoning, tokensPerSecond, promptTokens }), so the answer loop, computer actions,
// web search, memory tags and voice work unchanged. The last piece also carries { usage }.
//
// Keys: an API key from the provider, kept encrypted on the drive (main.js). Claude Pro/Max
// sign-in can't be used by other apps; Gemini's Google AI Pro plan isn't an API plan.

const { redactMessages } = require('./sensitive');

const CLAUDE_MODELS = [
  // Per million tokens, in US dollars (Anthropic's price list, November 2026; for estimates only).
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', input: 4, output: 20, fallbacks: true },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', input: 2, output: 10, fallbacks: true },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', input: 0.1, output: 0.5, fallbacks: false },
];
const DEFAULT_CLAUDE = 'claude-opus-5-5';
// The services, each with its own key and model (Settings → Online AI). Gemini uses Google's
// OpenAI-compatible endpoint; "other" is any OpenAI-compatible address the user types.
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const PROVIDERS = ['claude', 'gemini', 'openai'];
const PROVIDER_NAMES = { claude: 'Claude', gemini: 'Gemini', openai: 'The online AI' };
// OpenAI-compatible services people use most, to fill in the address (the user can type another).
const PRESETS = [
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: '' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: '' },
];

function claudeModel(id) {
  return CLAUDE_MODELS.find((m) => m.id === id) || CLAUDE_MODELS.find((m) => m.id === DEFAULT_CLAUDE);
}

// Estimated cost in dollars of one answer, or null when the price isn't known.
function costOf(model, usage) {
  const m = CLAUDE_MODELS.find((x) => x.id === model || (typeof model === 'string' && model.startsWith(`${x.id}`)));
  if (!m || !usage) return null;
  const inTok = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) * 1.25 + (usage.cache_read_input_tokens || 0) * 0.1;
  return (inTok * m.input + (usage.output_tokens || 0) * m.output) / 1e6;
}

// Claude's structured outputs want every object closed (additionalProperties: false).
function closeSchema(s) {
  if (!s || typeof s !== 'object') return s;
  if (Array.isArray(s)) return s.map(closeSchema);
  const out = {};
  for (const [k, v] of Object.entries(s)) out[k] = (k === 'properties' && v && typeof v === 'object') ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, closeSchema(pv)])) : closeSchema(v);
  if (out.type === 'object' && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

const AUDIO_NOTE = '[A voice recording was here; online models are sent the written-down words, not the recording.]';

// The local engine's messages (OpenAI format: system, then user/assistant with text, image_url
// and input_audio parts) as Claude's: a system string and user/assistant content blocks.
function toClaude(messages) {
  const system = [];
  const out = [];
  for (const m of messages || []) {
    if (m.role === 'system') { system.push(typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join('\n')); continue; }
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    let blocks = [];
    if (typeof m.content === 'string') blocks = [{ type: 'text', text: m.content }];
    else {
      const hasText = (m.content || []).some((p) => p.type === 'text' && p.text && p.text.trim() && !/^Answer the question in this voice message/.test(p.text));
      for (const p of m.content || []) {
        if (p.type === 'text') blocks.push({ type: 'text', text: p.text });
        else if (p.type === 'image_url' && p.image_url) {
          const mm = String(p.image_url.url || '').match(/^data:(image\/(?:jpeg|png|gif|webp));base64,(.+)$/);
          if (mm) blocks.push({ type: 'image', source: { type: 'base64', media_type: mm[1], data: mm[2] } });
        } else if (p.type === 'input_audio' && !hasText) blocks.push({ type: 'text', text: AUDIO_NOTE });
      }
    }
    blocks = blocks.filter((b) => b.type !== 'text' || (b.text && b.text.trim()));
    if (!blocks.length) blocks = [{ type: 'text', text: '…' }];
    out.push({ role, content: blocks });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  // Claude's current models take no assistant prefill: the last message must be the user's.
  if (out.length && out[out.length - 1].role === 'assistant') out.push({ role: 'user', content: [{ type: 'text', text: 'Continue.' }] });
  if (!out.length) out.push({ role: 'user', content: [{ type: 'text', text: '…' }] });
  return { system: system.join('\n\n'), messages: out };
}

// For OpenAI-compatible services: the same messages, a voice recording replaced by a note.
function toOpenAI(messages) {
  return (messages || []).map((m) => {
    if (typeof m.content === 'string') return m;
    const hasText = m.content.some((p) => p.type === 'text' && p.text && p.text.trim() && !/^Answer the question in this voice message/.test(p.text));
    const parts = m.content.flatMap((p) => (p.type === 'input_audio' ? (hasText ? [] : [{ type: 'text', text: AUDIO_NOTE }]) : [p]));
    return { ...m, content: parts.length ? parts : '…' };
  });
}

function friendly(err, provider) {
  const status = err && (err.status || (err.response && err.response.status));
  const who = PROVIDER_NAMES[provider] || 'The online AI';
  if (status === 401 || status === 403) return `${who} refused the API key. Check it in Settings → Online AI.`;
  if (status === 429) return `${who} is rate-limited or out of credit right now. Try again in a moment, or check your plan's limits.`;
  if (status === 529 || status === 503) return `${who} is overloaded right now. Try again in a moment.`;
  if (status === 400) return `${who} didn't accept the request: ${String((err && err.message) || '').slice(0, 200)}`;
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network|Connection error/i.test(String(err && err.message))) return `Can't reach ${provider === 'openai' ? 'the online AI' : who}: no internet connection, or it is blocked.`;
  return `${who}: ${String((err && err.message) || err).slice(0, 200)}`;
}

class CloudAI {
  // getConfig(provider?): { provider: 'claude'|'gemini'|'openai', apiKey, model, baseUrl } for that
  // service, or for the chosen one when none is named. fetchFn: the network (main.js's guard).
  // loadSdk(): Anthropic's SDK module. now(): for tests.
  constructor({ getConfig, fetchFn = fetch, loadSdk = () => require('@anthropic-ai/sdk'), claudeBaseUrl = null, log = () => {}, now = () => Date.now() }) {
    Object.assign(this, { getConfig, fetchFn, loadSdk, claudeBaseUrl, log, now });
    this.client = null;
    this.clientKey = '';
  }

  config(provider) {
    const c = { ...(this.getConfig(provider || undefined) || {}) };
    if (c.provider === 'gemini') c.baseUrl = c.baseUrl || GEMINI_URL;
    return c;
  }

  isReady(c) {
    return Boolean(c.apiKey && (c.provider === 'claude' || ((c.provider === 'gemini' || c.provider === 'openai') && c.baseUrl && c.model)));
  }

  get configured() { return this.isReady(this.config()); }

  // The service to use for a question: the one asked for by name ("ask Gemini: …") when it is set
  // up, else the chosen one. null when nothing is set up.
  pick(who) {
    const want = { claude: 'claude', gemini: 'gemini', gpt: 'openai', chatgpt: 'openai', openai: 'openai' }[String(who || '').toLowerCase()];
    if (want && this.isReady(this.config(want))) return want;
    const c = this.config();
    return this.isReady(c) ? c.provider : null;
  }

  // What the answer says it came from: "Claude Opus 5.5", "Gemini (gemini-…)" or the model's id.
  label(provider) {
    const c = this.config(provider);
    if (c.provider === 'claude') return claudeModel(c.model).name;
    if (c.provider === 'gemini') return c.model ? `Gemini (${c.model})` : 'Gemini';
    return c.model || 'Online AI';
  }

  // The models a service offers (Gemini and other OpenAI-compatible ones list theirs): [{ id }].
  async listModels(provider) {
    const c = this.config(provider);
    if (c.provider === 'claude') return CLAUDE_MODELS.map((m) => ({ id: m.id, name: m.name }));
    if (!c.apiKey || !c.baseUrl) throw new Error('Save the API key first.');
    let res;
    try {
      res = await this.fetchFn(`${String(c.baseUrl).replace(/\/+$/, '')}/models`, { headers: { Authorization: `Bearer ${c.apiKey}` } });
    } catch (err) { throw new Error(friendly(err, c.provider)); }
    if (!res.ok) throw new Error(friendly({ status: res.status, message: `HTTP ${res.status}` }, c.provider));
    const j = await res.json();
    let ids = (j.data || j.models || []).map((m) => String(m.id || m.name || '').replace(/^models\//, '')).filter(Boolean);
    // Gemini lists embedding, image, speech and other models too: keep the ones that chat.
    if (c.provider === 'gemini') ids = ids.filter((id) => /^gemini/i.test(id) && !/embed|imagen|image|tts|audio|live|veo|aqa|robotics|computer-use/i.test(id));
    return [...new Set(ids)].sort().map((id) => ({ id, name: id }));
  }

  claude(c) {
    const key = `${c.apiKey}|${this.claudeBaseUrl || ''}`;
    if (!this.client || this.clientKey !== key) {
      const mod = this.loadSdk();
      const Anthropic = mod.Anthropic || mod.default || mod;
      this.client = new Anthropic({ apiKey: c.apiKey, fetch: this.fetchFn, maxRetries: 2, ...(this.claudeBaseUrl ? { baseURL: this.claudeBaseUrl } : {}) });
      this.clientKey = key;
    }
    return this.client;
  }

  // Same arguments as Engine.chat. effort: 'low' for short JSON decisions, else from thinking.
  // provider: a service by name (from pick()); the chosen one when left out.
  // Card numbers, keys and the like are taken out of the text first (lib/sensitive.js): the first
  // piece then says which ({ hidden: [...] }).
  async *chat({ messages: given, maxTokens = 1200, thinking = false, signal, responseFormat = null, provider = null }) {
    const { messages, found } = redactMessages(given);
    if (found.length) yield { hidden: found };
    const c = this.config(provider);
    if (!this.isReady(c)) throw new Error(c.provider === 'gemini' && c.apiKey ? 'Choose a Gemini model in Settings → Online AI.' : 'Online AI isn\'t set up. Add an API key in Settings → Online AI.');
    if (c.provider === 'claude') yield* this.chatClaude(c, { messages, maxTokens, thinking, signal, responseFormat });
    else yield* this.chatOpenAI(c, { messages, maxTokens, thinking, signal, responseFormat });
  }

  async *chatClaude(c, { messages, maxTokens, thinking, signal, responseFormat }) {
    const model = claudeModel(c.model);
    const { system, messages: msgs } = toClaude(messages);
    const json = responseFormat && responseFormat.json_schema && responseFormat.json_schema.schema;
    const body = {
      model: model.id,
      // Thinking (always on for these models) counts toward max_tokens: leave room for it.
      max_tokens: Math.max(2048, maxTokens + 8000),
      ...(system ? { system } : {}),
      messages: msgs,
      thinking: { type: 'adaptive' },
      output_config: {
        effort: json ? 'low' : thinking ? 'high' : 'medium',
        ...(json ? { format: { type: 'json_schema', schema: closeSchema(json) } } : {}),
      },
      // A refusal is answered by a fallback model instead of stopping (not on Haiku).
      ...(model.fallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    };
    const client = this.claude(c);
    const started = this.now();
    let firstAt = 0;
    let stream;
    try {
      stream = client.beta.messages.stream(body, { signal });
      for await (const ev of stream) {
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta' && ev.delta.text) {
          if (!firstAt) firstAt = this.now();
          yield { content: ev.delta.text, reasoning: '' };
        }
      }
      const msg = await stream.finalMessage();
      if (msg.stop_reason === 'refusal') yield { content: `\n\n${model.name} declined to answer this.`, reasoning: '' };
      const u = msg.usage || {};
      const secs = Math.max(0.001, (this.now() - (firstAt || started)) / 1000);
      yield {
        content: '', reasoning: '', finish: msg.stop_reason,
        tokensPerSecond: u.output_tokens ? u.output_tokens / secs : undefined,
        promptTokens: u.input_tokens,
        usage: { model: msg.model || model.id, name: model.name, input: u.input_tokens || 0, output: u.output_tokens || 0, cost: costOf(model.id, u) },
      };
    } catch (err) {
      if (signal && signal.aborted) throw new Error('stopped');
      throw new Error(friendly(err, 'claude'));
    }
  }

  async *chatOpenAI(c, { messages, maxTokens, thinking, signal, responseFormat }) {
    const url = `${String(c.baseUrl).replace(/\/+$/, '')}/chat/completions`;
    // Gemini thinks more when asked to (Thinking mode); short JSON decisions think little.
    const effort = c.provider === 'gemini' ? (responseFormat ? 'low' : thinking ? 'high' : null) : null;
    const send = (withExtras) => this.fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.apiKey}` },
      body: JSON.stringify({
        model: c.model, messages: toOpenAI(messages), stream: true, max_tokens: Math.max(1024, maxTokens),
        stream_options: { include_usage: true },
        ...(withExtras && responseFormat ? { response_format: responseFormat } : {}),
        ...(withExtras && effort ? { reasoning_effort: effort } : {}),
      }),
      signal,
    });
    const started = this.now();
    let res;
    try {
      res = await send(true);
      // Some services or models don't take a JSON schema or a thinking level: once more without.
      if (res.status === 400 && (responseFormat || effort)) res = await send(false);
    } catch (err) {
      if (signal && signal.aborted) throw new Error('stopped');
      throw new Error(friendly(err, c.provider));
    }
    if (!res.ok) {
      let detail = '';
      try { const j = await res.json(); detail = (j.error && (j.error.message || j.error)) || JSON.stringify(j); } catch { /* none */ }
      throw new Error(friendly({ status: res.status, message: String(detail) }, c.provider));
    }
    const decoder = new TextDecoder();
    let buf = '';
    let usage = null;
    let firstAt = 0;
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') continue;
        let j;
        try { j = JSON.parse(data); } catch { continue; }
        if (j.error) throw new Error(friendly({ status: 400, message: j.error.message || String(j.error) }, c.provider));
        if (j.usage) usage = j.usage;
        const d = j.choices && j.choices[0] && j.choices[0].delta;
        if (d && d.content) { if (!firstAt) firstAt = this.now(); yield { content: d.content, reasoning: '' }; }
      }
    }
    const secs = Math.max(0.001, (this.now() - (firstAt || started)) / 1000);
    yield {
      content: '', reasoning: '',
      tokensPerSecond: usage && usage.completion_tokens ? usage.completion_tokens / secs : undefined,
      promptTokens: usage ? usage.prompt_tokens : undefined,
      usage: { model: c.model, name: c.provider === 'gemini' ? `Gemini (${c.model})` : c.model, input: usage ? usage.prompt_tokens || 0 : 0, output: usage ? usage.completion_tokens || 0 : 0, cost: null },
    };
  }

  // A short request to check the key works: { ok, message }.
  async check(provider = null) {
    try {
      let text = '';
      for await (const d of this.chat({ messages: [{ role: 'user', content: 'Reply with the single word: ready' }], maxTokens: 20, provider })) text += d.content || '';
      return { ok: true, message: `Works: ${this.label(provider)} answered.` };
    } catch (err) {
      return { ok: false, message: err.message };
    }
  }
}

// "Ask Claude: …", "use Gemini to …", "Claude, …": the question for the online AI, or null.
function cloudRequest(text) {
  const t = String(text || '').trim();
  const m = t.match(/^(?:(?:hey |ok )?(?:aeva|eva|ava)[,!.]?\s+)?(?:please\s+)?(?:ask|use)\s+(?:the\s+)?(claude|gemini|gpt|chatgpt|openai|the online ai|online ai|the cloud|cloud ai)\s*(?:to\s+|:|,|-|—)?\s*(.+)$/is);
  if (m && m[2].trim().length > 1) return { who: m[1].toLowerCase(), question: m[2].trim() };
  const n = t.match(/^(claude|gemini)\s*[,:]\s*(.+)$/is);
  if (n && n[2].trim().length > 1) return { who: n[1].toLowerCase(), question: n[2].trim() };
  return null;
}

module.exports = { CloudAI, CLAUDE_MODELS, DEFAULT_CLAUDE, PRESETS, PROVIDERS, GEMINI_URL, toClaude, toOpenAI, closeSchema, costOf, cloudRequest, claudeModel };
