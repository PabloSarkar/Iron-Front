/**
 * Pooled sprite particle system (smoke, fire, sparks, debris, dust, snow).
 * Textures are generated procedurally at startup so the game ships no
 * placeholder art; swap them for painted sprite sheets later.
 */
import { Container, Sprite, Texture } from 'pixi.js';

function radialTexture(size: number, stops: [number, string][]): Texture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return Texture.from(c);
}

function puffTexture(size: number): Texture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 7; i++) {
    const x = size / 2 + (Math.random() - 0.5) * size * 0.35;
    const y = size / 2 + (Math.random() - 0.5) * size * 0.35;
    const r = size * (0.18 + Math.random() * 0.14);
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  return Texture.from(c);
}

function shardTexture(): Texture {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 8;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(1, 2);
  g.lineTo(7, 0);
  g.lineTo(6, 7);
  g.lineTo(0, 6);
  g.fill();
  return Texture.from(c);
}

export interface FxTextures {
  glow: Texture;
  smoke: Texture;
  spark: Texture;
  shard: Texture;
  dot: Texture;
}

let TEX: FxTextures | null = null;
export function fxTextures(): FxTextures {
  if (!TEX) {
    TEX = {
      glow: radialTexture(64, [
        [0, 'rgba(255,255,255,1)'],
        [0.35, 'rgba(255,255,255,0.6)'],
        [1, 'rgba(255,255,255,0)'],
      ]),
      smoke: puffTexture(64),
      spark: radialTexture(16, [
        [0, 'rgba(255,255,255,1)'],
        [1, 'rgba(255,255,255,0)'],
      ]),
      shard: shardTexture(),
      dot: radialTexture(8, [
        [0, 'rgba(255,255,255,1)'],
        [0.7, 'rgba(255,255,255,0.9)'],
        [1, 'rgba(255,255,255,0)'],
      ]),
    };
  }
  return TEX;
}

export interface EmitOpts {
  tex: keyof FxTextures;
  x: number;
  y: number;
  count?: number;
  speed?: [number, number];
  angle?: [number, number]; // radians
  life?: [number, number]; // ms
  scale?: [number, number];
  scaleEnd?: number; // multiplier at end of life
  alpha?: number;
  tint?: number | number[];
  gravity?: number;
  drag?: number;
  spin?: number;
  additive?: boolean;
  spread?: number; // spawn radius
}

interface P {
  s: Sprite;
  vx: number;
  vy: number;
  life: number;
  max: number;
  s0: number;
  s1: number;
  a0: number;
  g: number;
  drag: number;
  spin: number;
}

export class ParticleSystem {
  readonly container = new Container();
  private live: P[] = [];
  private pool: Sprite[] = [];
  /** Lower on low-end machines via settings. */
  density = 1;

  emit(o: EmitOpts): void {
    const n = Math.max(1, Math.round((o.count ?? 10) * this.density));
    const tex = fxTextures()[o.tex];
    for (let i = 0; i < n; i++) {
      const s = this.pool.pop() ?? new Sprite();
      s.texture = tex;
      s.anchor.set(0.5);
      const sp = o.spread ?? 0;
      s.position.set(o.x + (Math.random() - 0.5) * sp * 2, o.y + (Math.random() - 0.5) * sp);
      s.blendMode = o.additive ? 'add' : 'normal';
      const tint = Array.isArray(o.tint) ? o.tint[Math.floor(Math.random() * o.tint.length)] : (o.tint ?? 0xffffff);
      s.tint = tint;
      const [smin, smax] = o.scale ?? [0.3, 0.6];
      const s0 = smin + Math.random() * (smax - smin);
      s.scale.set(s0);
      s.alpha = o.alpha ?? 1;
      s.rotation = Math.random() * Math.PI * 2;
      s.visible = true;
      const [amin, amax] = o.angle ?? [0, Math.PI * 2];
      const ang = amin + Math.random() * (amax - amin);
      const [vmin, vmax] = o.speed ?? [20, 60];
      const v = vmin + Math.random() * (vmax - vmin);
      const [lmin, lmax] = o.life ?? [400, 900];
      const life = lmin + Math.random() * (lmax - lmin);
      this.container.addChild(s);
      this.live.push({
        s,
        vx: Math.cos(ang) * v,
        vy: Math.sin(ang) * v,
        life,
        max: life,
        s0,
        s1: s0 * (o.scaleEnd ?? 1),
        a0: o.alpha ?? 1,
        g: o.gravity ?? 0,
        drag: o.drag ?? 0,
        spin: (Math.random() - 0.5) * (o.spin ?? 0),
      });
    }
  }

