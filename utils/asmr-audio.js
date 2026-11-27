function encodeWav16(samples, rate, gain = 1) {
  const len = samples.length;
  const buf = new ArrayBuffer(44 + len * 2);
  const view = new DataView(buf);
  const wStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  wStr(0, 'RIFF');
  view.setUint32(4, 36 + len * 2, true);
  wStr(8, 'WAVE');
  wStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  wStr(36, 'data');
  view.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] * gain));
    view.setInt16(44 + i * 2, s < 0 ? s * 32768 : s * 32767, true);
  }
  return buf;
}

function genPinkRain(seconds = 5, rate = 22050) {
  const len = Math.round(seconds * rate);
  const out = new Float32Array(len);
  let b0 = 0, b1 = 0, b2 = 0, lp = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.997 * b0 + w * 0.029;
    b1 = 0.985 * b1 + w * 0.032;
    b2 = 0.950 * b2 + w * 0.048;
    const raw = (b0 + b1 + b2 + w * 0.02) * 0.35;
    lp = lp * 0.72 + raw * 0.28;
    const fade = Math.min(1, i / (rate * 0.18), (len - 1 - i) / (rate * 0.18));
    out[i] = lp * fade;
  }
  return encodeWav16(out, rate, 1.3);
}

function genKneadTexture(seconds = 3, rate = 22050) {
  const len = Math.round(seconds * rate);
  const out = new Float32Array(len);
  let lp = 0;
  let prev = 0;
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    const w = Math.random() * 2 - 1;
    // Soft rubbery micro-crinkle + foam air breath
    const grainEnv = 0.55 + 0.45 * Math.sin(t * Math.PI * 2 * 4.5 + Math.sin(t * 9.0));
    const band = (w - prev) * 0.42;
    prev = w * 0.7 + prev * 0.3;
    lp = lp * 0.65 + (w * 0.15 + band * 0.55) * grainEnv * 0.35;
    const edge = Math.min(1, i / (rate * 0.05), (len - 1 - i) / (rate * 0.05));
    out[i] = lp * edge;
  }
  return encodeWav16(out, rate, 1.5);
}

function genPopSfx(pitchFactor = 1, rate = 22050) {
  const len = Math.round(0.095 * rate);
  const out = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    const env = Math.exp(-t * 58);
    // Rising crisp bubble sweep ("bloop-pop")
    const freq = (240 + 680 * (1 - Math.exp(-t * 85))) * pitchFactor;
    phase += (2 * Math.PI * freq) / rate;
    const popClick = i < 40 ? (Math.random() * 2 - 1) * (1 - i / 40) * 0.35 : 0;
    out[i] = (Math.sin(phase) * env * 0.72 + popClick) * Math.min(1, i / 12);
  }
  return encodeWav16(out, rate, 1.1);
}

function genSoftChime(rate = 22050) {
  const len = Math.round(0.95 * rate);
  const out = new Float32Array(len);
  const tau = 2 * Math.PI;
  for (let i = 0; i < len; i++) {
    const t = i / rate;
    const env = Math.exp(-t * 4.2) * Math.min(1, i / 160);
    const wave =
      0.58 * Math.sin(tau * 528 * t) +
      0.26 * Math.sin(tau * 792 * t) +
      0.16 * Math.sin(tau * 1056 * t);
    out[i] = wave * env * 0.5;
  }
  return encodeWav16(out, rate, 1.0);
}

class AsmrAudio {
  constructor() {
    this.enabled = false;
    this.hidden = false;
    this.prepared = false;
    this.paths = {};
    this.kneadCtx = null;
    this.rainCtx = null;
    this.chimeCtx = null;
    this.popPool = [];
    this.popIdx = 0;
    this.lastVolMs = 0;
    this.lastSentVol = -1;
    this.currentVol = 0;
    this.breathingOn = false;
  }

  _ensureDirFile(fs, name, builder) {
    const path = `${wx.env.USER_DATA_PATH}/${name}`;
    try {
      if (typeof fs.accessSync === 'function') {
        fs.accessSync(path);
        return path;
      }
    } catch (_) {}
    const wav = builder();
    try {
      fs.writeFileSync(path, wav, 'binary');
    } catch (_) {
      try {
        fs.writeFileSync(path, wav);
      } catch (_) {}
    }
    return path;
  }

