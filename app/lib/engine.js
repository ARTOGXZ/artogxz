'use strict';
// Runs llama-server from the drive and talks to it over localhost.

const fs = require('fs');
const net = require('net');
const crypto = require('crypto');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { engineBinary } = require('./paths');
const { engineEnv } = require('./hardware');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PROMPT_CACHE_MB = 512;
// Qwen3.5 can't go back a few words in what it has read, only to a saved snapshot (50 MB each, up
// to 4 per prompt): its decision prompt takes about 215 MB and its answer prompt about 300 MB, so
// at 512 MB each pushed the other out and every question was read in full again (measured on an
// M4: 18 s before the first word, 1.2 s when both fit). Room for both with 16 GB or more.
const promptCacheMB = (totalRamGB) => (totalRamGB >= 15 ? 1024 : PROMPT_CACHE_MB);
// A snapshot at least this many tokens after the last (the engine's default is 8192, more than a
// whole prompt here): when only the end of the instructions changed (a new memory), reading
// resumes from the snapshot before it (measured: 645 tokens instead of 3,126).
const CHECKPOINT_STEP = 512;

// llama-server's command line. Two of its memory defaults are turned down:
// --cache-ram: earlier prompts the engine keeps in RAM to resume instead of reading them again.
//   The default (up to 8 GB) could push a 16 GB Mac into swapping after a long chat, so it is
//   capped at PROMPT_CACHE_MB. Each question first asks the model for a decision (lib/decide.js)
//   with the same long instructions, then for the answer with the chat: with one slot, each
//   pushes the other out of the engine's memory, so both were read in full every time (on the
//   12B, about 4 s for the decision alone). With this small cache both can be resumed. A prompt
//   larger than the cap is simply not kept, as before.
// --ctx-checkpoints: snapshots that let models with sliding-window attention (Gemma)
//   reuse the start of a chat. The default keeps up to 32 per chat; a few are enough here.
// embedding: a server that only turns text into vectors (/v1/embeddings); the whole
// text is one batch, which models that read in both directions need.
// cool (Settings → This device → Keep it cool): fewer threads and smaller batches, so the
//   chip works less hard at once. It does not change the work per word, so it helps most
//   while the engine reads a question (prompt, images, audio); answers come a little slower.
const COOL = { batch: 256, ubatch: 128 };
// draftPath: a small model of the same family that drafts words for the big one to check
// (speculative decoding). llama.cpp b12822 needs --spec-type draft-simple for a plain model;
// if the two vocabularies don't match it carries on without it.
// lookup (Settings → This device → Reuse words from the chat): the engine guesses the next words
//   from text already in the chat (a repeated name, a quoted line, code being edited) and the
//   model checks them all in one step, as with a helper model. No extra model; about 16 MB.
//   Answers stay the same: every guessed word is checked by the model (above temperature 0 by
//   rejection sampling, llama.cpp server-context.cpp use_spec_rejection), so only the speed
//   changes. ngram-mod with llama.cpp's own default sizes (--spec-default). With a helper model
//   both run; the lookup is tried first. If an engine refuses it, main.js starts it again
//   without it (LOOKUP_REFUSED tells such an error).
const LOOKUP = ['ngram-mod'];
const LOOKUP_REFUSED = /spec|ngram|unknown argument|invalid argument|error while handling argument/i;
// compact (Settings → This device → Compact conversation memory): the conversation the engine
//   holds (the KV cache) is stored at 8 bits instead of 16, about half the memory, with flash
//   attention (llama.cpp needs it for a smaller V cache). If an engine refuses these settings,
//   main.js starts it again without them (COMPACT_REFUSED tells such an error).
const COMPACT = ['-fa', 'on', '--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0'];
const COMPACT_REFUSED = /flash.?attn|flash.?attention|cache.?type|invalid argument|unknown argument|quantiz|error while handling argument/i;
// devices: engine device ids to put the model on (e.g. ['Vulkan1']); empty lets the engine choose.
// slotDir: an empty folder the engine needs before it allows erasing its working memory
//   (POST /slots/0?action=erase, Engine.eraseSlot): the screen guide erases it after each look,
//   so nothing from the screen stays there or goes into the prompt cache. Aeva never asks the
//   engine to save anything there.
function serverArgs({ modelPath, mmprojPath, contextTokens, port, embedding = false, cool = false, threads = 0, draftPath = null, compact = false, lookup = false, devices = [], slotDir = null, cacheMB = PROMPT_CACHE_MB }) {
  // --cors-origins localhost: llama-server answers any web page by default (CORS "*"), so a
  //   site open in any browser on this computer could use the model or read the prompt it is
  //   working on (GET /slots). With "localhost" it refuses requests from other origins. The
  //   API key (LLAMA_API_KEY, set in start()) also keeps out other programs on this computer.
  const args = ['-m', modelPath, '--host', '127.0.0.1', '--port', String(port),
    '-c', String(contextTokens), '-np', '1', '--no-webui', '--alias', 'local',
    '--cache-ram', String(embedding ? PROMPT_CACHE_MB : cacheMB), '--ctx-checkpoints', '4', '--checkpoint-min-step', String(CHECKPOINT_STEP), '--cors-origins', 'localhost'];
  if (embedding) args.push('--embedding', '-b', String(contextTokens), '-ub', String(contextTokens));
  else args.push('--jinja');
  if (mmprojPath) args.push('--mmproj', mmprojPath);
  if (slotDir && !embedding) args.push('--slot-save-path', slotDir);
  if (devices && devices.length && !embedding) args.push('--device', devices.join(','));
  if (compact && !embedding) args.push(...COMPACT);
  const spec = [];
  if (draftPath && !embedding) { args.push('--spec-draft-model', draftPath); spec.push('draft-simple'); }
  if (lookup && !embedding) spec.push(...LOOKUP);
  if (spec.length) args.push('--spec-type', spec.join(','));
  if (cool && !embedding) {
    if (threads > 0) args.push('-t', String(threads), '-tb', String(threads));
    args.push('-b', String(COOL.batch), '-ub', String(COOL.ubatch));
  }
  return args;
}

