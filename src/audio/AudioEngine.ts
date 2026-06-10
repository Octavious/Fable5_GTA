/**
 * Fully procedural WebAudio: nothing is loaded, everything is synthesized.
 * Master chain: voices -> master gain -> compressor -> destination.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noiseBuf!: AudioBuffer;
  private muted = false;

  // engine voice
  private engOsc1!: OscillatorNode;
  private engOsc2!: OscillatorNode;
  private engFilter!: BiquadFilterNode;
  private engGain!: GainNode;
  private engNoise!: AudioBufferSourceNode;
  private engNoiseGain!: GainNode;

  // skid loop
  private skidSrc!: AudioBufferSourceNode;
  private skidGain!: GainNode;

  private lastShot = 0;

  /** Must be called from a user-gesture handler. */
  init(): void {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = new AudioContext();
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(comp);

    // 2s noise buffer reused everywhere
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < len; i++) {
      // half white / half brown-ish for body
      brown = (brown + (Math.random() * 2 - 1) * 0.04) * 0.98;
      d[i] = (Math.random() * 2 - 1) * 0.5 + brown * 6;
    }

    // --- engine voice ---
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 400;
    this.engFilter.Q.value = 1.4;
    this.engFilter.connect(this.engGain);
    this.engGain.connect(this.master);

    this.engOsc1 = ctx.createOscillator();
    this.engOsc1.type = 'sawtooth';
    this.engOsc2 = ctx.createOscillator();
    this.engOsc2.type = 'sawtooth';
    this.engOsc2.detune.value = 12;
    const sub = ctx.createGain(); sub.gain.value = 0.5;
    this.engOsc1.connect(this.engFilter);
    this.engOsc2.connect(sub); sub.connect(this.engFilter);
    this.engOsc1.start(); this.engOsc2.start();

    this.engNoiseGain = ctx.createGain();
    this.engNoiseGain.gain.value = 0;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass'; nf.frequency.value = 900; nf.Q.value = 0.6;
    this.engNoise = ctx.createBufferSource();
    this.engNoise.buffer = this.noiseBuf;
    this.engNoise.loop = true;
    this.engNoise.connect(nf); nf.connect(this.engNoiseGain);
    this.engNoiseGain.connect(this.master);
    this.engNoise.start();

    // --- skid loop ---
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    const sf = ctx.createBiquadFilter();
    sf.type = 'bandpass'; sf.frequency.value = 2200; sf.Q.value = 1.2;
    this.skidSrc = ctx.createBufferSource();
    this.skidSrc.buffer = this.noiseBuf;
    this.skidSrc.loop = true;
    this.skidSrc.playbackRate.value = 1.4;
    this.skidSrc.connect(sf); sf.connect(this.skidGain);
    this.skidGain.connect(this.master);
    this.skidSrc.start();

    // faint city ambience
    const amb = ctx.createBufferSource();
    amb.buffer = this.noiseBuf;
    amb.loop = true;
    amb.playbackRate.value = 0.3;
    const af = ctx.createBiquadFilter();
    af.type = 'lowpass'; af.frequency.value = 220;
    const ag = ctx.createGain(); ag.gain.value = 0.045;
    amb.connect(af); af.connect(ag); ag.connect(this.master);
    amb.start();
  }

  get ready(): boolean { return !!this.ctx; }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.value = m ? 0 : 0.85;
  }

  /** speed01 0..1 of vmax; throttle 0..1; called every frame. */
  engine(speed01: number, throttle: number, nitro: boolean): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // 4 fake gears: rpm saw rises within each band
    const gearPos = (speed01 * 4) % 1;
    const rpm = 0.25 + gearPos * 0.75;
    const f = 50 + rpm * 110 + speed01 * 60 + (nitro ? 30 : 0);
    this.engOsc1.frequency.setTargetAtTime(f, t, 0.04);
    this.engOsc2.frequency.setTargetAtTime(f * 1.5, t, 0.04);
    this.engFilter.frequency.setTargetAtTime(220 + throttle * 900 + speed01 * 500, t, 0.06);
    const vol = 0.05 + speed01 * 0.1 + throttle * 0.1;
    this.engGain.gain.setTargetAtTime(vol, t, 0.07);
    this.engNoiseGain.gain.setTargetAtTime(0.012 + speed01 * 0.05 + (nitro ? 0.05 : 0), t, 0.08);
  }

  skid(intensity: number): void {
    if (!this.ctx) return;
    this.skidGain.gain.setTargetAtTime(intensity * 0.16, this.ctx.currentTime, 0.05);
  }

  gunshot(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (t - this.lastShot < 0.035) return;
    this.lastShot = t;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 1.6 + Math.random() * 0.3;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 1700; f.Q.value = 0.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random() * 1.2, 0.09);
    // low thump
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.06);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.25, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(og); og.connect(this.master);
    o.start(t); o.stop(t + 0.1);
  }

  explosion(dist = 0): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const atten = 1 / (1 + dist * 0.02);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.6;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(60, t + 1.1);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.95 * atten, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random(), 1.3);
    // sub drop
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(28, t + 0.5);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.55 * atten, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(og); og.connect(this.master);
    o.start(t); o.stop(t + 0.7);
  }

  missileLaunch(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.setValueAtTime(0.8, t);
    src.playbackRate.exponentialRampToValueAtTime(2.2, t + 0.5);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.setValueAtTime(700, t);
    f.frequency.exponentialRampToValueAtTime(2600, t + 0.5);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random(), 0.9);
  }

  crash(intensity: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const v = Math.min(0.7, 0.12 + intensity * 0.05);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.9;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 1400;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random() * 1.5, 0.3);
  }

  pedHit(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(500, t);
    o.frequency.exponentialRampToValueAtTime(180, t + 0.18);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.25);
  }

  horn(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const fq of [392, 494]) {
      const o = this.ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = fq;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.05, t);
      g.gain.setValueAtTime(0.05, t + 0.25);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      o.connect(g); g.connect(this.master);
      o.start(t); o.stop(t + 0.35);
    }
  }

  suspend(): void { this.ctx?.suspend(); }
  resume(): void { this.ctx?.resume(); }
}
