/**
 * Weather: world-space drifting cloud shadows + screen-space precipitation,
 * fog banks and a global grade (tint) per weather type.
 */
import { Container, Graphics, Sprite } from 'pixi.js';
import type { WeatherId } from '../../core/types';
import { fxTextures } from '../fx/particles';

interface Drop {
  s: Sprite;
  vx: number;
  vy: number;
  z: number;
}

export class WeatherLayer {
  /** Sits inside the world (moves with camera). */
  readonly world = new Container();
  /** Sits above the world in screen space. */
  readonly screen = new Container();
  private grade = new Graphics();
  private clouds: { s: Sprite; vx: number }[] = [];
  private drops: Drop[] = [];
  private fogs: { s: Sprite; vx: number; base: number }[] = [];
  private weather: WeatherId = 'clear';
  private w = 800;
  private h = 600;
  private worldW = 2000;
  private worldH = 1200;
  private t = 0;
  density = 1;

  constructor() {
    this.screen.addChild(this.grade);
  }

  resize(w: number, h: number): void {
    this.w = w;
    this.h = h;
    this.drawGrade();
  }

  setWorldSize(w: number, h: number): void {
    this.worldW = w;
    this.worldH = h;
    this.rebuildClouds();
  }

  set(weather: WeatherId): void {
    if (weather === this.weather && this.drops.length) return;
    this.weather = weather;
    this.rebuildClouds();
    this.rebuildPrecip();
    this.drawGrade();
  }

  private rebuildClouds(): void {
    for (const c of this.clouds) c.s.destroy();
    this.clouds = [];
    const tex = fxTextures().smoke;
    const n = { clear: 5, overcast: 14, rain: 16, snow: 12, fog: 8 }[this.weather];
    const alpha = { clear: 0.12, overcast: 0.22, rain: 0.28, snow: 0.18, fog: 0.15 }[this.weather];
    for (let i = 0; i < n; i++) {
      const s = new Sprite(tex);
      s.anchor.set(0.5);
      s.tint = 0x0a0c10;
      s.alpha = alpha * (0.6 + Math.random() * 0.6);
      s.scale.set(5 + Math.random() * 6, 3 + Math.random() * 3);
      s.position.set(Math.random() * this.worldW, Math.random() * this.worldH);
      this.world.addChild(s);
      this.clouds.push({ s, vx: 6 + Math.random() * 8 });
    }
  }

  private rebuildPrecip(): void {
    for (const d of this.drops) d.s.destroy();
    for (const f of this.fogs) f.s.destroy();
    this.drops = [];
    this.fogs = [];
    const tex = fxTextures();
    if (this.weather === 'rain' || this.weather === 'snow') {
      const n = Math.round((this.weather === 'rain' ? 420 : 300) * this.density);
      for (let i = 0; i < n; i++) {
        const s = new Sprite(this.weather === 'rain' ? tex.dot : tex.spark);
        s.anchor.set(0.5);
        const z = 0.4 + Math.random() * 0.6;
        if (this.weather === 'rain') {
          s.scale.set(0.12 * z, 1.6 * z);
          s.rotation = 0.22;
          s.alpha = 0.35 * z;
          s.tint = 0xcfe3f0;
        } else {
          s.scale.set(0.35 * z);
          s.alpha = 0.85 * z;
        }
        s.position.set(Math.random() * this.w, Math.random() * this.h);
        this.screen.addChild(s);
        this.drops.push({
          s,
          z,
          vx: this.weather === 'rain' ? -160 * z : -20 + Math.random() * 40,
          vy: this.weather === 'rain' ? 900 * z : 50 + 60 * z,
        });
      }
    }
    if (this.weather === 'fog' || this.weather === 'snow') {
      const n = this.weather === 'fog' ? 10 : 4;
      for (let i = 0; i < n; i++) {
        const s = new Sprite(tex.smoke);
        s.anchor.set(0.5);
        s.tint = 0xdfe3e6;
        const base = this.weather === 'fog' ? 0.32 : 0.12;
        s.alpha = base;
        s.scale.set(10 + Math.random() * 8, 4 + Math.random() * 3);
        s.position.set(Math.random() * this.w, Math.random() * this.h);
        this.screen.addChildAt(s, 1);
        this.fogs.push({ s, vx: 8 + Math.random() * 10, base });
      }
    }
  }

  private drawGrade(): void {
    this.grade.clear();
    const g = {
      clear: { c: 0xffe6b0, a: 0.04 },
      overcast: { c: 0x4a5560, a: 0.14 },
      rain: { c: 0x1e2c38, a: 0.26 },
      snow: { c: 0xdfe8f0, a: 0.1 },
      fog: { c: 0xb9c0c4, a: 0.16 },
    }[this.weather];
    this.grade.rect(0, 0, this.w, this.h).fill({ color: g.c, alpha: g.a });
  }

  update(dtMs: number): void {
    const dt = dtMs / 1000;
    this.t += dt;
    for (const c of this.clouds) {
      c.s.x += c.vx * dt;
      if (c.s.x > this.worldW + 300) c.s.x = -300;
    }
    for (const d of this.drops) {
      d.s.x += d.vx * dt + (this.weather === 'snow' ? Math.sin(this.t * 2 + d.z * 10) * 12 * dt : 0);
      d.s.y += d.vy * dt;
      if (d.s.y > this.h + 10) {
        d.s.y = -10;
        d.s.x = Math.random() * (this.w + 200);
      }
      if (d.s.x < -20) d.s.x = this.w + 10;
    }
    for (const f of this.fogs) {
      f.s.x += f.vx * dt;
      f.s.alpha = f.base * (0.8 + 0.2 * Math.sin(this.t * 0.3 + f.vx));
      if (f.s.x > this.w + 400) f.s.x = -400;
    }
  }
}
