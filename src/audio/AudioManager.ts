/**
 * Modular Web Audio engine.
 *
 * Buses: master -> { music, sfx, ambient, ui }. Every sound id has a synthesized
 * fallback so the game is fully audible with zero assets. When recorded
 * samples are registered via `registerSample(id, url)`, they take precedence
 * (decoded once, played with slight pitch/gain variation).
 *
 * Ambient battlefield bed is layered: wind noise + low rumble + randomly
 * scheduled distant artillery and small-arms crackle, intensity-controlled.
 */

export type SoundId =
  | 'click'
  | 'hover'
  | 'select'
  | 'error'
  | 'cannon'
  | 'artillery'
  | 'rockets'
  | 'rifles'
  | 'autocannon'
  | 'whistle'
  | 'explosion'
  | 'bigExplosion'
  | 'impactSmall'
  | 'bomb'
  | 'planes'
  | 'tankEngine'
  | 'truckEngine'
  | 'shipEngine'
  | 'footsteps'
  | 'radio'
  | 'capture'
  | 'reinforce'
  | 'deploy'
  | 'promote'
  | 'turn'
  | 'victory'
  | 'defeat';

export interface Volumes {
  master: number;
  music: number;
  sfx: number;
  ambient: number;
  ui: number;
}

type Bus = 'sfx' | 'ambient' | 'ui' | 'music';

const UI_SOUNDS: SoundId[] = ['click', 'hover', 'select', 'error', 'turn'];

export class AudioManager {
  private ctx: AudioContext | null = null;
  private buses = {} as Record<Bus | 'master', GainNode>;
  private noise: AudioBuffer | null = null;
  private samples = new Map<SoundId, AudioBuffer>();
  private sampleUrls = new Map<SoundId, string>();
  private ambientNodes: AudioNode[] = [];
  private ambientTimer: number | null = null;
  private intensity = 0.4;
  private lastPlayed = new Map<SoundId, number>();
  volumes: Volumes = { master: 0.8, music: 0.5, sfx: 0.8, ambient: 0.5, ui: 0.6 };

