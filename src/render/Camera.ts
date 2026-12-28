/** Smooth pan/zoom camera with trauma-based screen shake. */
import type { Container } from 'pixi.js';

export class Camera {
  x = 0;
  y = 0;
  zoom = 1;
  private tx = 0;
  private ty = 0;
  private tz = 1;
  private trauma = 0;
  private time = 0;
  minZoom = 0.45;
  maxZoom = 2.2;
  bounds = { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
  viewW = 800;
  viewH = 600;

  constructor(private world: Container) {}

  setView(w: number, h: number): void {
    this.viewW = w;
    this.viewH = h;
  }

  /** Center the view on a world point. */
  centerOn(wx: number, wy: number, instant = false): void {
    this.tx = wx;
    this.ty = wy;
    if (instant) {
      this.x = wx;
      this.y = wy;
    }
  }

  panBy(dxScreen: number, dyScreen: number): void {
    this.tx += dxScreen / this.zoom;
    this.ty += dyScreen / this.zoom;
    this.x = this.tx;
    this.y = this.ty;
  }

  panSmooth(dxScreen: number, dyScreen: number): void {
    this.tx += dxScreen / this.zoom;
    this.ty += dyScreen / this.zoom;
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    const before = this.screenToWorld(sx, sy, true);
    this.tz = Math.max(this.minZoom, Math.min(this.maxZoom, this.tz * factor));
    // keep the point under the cursor fixed (using target values)
    this.tx = before.x - (sx - this.viewW / 2) / this.tz;
    this.ty = before.y - (sy - this.viewH / 2) / this.tz;
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  screenToWorld(sx: number, sy: number, useTarget = false): { x: number; y: number } {
    const z = useTarget ? this.tz : this.zoom;
    const cx = useTarget ? this.tx : this.x;
    const cy = useTarget ? this.ty : this.y;
    return { x: (sx - this.viewW / 2) / z + cx, y: (sy - this.viewH / 2) / z + cy };
  }

  worldToScreen(wx: number, wy: number): { x: number; y: number } {
    return { x: (wx - this.x) * this.zoom + this.viewW / 2, y: (wy - this.y) * this.zoom + this.viewH / 2 };
  }

  private clamp(): void {
    const b = this.bounds;
    const hw = this.viewW / 2 / this.tz;
    const hh = this.viewH / 2 / this.tz;
    const cx = (b.minX + b.maxX) / 2;
    const cy = (b.minY + b.maxY) / 2;
    this.tx = b.maxX - b.minX < hw * 2 ? cx : Math.max(b.minX + hw, Math.min(b.maxX - hw, this.tx));
    this.ty = b.maxY - b.minY < hh * 2 ? cy : Math.max(b.minY + hh, Math.min(b.maxY - hh, this.ty));
  }

  update(dtMs: number): void {
    this.time += dtMs;
    this.clamp();
    const k = 1 - Math.pow(0.0001, dtMs / 1000); // frame-rate independent smoothing
    this.x += (this.tx - this.x) * k;
    this.y += (this.ty - this.y) * k;
    this.zoom += (this.tz - this.zoom) * k;
    let sx = 0;
    let sy = 0;
    if (this.trauma > 0) {
      const s = this.trauma * this.trauma * 14;
      const t = this.time / 1000;
      sx = (Math.sin(t * 71.3) + Math.sin(t * 37.7)) * 0.5 * s;
      sy = (Math.sin(t * 53.1 + 1.3) + Math.sin(t * 29.3)) * 0.5 * s;
      this.trauma = Math.max(0, this.trauma - dtMs / 600);
    }
    this.world.scale.set(this.zoom);
    this.world.position.set(this.viewW / 2 - this.x * this.zoom + sx, this.viewH / 2 - this.y * this.zoom + sy);
  }
}
