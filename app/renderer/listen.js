'use strict';
/* global pai */
// Hands-free voice: one microphone, used for
//   - questions: recording until you stop talking (push-to-talk, the mic button, the wake word,
//     and conversation mode, which listens again after each spoken answer)
//   - the wake word: sound is passed to the keyword spotter only while there is sound
//   - interrupting: talking over Aeva while she speaks stops her and records the new question
// The microphone is open only while one of these needs it.
(function (root) {
  const RATE = 16000;
  const SEG_PAUSE_MS = 300; // a pause this long mid-question: the phrase before it is written down
  const LIVE_MS = 600; // how often the words so far are written down while the user talks
  const FRAME = 320; // 20 ms
  const FRAME_MS = 20;

  // The room's background level, learned while nobody is talking. It falls quickly
  // (a quiet moment) and rises slowly (a fan starting), so speech barely moves it.
  class Floor {
    constructor(start = 0.003) { this.value = start; }
    push(rms) {
      if (rms < this.value) this.value = this.value * 0.9 + rms * 0.1;
      else this.value = this.value * 0.998 + Math.min(rms, this.value * 4) * 0.002;
      this.value = Math.max(0.0005, Math.min(this.value, 0.05));
      return this.value;
    }
  }

  // Finds where a spoken question starts and ends, one 20 ms frame at a time.
  // push(rms) returns 'start', 'end', 'timeout' (nothing was said) or null.
  //
  // Noise is told from speech in three ways:
  //  - the noise level is the quietest moment of the last 1.5 s. Speech always has short
  //    gaps between words, so this follows the room (a fan, a phone microphone turning its
  //    gain up in silence) even while someone talks, and steady noise never counts as speech;
  //  - while someone talks, sound far below their own voice counts as quiet (a fan or a TV
  //    in the next room doesn't keep the recording going);
  //  - the recording ends when the last endMs were almost all quiet (a stray click doesn't
  //    restart the pause), and a recording with less than minSpeechMs of speech in it is
  //    "nothing said": it is never sent;
  //  - and it ends when nothing near the speaker's own loudness has come for strongEndMs,
  //    whatever else is going on: people talking in the background, a TV or traffic are
  //    further from the microphone, so they are clearly quieter than the speaker, but not
  //    quiet enough for the rule above (measured on real speech with a TV 15 dB below the
  //    voice: 68 of 75 questions kept recording to the 30 s limit before this).
  const WINDOW = 75; // 1.5 s of frames for the noise level
  const CALIBRATE = 10; // the first 200 ms only learn the room
  class Vad {
    constructor({ floor = 0.003, startMs = 120, endMs = 900, noSpeechMs = 8000, maxMs = 30000, minRms = 0.006, ratio = 3, heard = false, minSpeechMs = 250, strongEndMs = 1200, strongRatio = 0.55, voiceSkipMs = 800 } = {}) {
      Object.assign(this, { startMs, endMs, noSpeechMs, maxMs, minRms, ratio, heard, minSpeechMs });
      this.strongEndMs = Math.max(strongEndMs, endMs + 200);
      this.strongRatio = strongRatio;
      this.voiceSkipMs = voiceSkipMs;
      this.learnMs = 0;
      this.voice = 0;        // the speaker's own loudness (their louder moments)
      this.strongRun = 0;
      this.sinceStrong = 0;  // ms since the speaker was last near their own loudness
      this.floor = new Floor(floor);
      this.underway = heard; // speech was already going on at the first frame (the wake word, interrupting)
      this.recentRms = [];   // the last 1.5 s
      this.level = 0;        // the speaker's level
      this.run = 0;          // loud frames in a row
      this.speechMs = 0;
      this.voicedMs = heard ? minSpeechMs : 0;
      this.silenceMs = 0;
      this.elapsed = 0;
      this.done = false;
    }

    // The room's noise: the quietest moment of the last 1.5 s (with headroom, since the
    // quietest moment is below the average). When speech was under way from the first frame,
    // that moment may be speech, so the level learned before listening caps it.
    noise() {
      const win = this.recentRms.length >= CALIBRATE ? Math.min(...this.recentRms) * 1.3 : Infinity;
      if (this.underway) return Math.min(this.floor.value, win);
      return win === Infinity ? this.floor.value : win;
    }

    threshold() {
      return Math.max(this.minRms, this.noise() * this.ratio);
    }

    push(rms) {
      if (this.done) return null;
      this.elapsed += FRAME_MS;
      this.recentRms.push(rms);
      if (this.recentRms.length > WINDOW) this.recentRms.shift();
      let th = this.threshold();
      // While someone talks, sound far below their voice is quiet (a fan, a TV next door).
      if (this.heard && this.level) th = Math.max(th, this.level * 0.12);
      const calibrating = !this.heard && this.recentRms.length < CALIBRATE;
      const loud = rms > th && !calibrating;
      // The speaker's loudness: learned from their louder moments only (at least half of it),
      // so background sound never lowers it. Not from their first 0.8 s of speech: after a
      // silence the browser's gain control is turned up, so the first words come in two or
      // three times louder than the rest (seen in the app: 0.35-0.5, then 0.1-0.2), and
      // measured against them the rest of the question looked like background (on the 75
      // recordings with such a start, 21 were cut off mid-sentence; 7 now, as without it).
      if (loud) this.learnMs += FRAME_MS;
      if (loud && this.learnMs > this.voiceSkipMs && (!this.voice || rms > this.voice * this.strongRatio)) this.voice = this.voice ? this.voice * 0.97 + rms * 0.03 : rms;
      const strong = loud && this.voice && rms > this.voice * this.strongRatio;
      this.strongRun = strong ? this.strongRun + 1 : 0;
      // 60 ms or more near their loudness: still talking. The time since then stops during a
      // real quiet pause (300 ms or more): that is the pause rule's to judge, and a softer phrase
      // after it (" … and what was it about") must not find the time used up. Background talk
      // or traffic never leaves 300 ms of quiet, so there it keeps running.
      if (this.strongRun >= 3 || !this.voice) this.sinceStrong = 0; // (no level learned yet: the rule waits)
      else if (loud || this.silenceMs < SEG_PAUSE_MS) this.sinceStrong += FRAME_MS;
      if (loud) {
        this.run += 1;
        this.speechMs += FRAME_MS;
        this.voicedMs += FRAME_MS;
        this.level = this.level ? this.level * 0.95 + rms * 0.05 : rms;
        if (this.run >= 3) this.silenceMs = 0; // a click (under 60 ms) doesn't restart the pause
      } else {
        this.run = 0;
        this.speechMs = Math.max(0, this.speechMs - FRAME_MS);
        this.silenceMs += FRAME_MS;
        if (!this.heard) this.floor.push(rms);
      }
      if (!this.heard && this.speechMs >= this.startMs) {
        this.heard = true;
        return 'start';
      }
      // Less than minSpeechMs of speech in all: a knock or a cough, not a question.
      // trailMs: how long ago the speaker stopped (for measuring how quickly Aeva answers).
      const finish = (trail) => { this.done = true; this.trailMs = trail; return this.voicedMs >= this.minSpeechMs ? 'end' : 'timeout'; };
      if (this.heard && this.silenceMs >= this.endMs) return finish(this.silenceMs);
      if (this.heard && this.voicedMs >= this.minSpeechMs && this.sinceStrong >= this.strongEndMs) return finish(this.sinceStrong);
      if (!this.heard && this.elapsed >= this.noSpeechMs) { this.done = true; return 'timeout'; }
      if (this.elapsed >= this.maxMs) { if (this.heard) return finish(0); this.done = true; return 'timeout'; }
      return null;
    }
  }

  // Notices someone talking over Aeva's voice. Two references for what is only her voice
  // leaking back from the speakers:
  //  - out: how loud her voice is right now at the output (Kokoro's audio, measured by the
  //    page). The leak is a fairly fixed share of it (the coupling, learned while she speaks),
  //    so only sound clearly above that share counts. Before, the leak was learned only from
  //    quiet moments; through laptop speakers it never is quiet, so she could interrupt
  //    herself and record her own voice.
  //  - without out (the computer's own voice): the leak level, learned from quiet moments.
  class BargeIn {
    constructor({ minRms = 0.02, overEcho = 3, overFloor = 6, needMs = 300, overPlayback = 4 } = {}) {
      Object.assign(this, { minRms, overEcho, overFloor, needMs, overPlayback });
      this.echo = 0;
      this.ms = 0;
      this.coupling = 0; // mic level per unit of output level; kept from one answer to the next
    }

    reset() { this.echo = 0; this.ms = 0; }

    threshold(floor, out = null) {
      const playback = out != null && this.coupling ? out * this.coupling * this.overPlayback : 0;
      return Math.max(this.minRms, this.echo * this.overEcho, floor * this.overFloor, playback);
    }

    // true once someone has talked over the voice for needMs.
    push(rms, floor, out = null) {
      if (out != null && out > 0.005) {
        const r = rms / out;
        if (!this.coupling) this.coupling = r;
        else if (r < this.coupling) this.coupling = this.coupling * 0.9 + r * 0.1;          // falls quickly
        else if (r < this.coupling * this.overPlayback) this.coupling = this.coupling * 0.995 + r * 0.005; // rises slowly, not from talking
      }
      const th = this.threshold(floor, out);
      if (rms > th) {
        this.ms += FRAME_MS;
      } else {
        this.ms = Math.max(0, this.ms - 2 * FRAME_MS);
        this.echo = this.echo * 0.97 + rms * 0.03;
      }
      // What set it off, for the log: the mic level, the level needed, and her voice's level.
      if (this.ms >= this.needMs) { this.ms = 0; this.lastFire = { rms, th, out, coupling: this.coupling, floor }; return true; }
      return false;
    }
  }

  function rmsOf(frame) {
    let s = 0;
    for (let i = 0; i < frame.length; i++) s += frame[i] * frame[i];
    return Math.sqrt(s / frame.length);
  }

  // The loudest 20 ms in a stretch of sound (its RMS): how strongly someone spoke in it.
  function peakOf(samples, rate = RATE) {
    const n = Math.max(1, Math.round(rate * 0.02));
    let best = 0;
    for (let k = 0; k + n <= samples.length; k += n) best = Math.max(best, rmsOf(samples.subarray(k, k + n)));
    return best;
  }
  // A piece of a question cut at a pause holds speech only if it gets close to how loud the
  // user spoke elsewhere in it. A piece with just a breath, a click or room noise is left out:
  // speech-to-text models invent words for those ("You know.", "So much.", "Yeah.").
  const WEAK_PIECE = 0.3;
  function weakPiece(piece, loudest) {
    return loudest > 0 && peakOf(piece) < loudest * WEAK_PIECE;
  }

  // The last few seconds of sound, so a question can include what came just before.
  class Ring {
    constructor(seconds = 4) {
      this.buf = new Float32Array(seconds * RATE);
      this.total = 0; // samples ever pushed
    }
    push(frame) {
      for (let i = 0; i < frame.length; i++) this.buf[(this.total + i) % this.buf.length] = frame[i];
      this.total += frame.length;
    }
    // Samples from absolute position `from` up to now (clipped to what is kept).
    since(from) {
      const start = Math.max(from, this.total - this.buf.length, 0);
      const out = new Float32Array(this.total - start);
      for (let i = 0; i < out.length; i++) out[i] = this.buf[(start + i) % this.buf.length];
      return out;
    }
  }

  function concat(chunks) {
    const n = chunks.reduce((a, c) => a + c.length, 0);
    const out = new Float32Array(n);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  // A short, quiet sound when listening starts or ends.
  let chimeCtx = null;
  function chime(kind) {
    try {
      if (!chimeCtx || chimeCtx.state === 'closed') chimeCtx = new AudioContext();
      if (chimeCtx.state === 'suspended') chimeCtx.resume().catch(() => {});
      const t = chimeCtx.currentTime + 0.05; // a moment for an output that was asleep
      const notes = kind === 'start' ? [660, 880] : kind === 'end' ? [700, 520] : kind === 'alarm' ? [880, 660, 880, 660, 880, 660] : [520];
      notes.forEach((f, i) => {
        const o = chimeCtx.createOscillator();
        const g = chimeCtx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0, t + i * 0.09);
        g.gain.linearRampToValueAtTime(kind === 'alarm' ? 0.15 : 0.06, t + i * 0.09 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.12);
        o.connect(g).connect(chimeCtx.destination);
        o.start(t + i * 0.09);
        o.stop(t + i * 0.09 + 0.14);
      });
    } catch { /* no sound output */ }
  }

  class Listener {
    // hooks: onQuestion(samples, info), onState(state), onBargeIn(), onNoSpeech(info), onError(err),
    //        wantWake(), bargeIn(), isSpeaking(), wakeAudio(samples, at), wakeReset()
    constructor(hooks) {
      this.h = hooks;
      this.ring = new Ring(4);
      this.floor = new Floor();
      this.barge = new BargeIn();
      this.capture = null; // { vad, chunks, info }
      this.open = false;
      this.opening = null;
      this.feeding = false;
      this.quiet = 0;
      this.wakeBuf = [];
      this.wakeAt = 0;
      this.closeTimer = null;
      this.state = 'off';
      this.bgFailedAt = 0;   // when opening the microphone in the background last failed
      this.wakeWarned = false;
    }

    get listening() { return Boolean(this.capture); }
    // Whether speech has been heard in the recording going on now.
    get heardSpeech() { return Boolean(this.capture && this.capture.vad && this.capture.vad.heard); }

    setState(s) {
      if (s === this.state) return;
      this.state = s;
      if (this.h.onState) this.h.onState(s);
    }

    // Opens or closes the microphone to match what is needed now. Background uses (the wake
    // word, interrupting) don't retry for a minute after the microphone failed to open, and
    // only the wake word reports it (once): a computer without a microphone is normal.
    async refresh() {
      const background = !this.capture;
      const need = Boolean(this.capture || this.h.wantWake() || (this.h.isSpeaking() && this.h.bargeIn()));
      if (need && background && Date.now() - this.bgFailedAt < 60000) return;
      if (need) {
        clearTimeout(this.closeTimer);
        this.closeTimer = null;
        if (!this.open) {
          try {
            await this.openMic();
          } catch (err) {
            if (!background) throw err;
            this.bgFailedAt = Date.now();
            if (this.h.onBackgroundError) this.h.onBackgroundError(err);
            else if (this.h.wantWake() && !this.wakeWarned && this.h.onError) { this.wakeWarned = true; this.h.onError(err); }
            return;
          }
        }
      } else if (this.open && !this.closeTimer) {
        // Wait a moment: the voice often pauses between sentences.
        this.closeTimer = setTimeout(() => { this.closeTimer = null; if (!this.capture && !this.h.wantWake() && !(this.h.isSpeaking() && this.h.bargeIn())) this.closeMic(); }, 2500);
      }
      if (!this.capture) this.setState(this.open ? (this.h.wantWake() ? 'standby' : 'open') : 'off');
    }

    async openMic() {
      if (this.opening) return this.opening;
      this.opening = (async () => {
        try {
          await pai.askMic();
          this.stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
          });
          // "Reduce background noise" (Settings → Voice): RNNoise cleans the sound first
          // (mic-clean-worklet.js), at 48 kHz. If it can't load, the plain tap is used.
          this.denoising = false;
          const wantClean = Boolean(this.h.denoise && this.h.denoise());
          if (wantClean) {
            try {
              this.ctx = new AudioContext({ sampleRate: 48000 });
              if (this.ctx.sampleRate !== 48000) throw new Error(`the sound runs at ${this.ctx.sampleRate} Hz`);
              await this.ctx.audioWorklet.addModule('mic-clean-worklet.js');
              this.node = new AudioWorkletNode(this.ctx, 'mic-tap-clean');
              this.denoising = true;
            } catch (err) {
              if (this.ctx) this.ctx.close().catch(() => {});
              this.ctx = null;
              this.node = null;
              if (this.h.onDenoiseError) this.h.onDenoiseError(err);
            }
          }
          if (!this.node) {
            this.ctx = new AudioContext();
            await this.ctx.audioWorklet.addModule('mic-worklet.js');
            this.node = new AudioWorkletNode(this.ctx, 'mic-tap');
          }
          const src = this.ctx.createMediaStreamSource(this.stream);
          const mute = this.ctx.createGain();
          mute.gain.value = 0;
          src.connect(this.node).connect(mute).connect(this.ctx.destination);
          this.node.port.onmessage = (e) => {
            const d = e.data;
            if (d instanceof Float32Array) this.onFrame(d);
            else if (d && d.frame) { this.speechProb = d.vad; this.onFrame(d.frame); }
            else if (d && d.ready === false && this.h.onDenoiseError) this.h.onDenoiseError(new Error(`noise reduction needs 48 kHz sound, got ${d.rate} Hz`));
          };
          this.open = true;
        } catch (err) {
          this.closeMic();
          throw err;
        } finally {
          this.opening = null;
        }
      })();
      return this.opening;
    }

    closeMic() {
      if (this.node) this.node.port.onmessage = null;
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      if (this.ctx) this.ctx.close().catch(() => {});
      this.stream = null;
      this.ctx = null;
      this.node = null;
      this.open = false;
      this.denoising = false;
      if (this.feeding) { this.feeding = false; this.h.wakeReset(); }
      if (!this.capture) this.setState('off');
    }

    // Starts recording a question.
    // preRollMs: sound from just before (the start of a word); from: an absolute sample
    // position to start at instead (the wake word); heard: speech is already under way.
    async listen({ preRollMs = 300, from = null, heard = false, endMs = 900, noSpeechMs = 8000, maxMs = 30000, source = 'button', chimeOn = true } = {}) {
      if (this.capture) return;
      const info = { source };
      this.capture = { vad: null, chunks: [], info, pending: true, segStart: 0 };
      this.setState('listening');
      try {
        await this.refresh();
      } catch (err) {
        this.capture = null;
        this.setState('off');
        if (this.h.onError) this.h.onError(err);
        return;
      }
      this.bgFailedAt = 0; // it works now
      if (this.h.onBackgroundError) this.h.onBackgroundError(null);
      if (!this.capture) return; // cancelled while the microphone opened
      const start = from != null ? from : this.ring.total - Math.round((preRollMs / 1000) * RATE);
      this.capture.chunks.push(this.ring.since(start));
      this.capture.vad = new Vad({ floor: this.floor.value, endMs, noSpeechMs, maxMs, heard });
      this.capture.pending = false;
      if (this.feeding) { this.feeding = false; this.h.wakeReset(); }
      if (chimeOn) chime('start');
    }

    // Ends the recording now and hands over what was said (push-to-talk pressed again).
    finish() {
      const c = this.capture;
      if (!c) return;
      this.capture = null;
      this.deliver(c, c.vad && c.vad.heard ? 'end' : 'manual');
    }

    cancel() {
      if (!this.capture) return;
      this.capture = null;
      chime('end');
      this.refresh();
    }

    deliver(c, how) {
      const samples = concat(c.chunks);
      const seconds = samples.length / RATE;
      const heard = Boolean(c.vad && c.vad.heard);
      this.refresh();
      if (how === 'timeout' || (!heard && how !== 'manual') || seconds < 0.4) {
        chime('end');
        if (this.h.onNoSpeech) this.h.onNoSpeech(c.info);
        return;
      }
      // What is left after the phrases already handed over (onSegment).
      const tail = c.segStart ? samples.subarray(c.segStart) : null;
      // When the speaker stopped talking (the recording ends a pause later).
      const trail = c.vad ? (c.vad.trailMs != null ? c.vad.trailMs : c.vad.silenceMs) : 0;
      this.h.onQuestion(samples, { ...c.info, seconds, tail, speechEndAt: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - trail });
    }

    // The keyword spotter heard the name. at: where it started, in this page's sample count.
    wake(m) {
      if (this.capture) return false;
      const from = Math.max(0, (m.at || this.ring.total) - Math.round(0.3 * RATE));
      this.listen({ from, heard: true, endMs: 1300, noSpeechMs: 6000, source: 'wake' });
      return true;
    }

    onFrame(frame) {
      this.ring.push(frame);
      const rms = rmsOf(frame);
      const speaking = this.h.isSpeaking();
      const c = this.capture;
      if (!c) this.floor.push(rms);

      // Talking over Aeva.
      if (!c && speaking && this.h.bargeIn()) {
        const out = this.h.outputLevel ? this.h.outputLevel() : null;
        const fired = this.barge.push(rms, this.floor.value, out);
        // Her voice dips at the first 100 ms of someone talking over it, and comes back if it
        // stops short of an interruption.
        const duck = this.barge.ms >= 100;
        if (duck !== this.ducked && this.h.onDuck) { this.ducked = duck; this.h.onDuck(duck); }
        if (fired) {
          if (this.ducked && this.h.onDuck) { this.ducked = false; this.h.onDuck(false); }
          this.barge.reset();
          if (this.h.onBargeIn) this.h.onBargeIn(this.barge.lastFire || null);
          this.listen({ preRollMs: 700, heard: true, endMs: 900, source: 'interrupt', chimeOn: false }); // the first words came before it was sure
          return;
        }
      } else {
        this.barge.reset();
        if (this.ducked && this.h.onDuck) { this.ducked = false; this.h.onDuck(false); }
      }

      // The wake word: only while there is sound, not while recording or speaking.
      if (!c && !speaking && this.h.wantWake()) {
        const loud = rms > Math.max(0.004, this.floor.value * 2.5);
        if (loud && !this.feeding) {
          this.feeding = true;
          this.quiet = 0;
          const pre = this.ring.since(this.ring.total - Math.round(0.6 * RATE));
          this.wakeAt = this.ring.total - pre.length;
          this.wakeBuf = [pre];
        } else if (this.feeding) {
          this.wakeBuf.push(frame);
          this.quiet = loud ? 0 : this.quiet + 1;
        }
        if (this.feeding) {
          const n = this.wakeBuf.reduce((a, b) => a + b.length, 0);
          if (n >= 1600 || this.quiet > 75) {
            this.h.wakeAudio(concat(this.wakeBuf), this.wakeAt);
            this.wakeAt += n;
            this.wakeBuf = [];
          }
          if (this.quiet > 75) { // 1.5 s of quiet: start fresh next time
            this.feeding = false;
            this.h.wakeReset();
          }
        }
      } else if (this.feeding) {
        this.feeding = false;
        this.wakeBuf = [];
        this.h.wakeReset();
      }

      if (c && !c.pending) {
        c.chunks.push(frame);
        const ev = c.vad.push(rms);
        // A 300 ms pause after speech: the phrase so far goes to speech-to-text now (cut in the
        // middle of the pause), so only the last phrase is left when the question ends.
        if (!ev && this.h.onSegment && c.vad.heard && c.vad.silenceMs === SEG_PAUSE_MS) {
          const all = concat(c.chunks);
          const cut = all.length - Math.round((SEG_PAUSE_MS / 2000) * RATE);
          if (cut - c.segStart > RATE * 0.5) { this.h.onSegment(all.slice(c.segStart, cut), c.info); c.segStart = cut; }
        }
        // While the user talks: what was said since the last pause, every LIVE_MS, so the words
        // can be shown as they are spoken (onProgress).
        if (this.h.onProgress && c.vad.heard) {
          c.liveFrames = (c.liveFrames || 0) + frame.length;
          if (c.liveFrames >= RATE * (LIVE_MS / 1000)) {
            c.liveFrames = 0;
            const all = concat(c.chunks);
            if (all.length - c.segStart > RATE * 0.3) this.h.onProgress(all.slice(Math.max(c.segStart, all.length - RATE * 20)), c.info);
          }
        }
        // How loud it is now, against the level that counts as speech (for the meter).
        if (this.h.onLevel) this.h.onLevel(rms, c.vad.threshold(), c.vad.heard);
        if (ev === 'end' || ev === 'timeout') {
          this.capture = null;
          this.deliver(c, ev);
        }
      }
    }
  }

  const api = { Floor, Vad, BargeIn, Ring, rmsOf, peakOf, weakPiece, concat, chime, Listener, RATE, FRAME };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PaiListen = api;
})(typeof self !== 'undefined' ? self : this);
