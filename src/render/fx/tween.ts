/** Minimal promise-based tween engine driven by the Pixi ticker. */
export type Ease = (t: number) => number;

export const Ease = {
  linear: (t: number) => t,
  outQuad: (t: number) => 1 - (1 - t) * (1 - t),
  inQuad: (t: number) => t * t,
  inOutQuad: (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  outBack: (t: number) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  },
  outElastic: (t: number) =>
    t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1,
};

interface Job {
  t: number;
  dur: number;
  step: (k: number) => void;
  done: () => void;
}

export class Tweener {
  private jobs: Job[] = [];
  /** Global speed multiplier (settings: animation speed). */
  speed = 1;

  update(dtMs: number): void {
    const dt = dtMs * this.speed;
    for (let i = this.jobs.length - 1; i >= 0; i--) {
      const j = this.jobs[i];
      j.t += dt;
      const k = Math.min(1, j.t / j.dur);
      j.step(k);
      if (k >= 1) {
        this.jobs.splice(i, 1);
        j.done();
      }
    }
  }

  run(dur: number, step: (k: number) => void, ease: Ease = Ease.linear): Promise<void> {
    return new Promise((resolve) => {
      if (dur <= 0) {
        step(1);
        resolve();
        return;
      }
      this.jobs.push({ t: 0, dur, step: (k) => step(ease(k)), done: resolve });
    });
  }

  to<T extends object>(obj: T, props: Partial<Record<keyof T, number>>, dur: number, ease: Ease = Ease.outQuad): Promise<void> {
    const from: Record<string, number> = {};
    for (const k of Object.keys(props)) from[k] = (obj as Record<string, number>)[k];
    return this.run(
      dur,
      (k) => {
        for (const [key, target] of Object.entries(props)) {
          (obj as Record<string, number>)[key] = from[key] + ((target as number) - from[key]) * k;
        }
      },
      ease,
    );
  }

  wait(ms: number): Promise<void> {
    return this.run(ms, () => {});
  }

  clear(): void {
    for (const j of this.jobs) j.done();
    this.jobs = [];
  }
}
