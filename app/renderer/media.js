'use strict';
// Turns screenshots, images, videos, audio and voice into parts the model can read.
// Videos are sampled into timestamped frames (plus the start of the soundtrack when
// the model can hear), so no extra video tools are needed on the drive.
(function () {
  const AUDIO_RATE = 16000;

  function readAsDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  async function imageToJpeg(src, maxEdge = 1600, quality = 0.85) {
    const url = typeof src === 'string' ? src : URL.createObjectURL(src);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const k = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', quality);
    } finally {
      if (typeof src !== 'string') URL.revokeObjectURL(url);
    }
  }

  function encodeWav(samples, rate) {
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, 'data'); v.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // Decodes any audio (or the soundtrack of a video) to 16 kHz mono WAV, base64.
  async function audioToWav(blob, maxSeconds = 30) {
    const ctx = new AudioContext();
    let decoded;
    try {
      decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    } finally {
      ctx.close();
    }
    const seconds = Math.min(decoded.duration, maxSeconds);
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(seconds * AUDIO_RATE)), AUDIO_RATE);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start(0, 0, seconds);
    const rendered = await off.startRendering();
    return { data: encodeWav(rendered.getChannelData(0), AUDIO_RATE), seconds, totalSeconds: decoded.duration };
  }

  function fmtTime(s) {
    const m = Math.floor(s / 60);
    return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  }

  function seek(video, t) {
    return new Promise((resolve) => {
      const done = () => { video.removeEventListener('seeked', done); clearTimeout(timer); resolve(); };
      const timer = setTimeout(done, 4000);
      video.addEventListener('seeked', done);
      video.currentTime = t;
    });
  }

  // Samples about one frame per second, evenly spread, up to maxFrames.
  async function videoFrames(file, maxFrames, maxEdge = 640) {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = url;
    try {
      await new Promise((resolve, reject) => {
        v.onloadeddata = resolve;
        v.onerror = () => reject(new Error('This video format cannot be read. Try MP4 (H.264) or WebM.'));
      });
      let duration = v.duration;
      if (!Number.isFinite(duration)) {
        // WebM files written by browsers often omit their length; seeking to the end reveals it.
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 4000);
          v.ondurationchange = () => { if (Number.isFinite(v.duration)) { clearTimeout(timer); resolve(); } };
          v.currentTime = 1e101;
        });
        duration = v.duration;
      }
      if (!Number.isFinite(duration) || duration <= 0) throw new Error('This video has no readable length.');
      const n = Math.max(1, Math.min(maxFrames, Math.ceil(duration)));
      const k = Math.min(1, maxEdge / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(v.videoWidth * k));
      c.height = Math.max(1, Math.round(v.videoHeight * k));
      const g = c.getContext('2d');
      const frames = [];
      for (let i = 0; i < n; i++) {
        const t = (duration * (i + 0.5)) / n;
        await seek(v, t);
        g.drawImage(v, 0, 0, c.width, c.height);
        frames.push({ t, url: c.toDataURL('image/jpeg', 0.75) });
      }
      return { duration, frames };
    } finally {
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
    }
  }

  class Recorder {
    async start(maxSeconds, onAutoStop) {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.chunks = [];
      this.rec = new MediaRecorder(this.stream);
      this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
      this.rec.start();
      this.timer = setTimeout(onAutoStop, maxSeconds * 1000);
    }
    stop() {
      clearTimeout(this.timer);
      return new Promise((resolve) => {
        this.rec.onstop = () => {
          this.stream.getTracks().forEach((t) => t.stop());
          resolve(new Blob(this.chunks, { type: this.rec.mimeType }));
        };
        this.rec.stop();
      });
    }
  }

  window.PaiMedia = { readAsDataUrl, imageToJpeg, audioToWav, encodeWav, videoFrames, fmtTime, Recorder };
})();