  update(dtMs: number): void {
    const dt = dtMs / 1000;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.life -= dtMs;
      if (p.life <= 0) {
        p.s.visible = false;
        this.container.removeChild(p.s);
        this.pool.push(p.s);
        this.live.splice(i, 1);
        continue;
      }
      const k = 1 - p.life / p.max;
      p.vy += p.g * dt;
      const damp = Math.max(0, 1 - p.drag * dt);
      p.vx *= damp;
      p.vy *= damp;
      p.s.x += p.vx * dt;
      p.s.y += p.vy * dt;
      p.s.rotation += p.spin * dt;
      p.s.scale.set(p.s0 + (p.s1 - p.s0) * k);
      p.s.alpha = p.a0 * (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85);
    }
  }

  get count(): number {
    return this.live.length;
  }

  // ---------------------------------------------------------------- presets

  explosion(x: number, y: number, power = 1): void {
    this.emit({ tex: 'glow', x, y, count: 3, speed: [0, 10], life: [180, 260], scale: [0.9 * power, 1.4 * power], scaleEnd: 1.6, tint: [0xfff1c0, 0xffb347], additive: true });
    this.emit({ tex: 'glow', x, y, count: 10 * power, speed: [30, 120 * power], angle: [Math.PI, Math.PI * 2], life: [250, 500], scale: [0.25, 0.5], scaleEnd: 0.2, tint: [0xff8a2a, 0xffc24d, 0xff5a1f], additive: true, spread: 6 });
    this.emit({ tex: 'smoke', x, y: y - 6, count: 9 * power, speed: [10, 45], angle: [Math.PI * 1.1, Math.PI * 1.9], life: [900, 1800], scale: [0.4, 0.8 * power], scaleEnd: 2.2, alpha: 0.75, tint: [0x3a3530, 0x55504a, 0x2a2724], drag: 1.2, gravity: -18, spread: 10 });
    this.emit({ tex: 'shard', x, y, count: 8 * power, speed: [80, 200], angle: [Math.PI * 1.05, Math.PI * 1.95], life: [400, 800], scale: [0.6, 1.1], gravity: 420, spin: 14, tint: [0x2d2a26, 0x4a4036, 0x6b5a45] });
    this.emit({ tex: 'spark', x, y, count: 12 * power, speed: [120, 260], angle: [Math.PI, Math.PI * 2], life: [200, 450], scale: [0.3, 0.6], gravity: 300, tint: 0xffe08a, additive: true });
  }

  muzzleFlash(x: number, y: number, dir: number, big = false): void {
    const a = dir;
    this.emit({ tex: 'glow', x, y, count: big ? 3 : 2, speed: [0, 20], life: [70, 120], scale: big ? [0.6, 0.9] : [0.3, 0.5], scaleEnd: 0.4, tint: [0xfff4c4, 0xffc04a], additive: true });
    this.emit({ tex: 'spark', x, y, count: big ? 8 : 4, speed: [140, 320], angle: [a - 0.35, a + 0.35], life: [80, 170], scale: [0.25, 0.45], tint: 0xffd27a, additive: true });
    this.emit({ tex: 'smoke', x, y, count: big ? 5 : 2, speed: [10, 40], angle: [a - 0.6, a + 0.6], life: [500, 1100], scale: [0.2, 0.4], scaleEnd: 2, alpha: 0.5, tint: 0xbfb6a8, drag: 2, gravity: -12 });
  }

  dust(x: number, y: number, n = 3): void {
    this.emit({ tex: 'smoke', x, y, count: n, speed: [5, 25], angle: [Math.PI, Math.PI * 2], life: [500, 900], scale: [0.15, 0.3], scaleEnd: 1.8, alpha: 0.45, tint: [0xa8977a, 0x8f7f63], drag: 2 });
  }

  /** Persistent damage smoke from a crippled unit (call each frame with probability). */
  damageSmoke(x: number, y: number, heavy: boolean): void {
    this.emit({ tex: 'smoke', x, y, count: 1, speed: [6, 18], angle: [Math.PI * 1.35, Math.PI * 1.65], life: [1200, 2200], scale: [0.12, 0.22], scaleEnd: 2.6, alpha: heavy ? 0.7 : 0.45, tint: heavy ? [0x1f1d1b, 0x2f2b28] : [0x5a554e, 0x6e675e], gravity: -22, drag: 0.6 });
    if (heavy && Math.random() < 0.3) this.emit({ tex: 'glow', x, y: y + 2, count: 1, speed: [2, 8], angle: [Math.PI * 1.3, Math.PI * 1.7], life: [200, 380], scale: [0.12, 0.2], tint: 0xff7a2a, additive: true });
  }

  chimneySmoke(x: number, y: number): void {
    this.emit({ tex: 'smoke', x, y, count: 1, speed: [6, 14], angle: [Math.PI * 1.4, Math.PI * 1.6], life: [1800, 2800], scale: [0.1, 0.18], scaleEnd: 3, alpha: 0.35, tint: [0x77706a, 0x8a847c], gravity: -10 });
  }

  flak(x: number, y: number): void {
    this.emit({ tex: 'smoke', x, y, count: 2, speed: [2, 10], life: [700, 1100], scale: [0.25, 0.4], scaleEnd: 1.6, alpha: 0.8, tint: 0x232120 });
    this.emit({ tex: 'glow', x, y, count: 1, speed: [0, 0], life: [90, 140], scale: [0.35, 0.5], tint: 0xffd070, additive: true });
  }

  heal(x: number, y: number): void {
    this.emit({ tex: 'spark', x, y, count: 18, speed: [20, 60], angle: [Math.PI * 1.2, Math.PI * 1.8], life: [600, 1100], scale: [0.3, 0.6], gravity: -40, tint: [0x9cff8a, 0xd7ffb0], additive: true, spread: 18 });
  }
}