  prepare() {
    if (this.prepared) return;
    if (typeof wx.getFileSystemManager !== 'function' || !wx.env?.USER_DATA_PATH) return;
    if (typeof wx.setInnerAudioOption === 'function') {
      try {
        wx.setInnerAudioOption({ obeyMuteSwitch: false });
      } catch (_) {}
    }
    const fs = wx.getFileSystemManager();
    this.paths = {
      knead: this._ensureDirFile(fs, 'sq_knead_v1.wav', () => genKneadTexture(3, 22050)),
      rain: this._ensureDirFile(fs, 'sq_rain_v1.wav', () => genPinkRain(5, 22050)),
      chime: this._ensureDirFile(fs, 'sq_chime_v1.wav', () => genSoftChime(22050)),
      pop0: this._ensureDirFile(fs, 'sq_pop0_v1.wav', () => genPopSfx(0.92, 22050)),
      pop1: this._ensureDirFile(fs, 'sq_pop1_v1.wav', () => genPopSfx(1.02, 22050)),
      pop2: this._ensureDirFile(fs, 'sq_pop2_v1.wav', () => genPopSfx(1.14, 22050)),
    };
    this.prepared = true;
  }

  _initContexts() {
    if (this.kneadCtx || typeof wx.createInnerAudioContext !== 'function') return;
    this.prepare();
    if (!this.paths.knead) return;

    const makeLoop = (src, vol) => {
      const c = wx.createInnerAudioContext();
      c.obeyMuteSwitch = false;
      c.loop = true;
      c.volume = vol;
      c.src = src;
      return c;
    };

    this.kneadCtx = makeLoop(this.paths.knead, 0);
    this.rainCtx = makeLoop(this.paths.rain, 0);

    this.chimeCtx = wx.createInnerAudioContext();
    this.chimeCtx.obeyMuteSwitch = false;
    this.chimeCtx.volume = 0.65;
    this.chimeCtx.src = this.paths.chime;

    this.popPool = [this.paths.pop0, this.paths.pop1, this.paths.pop2].map((src) => {
      const c = wx.createInnerAudioContext();
      c.obeyMuteSwitch = false;
      c.volume = 0.85;
      c.src = src;
      return c;
    });
  }

  toggle() {
    this._initContexts();
    this.enabled = !this.enabled;
    this._syncLoops();
    return this.enabled;
  }

  setEnabled(on) {
    this._initContexts();
    this.enabled = Boolean(on);
    this._syncLoops();
  }

  setBreathing(on) {
    this.breathingOn = Boolean(on);
    if (this.breathingOn && !this.enabled) {
      this._initContexts();
    }
    this._syncLoops();
  }

  setHidden(hidden) {
    this.hidden = Boolean(hidden);
    this._syncLoops();
  }

  _syncLoops() {
    const canKnead = this.enabled && !this.hidden;
    const canRain = (this.enabled || this.breathingOn) && !this.hidden;
    if (this.kneadCtx) {
      try {
        if (canKnead) this.kneadCtx.play();
        else this.kneadCtx.pause();
      } catch (_) {}
    }
    if (this.rainCtx) {
      try {
        if (canRain) this.rainCtx.play();
        else this.rainCtx.pause();
      } catch (_) {}
      this.rainCtx.volume = this.breathingOn && !this.hidden ? 0.34 : this.enabled && !this.hidden ? 0.08 : 0;
    }
  }

  updateSquish(energy) {
    if (!this.kneadCtx) return;
    const target = this.enabled && !this.hidden ? Math.min(0.85, energy * 0.9) : 0;
    this.currentVol += (target - this.currentVol) * 0.25;
    const clamped = Math.max(0, Math.min(1, this.currentVol));
    const now = Date.now();
    if (Math.abs(clamped - this.lastSentVol) > 0.04 || now - this.lastVolMs > 70) {
      this.lastVolMs = now;
      this.lastSentVol = clamped;
      this.kneadCtx.volume = clamped;
    }
  }

  playPop() {
    if (!this.enabled || this.hidden || !this.popPool.length) return;
    const ctx = this.popPool[this.popIdx % this.popPool.length];
    this.popIdx++;
    try {
      ctx.stop();
      ctx.play();
    } catch (_) {}
  }

  playChime() {
    if ((!this.enabled && !this.breathingOn) || this.hidden) return;
    if (!this.chimeCtx) this._initContexts();
    if (!this.chimeCtx) return;
    try {
      this.chimeCtx.stop();
      this.chimeCtx.play();
    } catch (_) {}
  }

  destroy() {
    const all = [this.kneadCtx, this.rainCtx, this.chimeCtx, ...this.popPool];
    for (const c of all) {
      if (!c) continue;
      try {
        c.stop();
        c.destroy();
      } catch (_) {}
    }
    this.kneadCtx = null;
    this.rainCtx = null;
    this.chimeCtx = null;
    this.popPool = [];
  }
}

module.exports = { AsmrAudio };
