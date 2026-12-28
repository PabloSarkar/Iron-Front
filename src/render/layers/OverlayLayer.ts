/** Selection, movement/attack highlights, path preview and fog of war. */
import { Container, Graphics } from 'pixi.js';
import { hexKey, offsetToAxial, type Hex } from '../../core/hex/hex';
import { tileAt } from '../../core/map/map';
import type { GameMap } from '../../core/types';
import { flatPoly, hexToWorldOnMap, hexTopCorners } from '../layout';

export interface Highlights {
  move?: Hex[];
  attack?: Hex[];
  deploy?: Hex[];
  target?: Hex[]; // area of effect (air strike / recon)
  path?: Hex[];
  selected?: Hex | null;
  hover?: Hex | null;
}

export class OverlayLayer {
  readonly under = new Container(); // drawn below units
  readonly over = new Container(); // drawn above units
  private fog = new Graphics();
  private fills = new Graphics();
  private lines = new Graphics();
  private time = 0;
  private hl: Highlights = {};
  private map: GameMap | null = null;
  showGrid = false;
  private grid = new Graphics();

  constructor() {
    this.under.addChild(this.grid, this.fog, this.fills);
    this.over.addChild(this.lines);
  }

  setMap(map: GameMap): void {
    this.map = map;
    this.drawGrid();
  }

  drawGrid(): void {
    this.grid.clear();
    if (!this.map || !this.showGrid) return;
    for (let row = 0; row < this.map.height; row++)
      for (let col = 0; col < this.map.width; col++) {
        const h = offsetToAxial(col, row);
        const p = hexToWorldOnMap(this.map, h);
        this.grid.poly(flatPoly(hexTopCorners(), p.x, p.y)).stroke({ width: 1, color: 0x000000, alpha: 0.18 });
      }
  }

  drawFog(visible: Set<string> | null): void {
    this.fog.clear();
    if (!this.map || !visible) return;
    for (let row = 0; row < this.map.height; row++)
      for (let col = 0; col < this.map.width; col++) {
        const h = offsetToAxial(col, row);
        if (visible.has(hexKey(h))) continue;
        const t = tileAt(this.map, h)!;
        const p = hexToWorldOnMap(this.map, h);
        this.fog.poly(flatPoly(hexTopCorners(1.01), p.x, p.y)).fill({ color: t.terrain === 'sea' ? 0x0a1418 : 0x15130e, alpha: 0.42 });
      }
  }

  set(hl: Highlights): void {
    this.hl = hl;
    this.redraw();
  }

  private redraw(): void {
    const map = this.map;
    this.fills.clear();
    this.lines.clear();
    if (!map) return;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
    const poly = (h: Hex, s = 0.96) => {
      const p = hexToWorldOnMap(map, h);
      return flatPoly(hexTopCorners(s), p.x, p.y);
    };
    for (const h of this.hl.move ?? []) this.fills.poly(poly(h, 0.92)).fill({ color: 0x5fb6ff, alpha: 0.22 }).stroke({ width: 1.5, color: 0xa9dcff, alpha: 0.55 });
    for (const h of this.hl.deploy ?? []) this.fills.poly(poly(h, 0.92)).fill({ color: 0x7cff8a, alpha: 0.25 }).stroke({ width: 2, color: 0xc4ffc8, alpha: 0.8 });
    for (const h of this.hl.attack ?? []) this.fills.poly(poly(h, 0.92)).fill({ color: 0xff4a3a, alpha: 0.18 + pulse * 0.14 }).stroke({ width: 2, color: 0xff8a7a, alpha: 0.9 });
    for (const h of this.hl.target ?? []) this.fills.poly(poly(h, 0.95)).fill({ color: 0xffb02e, alpha: 0.2 + pulse * 0.12 }).stroke({ width: 1.5, color: 0xffd27a, alpha: 0.8 });
    if (this.hl.selected) this.lines.poly(poly(this.hl.selected, 1)).stroke({ width: 3, color: 0xffe9a8, alpha: 0.95 });
    if (this.hl.hover) this.lines.poly(poly(this.hl.hover, 1)).stroke({ width: 2, color: 0xffffff, alpha: 0.6 + pulse * 0.3 });
    const path = this.hl.path ?? [];
    if (path.length > 1) {
      const pts = path.map((h) => hexToWorldOnMap(map, h));
      this.lines.moveTo(pts[0].x, pts[0].y);
      for (const p of pts.slice(1)) this.lines.lineTo(p.x, p.y);
      this.lines.stroke({ width: 5, color: 0x10202c, alpha: 0.5 });
      this.lines.moveTo(pts[0].x, pts[0].y);
      for (const p of pts.slice(1)) this.lines.lineTo(p.x, p.y);
      this.lines.stroke({ width: 2.5, color: 0xbfe6ff, alpha: 0.95 });
      const end = pts[pts.length - 1];
      this.lines.circle(end.x, end.y, 5).fill(0xbfe6ff).stroke({ width: 1.5, color: 0x10202c });
    }
  }

  update(dtMs: number): void {
    this.time += dtMs / 1000;
    if (this.hl.attack?.length || this.hl.hover || this.hl.target?.length) this.redraw();
  }
}