  /** Must be called from a user gesture (browser autoplay policy). */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const master = this.ctx.createGain();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master.connect(comp).connect(this.ctx.destination);
    this.buses.master = master;
    for (const b of ['music', 'sfx', 'ambient', 'ui'] as Bus[]) {
      const g = this.ctx.createGain();
      g.connect(master);
      this.buses[b] = g;
    }
    this.applyVolumes();
    this.noise = this.makeNoise(2);
    for (const [id, url] of this.sampleUrls) void this.loadSample(id, url);
  }

  setVolumes(v: Partial<Volumes>): void {
    this.volumes = { ...this.volumes, ...v };
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.buses.master.gain.setTargetAtTime(this.volumes.master, t, 0.05);
    this.buses.music.gain.setTargetAtTime(this.volumes.music, t, 0.05);
    this.buses.sfx.gain.setTargetAtTime(this.volumes.sfx, t, 0.05);
    this.buses.ambient.gain.setTargetAtTime(this.volumes.ambient, t, 0.05);
    this.buses.ui.gain.setTargetAtTime(this.volumes.ui, t, 0.05);
  }

  registerSample(id: SoundId, url: string): void {
    this.sampleUrls.set(id, url);
    if (this.ctx) void this.loadSample(id, url);
  }

  private async loadSample(id: SoundId, url: string): Promise<void> {
    try {
      const res = await fetch(url);
      const buf = await this.ctx!.decodeAudioData(await res.arrayBuffer());
      this.samples.set(id, buf);
    } catch (e) {
      console.warn(`Audio sample failed (${id}), using synth`, e);
    }
  }

  private makeNoise(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) {
      // slightly pinked noise for a warmer texture
      const w = Math.random() * 2 - 1;
      b = 0.97 * b + 0.03 * w;
      d[i] = w * 0.6 + b * 2.2;
    }
    return buf;
  }

  // ---------------------------------------------------------------- primitives

  private env(g: GainNode, t: number, a: number, peak: number, d: number): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  private noiseBurst(bus: Bus, t: number, opts: { dur: number; peak: number; freq: number; q?: number; type?: BiquadFilterType; attack?: number; sweepTo?: number; rate?: number }): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = opts.rate ?? 1;
    const f = ctx.createBiquadFilter();
    f.type = opts.type ?? 'lowpass';
    f.frequency.setValueAtTime(opts.freq, t);
    if (opts.sweepTo) f.frequency.exponentialRampToValueAtTime(opts.sweepTo, t + opts.dur);
    f.Q.value = opts.q ?? 0.7;
    const g = ctx.createGain();
    this.env(g, t, opts.attack ?? 0.005, opts.peak, opts.dur);
    src.connect(f).connect(g).connect(this.buses[bus]);
    src.start(t, Math.random() * 1.5);
    src.stop(t + opts.dur + 0.1);
  }

  private tone(bus: Bus, t: number, opts: { type: OscillatorType; f0: number; f1?: number; dur: number; peak: number; attack?: number }): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = opts.type;
    o.frequency.setValueAtTime(opts.f0, t);
    if (opts.f1) o.frequency.exponentialRampToValueAtTime(opts.f1, t + opts.dur);
    const g = ctx.createGain();
    this.env(g, t, opts.attack ?? 0.005, opts.peak, opts.dur);
    o.connect(g).connect(this.buses[bus]);
    o.start(t);
    o.stop(t + opts.dur + 0.1);
  }

  private boom(t: number, size: number, bus: Bus = 'sfx'): void {
    this.tone(bus, t, { type: 'sine', f0: 90 * (1.2 - size * 0.3), f1: 30, dur: 0.5 + size * 0.5, peak: 0.9 * size });
    this.noiseBurst(bus, t, { dur: 0.35 + size * 0.9, peak: 0.8 * size, freq: 2200, sweepTo: 120, rate: 0.6 });
    this.noiseBurst(bus, t, { dur: 0.08, peak: 0.5 * size, freq: 5000, type: 'highpass' });
  }

  // ---------------------------------------------------------------- public API

  play(id: SoundId, opts: { gain?: number } = {}): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    // Rate-limit identical sounds stacking in the same frame.
    const now = performance.now();
    if (now - (this.lastPlayed.get(id) ?? 0) < 35) return;
    this.lastPlayed.set(id, now);
    const bus: Bus = UI_SOUNDS.includes(id) ? 'ui' : 'sfx';
    const sample = this.samples.get(id);
    if (sample) {
      const src = ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = 0.94 + Math.random() * 0.12;
      const g = ctx.createGain();
      g.gain.value = (opts.gain ?? 1) * (0.85 + Math.random() * 0.15);
      src.connect(g).connect(this.buses[bus]);
      src.start();
      return;
    }
    this.synth(id, ctx.currentTime);
  }

  private synth(id: SoundId, t: number): void {
    switch (id) {
      case 'click':
        this.tone('ui', t, { type: 'square', f0: 1800, f1: 900, dur: 0.04, peak: 0.08 });
        this.noiseBurst('ui', t, { dur: 0.02, peak: 0.08, freq: 4000, type: 'highpass' });
        break;
      case 'hover':
        this.tone('ui', t, { type: 'sine', f0: 1200, dur: 0.03, peak: 0.03 });
        break;
      case 'select':
        this.tone('ui', t, { type: 'triangle', f0: 520, f1: 780, dur: 0.09, peak: 0.12 });
        this.noiseBurst('ui', t, { dur: 0.06, peak: 0.08, freq: 1800, type: 'bandpass', q: 3 });
        break;
      case 'error':
        this.tone('ui', t, { type: 'square', f0: 180, dur: 0.12, peak: 0.08 });
        this.tone('ui', t + 0.13, { type: 'square', f0: 140, dur: 0.14, peak: 0.08 });
        break;
      case 'turn':
        this.tone('ui', t, { type: 'triangle', f0: 392, dur: 0.18, peak: 0.12 });
        this.tone('ui', t + 0.16, { type: 'triangle', f0: 523, dur: 0.3, peak: 0.12 });
        this.noiseBurst('ui', t, { dur: 0.4, peak: 0.05, freq: 900, type: 'bandpass', q: 2 });
        break;
      case 'cannon':
        this.boom(t, 0.7);
        this.noiseBurst('sfx', t, { dur: 0.6, peak: 0.25, freq: 600, sweepTo: 200 });
        break;
      case 'artillery':
        this.boom(t, 1);
        this.noiseBurst('sfx', t + 0.05, { dur: 1.4, peak: 0.25, freq: 400, sweepTo: 80, rate: 0.5 });
        break;
      case 'rockets':
        for (let i = 0; i < 6; i++) {
          this.noiseBurst('sfx', t + i * 0.09, { dur: 0.7, peak: 0.28, freq: 3000, sweepTo: 600, type: 'bandpass', q: 1.2, attack: 0.03 });
          this.tone('sfx', t + i * 0.09, { type: 'sawtooth', f0: 220, f1: 90, dur: 0.5, peak: 0.04 });
        }
        break;
      case 'rifles':
        for (let i = 0; i < 7; i++) {
          const dt = i * 0.07 + Math.random() * 0.05;
          this.noiseBurst('sfx', t + dt, { dur: 0.09, peak: 0.35, freq: 2600, sweepTo: 500, type: 'lowpass' });
          this.tone('sfx', t + dt, { type: 'sine', f0: 160, f1: 60, dur: 0.08, peak: 0.12 });
        }
        break;
      case 'autocannon':
        for (let i = 0; i < 5; i++) this.boom(t + i * 0.11, 0.35);
        break;
      case 'whistle':
        this.tone('sfx', t, { type: 'sine', f0: 1600, f1: 500, dur: 0.75, peak: 0.06, attack: 0.2 });
        break;
      case 'explosion':
        this.boom(t, 0.85);
        break;
      case 'bigExplosion':
        this.boom(t, 1.2);
        this.boom(t + 0.12, 0.7);
        this.noiseBurst('sfx', t + 0.2, { dur: 2.2, peak: 0.18, freq: 500, sweepTo: 60, rate: 0.4 }); // debris rumble
        break;
      case 'impactSmall':
        for (let i = 0; i < 4; i++) this.noiseBurst('sfx', t + i * 0.06, { dur: 0.05, peak: 0.18, freq: 3500, type: 'highpass' });
        break;
      case 'bomb':
        this.tone('sfx', t, { type: 'sine', f0: 900, f1: 200, dur: 0.35, peak: 0.05, attack: 0.1 });
        this.boom(t + 0.3, 1.3);
        break;
      case 'planes': {
        const ctx = this.ctx!;
        for (const det of [0, 7, -5]) {
          const o = ctx.createOscillator();
          o.type = 'sawtooth';
          o.frequency.setValueAtTime(70 + det, t);
          o.frequency.linearRampToValueAtTime(110 + det, t + 0.9);
          o.frequency.linearRampToValueAtTime(60 + det, t + 2.2);
          const f = ctx.createBiquadFilter();
          f.type = 'lowpass';
          f.frequency.value = 600;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.09, t + 0.8);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 2.3);
          o.connect(f).connect(g).connect(this.buses.sfx);
          o.start(t);
          o.stop(t + 2.4);
        }
        this.noiseBurst('sfx', t, { dur: 2.2, peak: 0.15, freq: 1200, type: 'bandpass', q: 0.8, attack: 0.8 });
        break;
      }
      case 'tankEngine':
      case 'truckEngine':
      case 'shipEngine': {
        const ctx = this.ctx!;
        const base = id === 'tankEngine' ? 42 : id === 'truckEngine' ? 70 : 34;
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(base, t);
        o.frequency.linearRampToValueAtTime(base * 1.3, t + 0.5);
        o.frequency.linearRampToValueAtTime(base, t + 1.4);
        const lfo = ctx.createOscillator();
        lfo.frequency.value = id === 'tankEngine' ? 11 : 16;
        const lfoG = ctx.createGain();
        lfoG.gain.value = base * 0.15;
        lfo.connect(lfoG).connect(o.frequency);
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = id === 'shipEngine' ? 220 : 380;
        const g = ctx.createGain();
        this.env(g, t, 0.15, 0.22, 1.3);
        o.connect(f).connect(g).connect(this.buses.sfx);
        o.start(t);
        lfo.start(t);
        o.stop(t + 1.6);
        lfo.stop(t + 1.6);
        if (id === 'tankEngine') for (let i = 0; i < 10; i++) this.noiseBurst('sfx', t + i * 0.12, { dur: 0.05, peak: 0.05, freq: 2500, type: 'bandpass', q: 4 }); // track clank
        break;
      }
      case 'footsteps':
        for (let i = 0; i < 8; i++) this.noiseBurst('sfx', t + i * 0.13 + Math.random() * 0.04, { dur: 0.06, peak: 0.07, freq: 700, type: 'bandpass', q: 1.5 });
        break;
      case 'radio':
        this.noiseBurst('sfx', t, { dur: 0.25, peak: 0.12, freq: 1800, type: 'bandpass', q: 6 });
        this.tone('sfx', t + 0.25, { type: 'square', f0: 880, dur: 0.06, peak: 0.05 });
        this.tone('sfx', t + 0.35, { type: 'square', f0: 880, dur: 0.06, peak: 0.05 });
        this.tone('sfx', t + 0.45, { type: 'square', f0: 1320, dur: 0.12, peak: 0.05 });
        break;
      case 'capture':
        [392, 494, 587, 784].forEach((f, i) => this.tone('sfx', t + i * 0.11, { type: 'triangle', f0: f, dur: 0.25, peak: 0.12 }));
        break;
      case 'reinforce':
        this.tone('sfx', t, { type: 'sine', f0: 400, f1: 800, dur: 0.4, peak: 0.1 });
        this.noiseBurst('sfx', t, { dur: 0.4, peak: 0.06, freq: 3000, type: 'highpass' });
        break;
      case 'deploy':
        this.noiseBurst('sfx', t, { dur: 0.5, peak: 0.18, freq: 400, sweepTo: 120 });
        this.tone('sfx', t, { type: 'triangle', f0: 330, f1: 440, dur: 0.3, peak: 0.08 });
        break;
      case 'promote':
        [523, 659, 784, 1046].forEach((f, i) => this.tone('sfx', t + i * 0.08, { type: 'triangle', f0: f, dur: 0.35, peak: 0.1 }));
        break;
      case 'victory':
        [392, 523, 659, 784, 1046].forEach((f, i) => this.tone('music', t + i * 0.22, { type: 'triangle', f0: f, dur: 0.9, peak: 0.16 }));
        break;
      case 'defeat':
        [392, 349, 311, 262].forEach((f, i) => this.tone('music', t + i * 0.35, { type: 'triangle', f0: f, dur: 1.1, peak: 0.14 }));
        break;
    }
  }

  // ---------------------------------------------------------------- ambient bed

  startAmbient(weather: string): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.stopAmbient();
    const wind = ctx.createBufferSource();
    wind.buffer = this.noise;
    wind.loop = true;
    const wf = ctx.createBiquadFilter();
    wf.type = 'bandpass';
    wf.frequency.value = weather === 'snow' ? 700 : 400;
    wf.Q.value = 0.6;
    const wg = ctx.createGain();
    wg.gain.value = weather === 'rain' ? 0.1 : weather === 'snow' ? 0.14 : 0.06;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.08;
    const lg = ctx.createGain();
    lg.gain.value = 250;
    lfo.connect(lg).connect(wf.frequency);
    wind.connect(wf).connect(wg).connect(this.buses.ambient);
    wind.start();
    lfo.start();
    this.ambientNodes.push(wind, lfo);
    if (weather === 'rain') {
      const rain = ctx.createBufferSource();
      rain.buffer = this.noise;
      rain.loop = true;
      rain.playbackRate.value = 1.6;
      const rf = ctx.createBiquadFilter();
      rf.type = 'highpass';
      rf.frequency.value = 2500;
      const rg = ctx.createGain();
      rg.gain.value = 0.08;
      rain.connect(rf).connect(rg).connect(this.buses.ambient);
      rain.start();
      this.ambientNodes.push(rain);
    }
    const rumble = ctx.createBufferSource();
    rumble.buffer = this.noise;
    rumble.loop = true;
    rumble.playbackRate.value = 0.3;
    const rf2 = ctx.createBiquadFilter();
    rf2.type = 'lowpass';
    rf2.frequency.value = 90;
    const rg2 = ctx.createGain();
    rg2.gain.value = 0.25;
    rumble.connect(rf2).connect(rg2).connect(this.buses.ambient);
    rumble.start();
    this.ambientNodes.push(rumble);
    this.scheduleDistant();
  }

  setIntensity(k: number): void {
    this.intensity = Math.max(0, Math.min(1, k));
  }

  private scheduleDistant(): void {
    const delay = 1500 + Math.random() * (7000 - this.intensity * 5000);
    this.ambientTimer = window.setTimeout(() => {
      const ctx = this.ctx;
      if (!ctx || ctx.state !== 'running') return this.scheduleDistant();
      const t = ctx.currentTime;
      if (Math.random() < 0.55) {
        // distant artillery: muffled boom
        this.tone('ambient', t, { type: 'sine', f0: 55, f1: 28, dur: 1.2, peak: 0.2 * (0.4 + this.intensity) });
        this.noiseBurst('ambient', t, { dur: 1.6, peak: 0.14 * (0.4 + this.intensity), freq: 260, sweepTo: 60, rate: 0.4 });
      } else {
        // far small-arms crackle
        const n = 3 + Math.floor(Math.random() * 6);
        for (let i = 0; i < n; i++) this.noiseBurst('ambient', t + i * (0.08 + Math.random() * 0.1), { dur: 0.04, peak: 0.04, freq: 1500, type: 'bandpass', q: 2 });
      }
      this.scheduleDistant();
    }, delay);
  }

  stopAmbient(): void {
    if (this.ambientTimer !== null) clearTimeout(this.ambientTimer);
    this.ambientTimer = null;
    for (const n of this.ambientNodes) {
      try {
        (n as AudioScheduledSourceNode).stop();
      } catch {
        /* already stopped */
      }
      n.disconnect();
    }
    this.ambientNodes = [];
  }
}

export const audio = new AudioManager();
