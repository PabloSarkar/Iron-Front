/**
 * Combat juice: shell trajectories, tracers, floating numbers, planes, radar
 * sweeps. Works with ParticleSystem for flashes, explosions and smoke.
 */
import { Container, Graphics, Text } from 'pixi.js';
import { ParticleSystem } from '../fx/particles';
import { Ease, type Tweener } from '../fx/tween';

export class FxLayer {
  readonly container = new Container();
  readonly particles = new ParticleSystem();
  private top = new Container();

  constructor(private tw: Tweener) {
    this.container.addChild(this.particles.container, this.top);
  }

  /** Parabolic artillery shell; resolves on impact. */
  async shell(x0: number, y0: number, x1: number, y1: number, opts: { arc?: number; rocket?: boolean } = {}): Promise<void> {
    const shell = new Graphics();
    if (opts.rocket) shell.roundRect(-4, -1, 8, 2, 1).fill(0x3a3a34);
    else shell.ellipse(0, 0, 3, 1.6).fill(0x2a2826);
    this.top.addChild(shell);
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const arc = opts.arc ?? Math.min(140, 40 + dist * 0.35);
    const dur = 380 + dist * 0.9;
    let px = x0;
    let py = y0;
    await this.tw.run(dur, (k) => {
      const x = x0 + (x1 - x0) * k;
      const y = y0 + (y1 - y0) * k - Math.sin(k * Math.PI) * arc;
      shell.rotation = Math.atan2(y - py, x - px);
      shell.position.set(x, y);
      if (opts.rocket) this.particles.emit({ tex: 'glow', x, y, count: 1, speed: [0, 5], life: [120, 200], scale: [0.12, 0.2], tint: 0xffa040, additive: true });
      this.particles.emit({ tex: 'smoke', x, y, count: 1, speed: [0, 6], life: [300, 600], scale: [0.05, 0.1], scaleEnd: 2, alpha: opts.rocket ? 0.5 : 0.25, tint: 0xd8d0c4 });
      px = x;
      py = y;
    });
    shell.destroy();
  }

  /** Fast straight tracer burst for direct fire. */
  async tracer(x0: number, y0: number, x1: number, y1: number, rounds = 1, color = 0xffd27a): Promise<void> {
    const shots: Promise<void>[] = [];
    for (let i = 0; i < rounds; i++) {
      shots.push(
        (async () => {
          await this.tw.wait(i * 70);
          const g = new Graphics().rect(-7, -0.8, 14, 1.6).fill({ color, alpha: 0.95 });
          g.blendMode = 'add';
          g.rotation = Math.atan2(y1 - y0, x1 - x0);
          this.top.addChild(g);
          const jx = (Math.random() - 0.5) * 10;
          const jy = (Math.random() - 0.5) * 6;
          await this.tw.run(140, (k) => g.position.set(x0 + (x1 + jx - x0) * k, y0 + (y1 + jy - y0) * k));
          g.destroy();
        })(),
      );
    }
    await Promise.all(shots);
  }

  floatText(x: number, y: number, text: string, color: number, size = 18): void {
    const t = new Text({
      text,
      style: { fontFamily: 'Bahnschrift, "Arial Narrow", Arial, sans-serif', fontSize: size, fontWeight: '900', fill: color, stroke: { color: 0x120f0a, width: 4 } },
    });
    t.anchor.set(0.5);
    t.resolution = 2;
    t.position.set(x, y);
    t.scale.set(0.4);
    this.top.addChild(t);
    void (async () => {
      await this.tw.run(220, (k) => t.scale.set(0.4 + 0.6 * k), Ease.outBack);
      await this.tw.run(
        900,
        (k) => {
          t.y = y - 34 * k;
          t.alpha = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
        },
        Ease.outQuad,
      );
      t.destroy();
    })();
  }

  /** Fighter-bombers sweep across the target and release bombs. */
  async airRaid(tx: number, ty: number, viewLeft: number, viewRight: number, onBomb: (i: number) => void, intercepted: boolean): Promise<void> {
    const planes: Container[] = [];
    for (let i = 0; i < 3; i++) {
      const p = new Container();
      const sh = new Graphics().ellipse(0, 0, 16, 5).fill({ color: 0x000000, alpha: 0.25 });
      sh.position.set(0, 70);
      // fuselage, wings, tail (top-down-ish silhouette)
      const body = new Graphics();
      body.ellipse(0, 0, 16, 3).fill(0x3d4247);
      body.poly([-3, 0, 4, -15, 8, -15, 4, 0, 8, 15, 4, 15]).fill(0x4a5056);
      body.poly([-14, 0, -18, -6, -15, -6, -11, 0, -15, 6, -18, 6]).fill(0x4a5056);
      body.circle(15, 0, 2).fill(0x9aa3aa);
      p.addChild(sh, body);
      this.top.addChild(p);
      planes.push(p);
    }
    const x0 = viewLeft - 120;
    const x1 = viewRight + 120;
    const dur = 1500;
    const dropK = (tx - x0) / (x1 - x0);
    const dropped = new Set<number>();
    await this.tw.run(dur, (k) => {
      planes.forEach((p, i) => {
        const kk = k - i * 0.05;
        p.position.set(x0 + (x1 - x0) * kk, ty - 90 + i * 16 - (i === 1 ? 14 : 0));
        if (kk >= dropK && !dropped.has(i)) {
          dropped.add(i);
          onBomb(i);
        }
        if (intercepted && Math.random() < 0.08) this.particles.flak(p.x + (Math.random() - 0.5) * 80, p.y + (Math.random() - 0.5) * 40);
      });
    });
    planes.forEach((p) => p.destroy({ children: true }));
  }

  async radarSweep(x: number, y: number, radius: number): Promise<void> {
    const g = new Graphics();
    this.top.addChild(g);
    await this.tw.run(
      900,
      (k) => {
        g.clear();
        g.ellipse(x, y, radius * k, radius * k * 0.72).stroke({ width: 3, color: 0x9fe8ff, alpha: 1 - k });
        g.ellipse(x, y, radius * k * 0.7, radius * k * 0.7 * 0.72).stroke({ width: 1.5, color: 0x9fe8ff, alpha: (1 - k) * 0.6 });
      },
      Ease.outQuad,
    );
    g.destroy();
  }

  update(dtMs: number): void {
    this.particles.update(dtMs);
  }
}
