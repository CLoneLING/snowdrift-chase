// WebAudio 程序合成音效
export class Audio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
  }

  ensure() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(this.ctx.destination);
    this._noiseBuf = this._makeNoise();
    this._engine();
    this._siren();
  }

  resume() { this.ctx?.resume(); }

  // 总开关（设置面板）
  setMuted(m) {
    this.muted = !!m;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.55;
  }

  _makeNoise() {
    const len = this.ctx.sampleRate * 1;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  _engine() {
    const c = this.ctx;
    this.engOsc = c.createOscillator();
    this.engOsc.type = 'sawtooth';
    this.engOsc.frequency.value = 55;
    this.engFilter = c.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 400;
    this.engGain = c.createGain();
    this.engGain.gain.value = 0.0;
    // 方波副音让它更"像素"
    this.engOsc2 = c.createOscillator();
    this.engOsc2.type = 'square';
    this.engOsc2.frequency.value = 27;
    this.engGain2 = c.createGain();
    this.engGain2.gain.value = 0.0;
    this.engOsc.connect(this.engFilter);
    this.engOsc2.connect(this.engFilter);
    this.engFilter.connect(this.engGain).connect(this.master);
    this.engGain2.connect(this.master);
    this.engOsc.start();
    this.engOsc2.start();
  }

  _siren() {
    const c = this.ctx;
    this.sirenOsc = c.createOscillator();
    this.sirenOsc.type = 'square';
    this.sirenOsc.frequency.value = 700;
    this.sirenGain = c.createGain();
    this.sirenGain.gain.value = 0;
    const lfo = c.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 2.1;
    const lfoGain = c.createGain();
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain).connect(this.sirenOsc.frequency);
    lfo.start();
    this.sirenOsc.connect(this.sirenGain).connect(this.master);
    this.sirenOsc.start();
  }

  // 速度 0..1, load 0..1
  engine(speed01, load, on) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const f = 48 + speed01 * 150;
    this.engOsc.frequency.setTargetAtTime(f, t, 0.08);
    this.engOsc2.frequency.setTargetAtTime(f * 0.5, t, 0.08);
    this.engFilter.frequency.setTargetAtTime(300 + speed01 * 1400 + load * 500, t, 0.1);
    const g = on ? 0.05 + load * 0.07 + speed01 * 0.04 : 0;
    this.engGain.gain.setTargetAtTime(g, t, 0.1);
    this.engGain2.gain.setTargetAtTime(g * 0.4, t, 0.1);
  }

  siren(dist, on) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const g = on ? Math.max(0, 0.10 * (1 - dist / 90)) : 0;
    this.sirenGain.gain.setTargetAtTime(g, t, 0.15);
  }

  _noiseShot(dur, freq, vol, decay = 0.08) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = this._noiseBuf;
    const f = c.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 1.2;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t); src.stop(t + dur + 0.02);
  }

  shot() { this._noiseShot(0.22, 1800, 0.5); this._blip(220, 0.07, 'square', 0.25); }
  boom() {
    this._noiseShot(0.7, 180, 0.8);
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.5);
    const g = c.createGain();
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.65);
  }
  thud(strength = 1) { this._noiseShot(0.18, 300, Math.min(0.7, 0.3 * strength)); }
  screech(vol = 0.2) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = this._noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2600; f.Q.value = 6;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    src.connect(f).connect(g).connect(this.master);
    src.start(t); src.stop(t + 0.3);
  }
  _blip(freq, dur, type = 'square', vol = 0.2) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  ui() { this._blip(880, 0.08, 'square', 0.18); }
  uiLow() { this._blip(330, 0.14, 'square', 0.2); }
  hurt() { this._noiseShot(0.3, 900, 0.45); this._blip(140, 0.2, 'sawtooth', 0.3); }
  nearmiss() { this._blip(1320, 0.06, 'square', 0.12); }
  wreck() { this._noiseShot(0.5, 500, 0.6); }
}