// Where the engine put the model, from its log:
//   "llama_model_load_from_file_impl: using device Vulkan0 (NVIDIA GeForce RTX 3060) (0000:01:00.0) - 11034 MiB free"
//   "load_tensors: offloaded 49/49 layers to GPU"
function readPlacement(lines) {
  const devices = [];
  let layers = null;
  for (const line of lines) {
    const d = line.match(/using device (\S+) \((.+?)\)(?: \([^)]*\))? - (\d+) MiB free/);
    if (d && !devices.some((x) => x.id === d[1])) devices.push({ id: d[1], name: d[2], freeMiB: Number(d[3]) });
    const l = line.match(/offloaded (\d+)\/(\d+) layers to GPU/);
    if (l && !layers) layers = { onGpu: Number(l[1]), total: Number(l[2]) }; // the first: the main model, not the helper
  }
  return { devices, layers };
}

class Engine extends EventEmitter {
  constructor(logDir, logName = 'engine.log') {
    super();
    this.logDir = logDir;
    this.logName = logName;
    this.proc = null;
    this.port = null;
    this.logTail = [];
    this.inputs = ['text'];
    this.apiKey = '';
  }

  // Every request but /health needs the key this engine was started with.
  headers(extra = {}) {
    return { ...extra, ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}) };
  }

  get running() {
    return Boolean(this.proc && this.proc.exitCode === null);
  }

  // Resolves when the model is loaded; rejects with the engine's last log lines if it fails.
  async start(opts) {
    await this.stop();
    this.lastOpts = opts; // to load the same again after sleep()
    this.sleeping = false;
    this.starting = true;
    try {
      return await this.startNow(opts);
    } finally {
      this.starting = false;
      this.lastUsed = Date.now();
    }
  }

  async startNow({ engineDir, modelPath, mmprojPath, contextTokens, timeoutMs = 15 * 60 * 1000, embedding = false, cool = false, threads = 0, draftPath = null, compact = false, lookup = false, devices = [], cacheMB = PROMPT_CACHE_MB }) {
    const port = await freePort();
    const slotDir = path.join(this.logDir, '..', 'runtime-slots');
    try { fs.mkdirSync(slotDir, { recursive: true }); } catch { /* the engine runs without erasing */ }
    const args = serverArgs({ modelPath, mmprojPath, contextTokens, port, embedding, cool, threads, draftPath, compact, lookup, devices, slotDir, cacheMB });
    const seen = []; // log lines until loaded, for readPlacement
    // A new random key each start. It goes in the environment (llama.cpp reads LLAMA_API_KEY),
    // not on the command line, so it isn't in engine.log or the process list.
    const apiKey = crypto.randomBytes(24).toString('base64url');

    fs.mkdirSync(this.logDir, { recursive: true });
    const log = fs.createWriteStream(path.join(this.logDir, this.logName));
    log.write(`$ ${engineBinary(engineDir)} ${args.join(' ')}\n`);
    this.logTail = [];
    const proc = spawn(engineBinary(engineDir), args, {
      cwd: engineDir, env: { ...engineEnv(engineDir), LLAMA_API_KEY: apiKey }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.proc = proc;
    this.port = port;
    this.apiKey = apiKey;
    const onData = (buf) => {
      log.write(buf);
      for (const line of String(buf).split(/\r?\n/)) {
        if (!line.trim()) continue;
        this.logTail.push(line);
        if (seen.length < 4000) seen.push(line);
      }
      if (this.logTail.length > 40) this.logTail.splice(0, this.logTail.length - 40);
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    let exited = null;
    proc.on('error', (err) => { exited = err.message; });
    proc.on('exit', (code, signal) => {
      exited = exited || `engine exited (code ${code}${signal ? `, ${signal}` : ''})`;
      log.end();
      if (this.proc === proc) {
        this.proc = null;
        this.emit('exit', exited);
      }
    });

    const started = Date.now();
    while (true) {
      if (exited) throw new Error(`${exited}\n${this.logTail.slice(-8).join('\n')}`);
      if (Date.now() - started > timeoutMs) {
        await this.stop();
        throw new Error('The model took too long to load.');
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.ok) break;
      } catch { /* not listening yet */ }
      this.emit('loading', Math.round((Date.now() - started) / 1000));
      await sleep(500);
    }
    this.inputs = await this.readInputs();
    this.speculative = draftPath ? await this.readSpeculative() : false;
    this.placement = readPlacement(seen);
    return { port, inputs: this.inputs, speculative: this.speculative, placement: this.placement };
  }

  // Erases what the engine holds of the last prompt (its working memory for slot 0), so it isn't
  // kept or put in the prompt cache. Used after each look of the screen guide (lib/guide.js).
  async eraseSlot() {
    if (!this.port) return false;
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/slots/0?action=erase`, { method: 'POST', headers: this.headers(), signal: AbortSignal.timeout(5000) });
      return res.ok;
    } catch {
      return false;
    }
  }

  // Whether the helper model is really in use (llama-server's /slots says so per slot). With the
  // word lookup on too, the slots are speculative even if the helper didn't match, so this can
  // read true for the lookup alone.
  async readSpeculative() {
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/slots`, { headers: this.headers() });
      const slots = await res.json();
      return Array.isArray(slots) && slots.length > 0 && slots.every((s) => s.speculative === true);
    } catch {
      return false;
    }
  }

  async readInputs() {
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/v1/models`, { headers: this.headers() });
      const body = await res.json();
      const arch = body.data && body.data[0] && body.data[0].architecture;
      if (arch && Array.isArray(arch.input_modalities)) return arch.input_modalities;
    } catch { /* older engine */ }
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}/props`, { headers: this.headers() });
      const m = (await res.json()).modalities || {};
      return ['text', ...(m.vision ? ['image'] : []), ...(m.audio ? ['audio'] : [])];
    } catch {
      return ['text'];
    }
  }

  // For a text-to-speech model: the voices it offers (GET /props).
  async voices() {
    try {
      const props = await (await fetch(`http://127.0.0.1:${this.port}/props`, { headers: this.headers() })).json();
      return Array.isArray(props.voices) ? props.voices : [];
    } catch {
      return [];
    }
  }

  // Speech for a piece of text, as WAV bytes (POST /tts).
  async tts({ text, voice, speed = 1, signal }) {
    const res = await fetch(`http://127.0.0.1:${this.port}/tts`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ input: text, voice, speed, response_format: 'wav' }),
      signal,
    });
    if (!res.ok) {
      let detail = await res.text();
      try { detail = JSON.parse(detail).error.message; } catch { /* keep text */ }
      throw new Error(detail || `voice engine error ${res.status}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  // Free the memory while unused: the model is unloaded, and loaded again (the same way) by the
  // next chat() or wake(). Not while an answer is being written.
  async sleep() {
    if (!this.running || this.inflight > 0 || !this.lastOpts || this.waking || this.starting) return false;
    await this.stop();
    this.sleeping = true;
    this.emit('sleep');
    return true;
  }

  wake() {
    if (!this.sleeping) return Promise.resolve(true);
    if (!this.waking) {
      this.emit('waking');
      this.lastUsed = Date.now();
      this.waking = this.start(this.lastOpts).then(() => { this.emit('awake'); return true; })
        .finally(() => { this.waking = null; });
    }
    return this.waking;
  }

  async stop() {
    const proc = this.proc;
    if (!proc) return;
    this.proc = null;
    await new Promise((resolve) => {
      const timer = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* gone */ } resolve(); }, 4000);
      proc.once('exit', () => { clearTimeout(timer); resolve(); });
      try { proc.kill(); } catch { clearTimeout(timer); resolve(); }
    });
  }

  // Streams an OpenAI-style chat completion; yields {content, reasoning}.
  // Vectors for texts (an embedding server), in the same order.
  async embed(texts, signal) {
    const res = await fetch(`http://127.0.0.1:${this.port}/v1/embeddings`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ model: 'local', input: texts }),
      signal,
    });
    if (!res.ok) throw new Error(`embedding error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    return body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
  }

  // responseFormat: an OpenAI-style response_format; the engine then only writes output
  // that matches it (a JSON schema is turned into a grammar).
  async *chat(opts) {
    if (this.sleeping) await this.wake();
    this.inflight = (this.inflight || 0) + 1;
    this.lastUsed = Date.now();
    try {
      yield* this.chatNow(opts);
    } finally {
      this.inflight--;
      this.lastUsed = Date.now();
    }
  }

  async *chatNow({ messages, maxTokens, thinking, signal, responseFormat = null, temperature = null, cachePrompt = true }) {
    const res = await fetch(`http://127.0.0.1:${this.port}/v1/chat/completions`, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        model: 'local',
        messages,
        stream: true,
        max_tokens: maxTokens,
        cache_prompt: cachePrompt,
        chat_template_kwargs: { enable_thinking: Boolean(thinking) },
        ...(responseFormat ? { response_format: responseFormat } : {}),
        ...(temperature != null ? { temperature } : {}),
      }),
      signal,
    });
    if (!res.ok) {
      let detail = await res.text();
      try { detail = JSON.parse(detail).error.message; } catch { /* keep text */ }
      throw new Error(detail || `engine error ${res.status}`);
    }
    yield* parseSse(res.body);
  }
}

async function* parseSse(body) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:') && !line.startsWith('error:')) continue;
      const data = line.slice(line.indexOf(':') + 1).trim();
      if (data === '[DONE]') return;
      let json;
      try { json = JSON.parse(data); } catch { continue; }
      if (json.error || line.startsWith('error:')) throw new Error((json.error && json.error.message) || json.message || data);
      const choice = json.choices && json.choices[0];
      if (!choice) continue;
      const d = choice.delta || {};
      yield {
        content: d.content || '',
        reasoning: d.reasoning_content || '',
        finish: choice.finish_reason || null,
        tokensPerSecond: json.timings ? json.timings.predicted_per_second : undefined,
        // How much the model read before writing (instructions, notes, chat) and how long that took.
        promptTokens: json.timings ? json.timings.prompt_n : undefined,
        promptMs: json.timings ? json.timings.prompt_ms : undefined,
      };
    }
  }
}

module.exports = { Engine, parseSse, freePort, serverArgs, readPlacement, COOL, COMPACT, COMPACT_REFUSED, LOOKUP, LOOKUP_REFUSED, PROMPT_CACHE_MB, promptCacheMB, CHECKPOINT_STEP };
