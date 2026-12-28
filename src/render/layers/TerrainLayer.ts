/**
 * Terrain: the pre-rendered battlefield (see art/mapPainter.ts) split into GPU
 * texture tiles, the animated water underneath it, settlement labels and
 * ownership/objective markers.
 */
import { Container, Graphics, Sprite, Text, Texture, type Filter } from 'pixi.js';
import { offsetToAxial } from '../../core/hex/hex';
import { tileAt } from '../../core/map/map';
import { TERRAIN } from '../../core/rules';
import type { FactionId, GameMap, NationId } from '../../core/types';
import { paintMap, type PaintOptions } from '../art/mapPainter';
import { flatPoly, hexToWorld, hexTopCorners } from '../layout';
import { createWaterFilter, setWaterTime } from '../fx/waterFilter';

const FACTION_COLOR: Record<FactionId, number> = { axis: 0x9aa6b4, allies: 0xc8402f };
const TILE = 2048;

/** Split a large canvas into ≤TILE textures so every GPU can hold them. */
function canvasToSprites(canvas: HTMLCanvasElement, ox: number, oy: number, ppw: number, into: Container): void {
  for (let y = 0; y < canvas.height; y += TILE)
    for (let x = 0; x < canvas.width; x += TILE) {
      const w = Math.min(TILE, canvas.width - x);
      const h = Math.min(TILE, canvas.height - y);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')!.drawImage(canvas, x, y, w, h, 0, 0, w, h);
      const sp = new Sprite(Texture.from(c));
      sp.position.set(ox + x / ppw, oy + y / ppw);
      sp.scale.set(1 / ppw);
      into.addChild(sp);
    }
}

export class TerrainLayer {
  readonly container = new Container();
  readonly sea = new Container();
  readonly land = new Container();
  readonly markers = new Container();
  readonly labels = new Container();
  private waterFilter: Filter | null = null;
  private ownerG = new Graphics();
  private time = 0;
  private nations: Record<FactionId, NationId> = { axis: 'germany', allies: 'ussr' };
  /** World positions of factory chimneys (for smoke emitters). */
  chimneys: { x: number; y: number }[] = [];
  /** Burning ruins (fire + smoke emitters). */
  fires: { x: number; y: number }[] = [];

  constructor() {
    this.container.addChild(this.sea, this.land, this.ownerG, this.markers, this.labels);
  }

  build(map: GameMap, opts: PaintOptions, nations?: Record<FactionId, NationId>): void {
    for (const c of [this.sea, this.land, this.markers, this.labels])
      c.removeChildren().forEach((ch) => ch.destroy({ children: true, texture: true, textureSource: true }));
    if (nations) this.nations = nations;

    const painted = paintMap(map, opts);
    canvasToSprites(painted.water, painted.originX, painted.originY, painted.waterRes, this.sea);
    canvasToSprites(painted.land, painted.originX, painted.originY, painted.landRes, this.land);
    // Release the big intermediate canvases.
    painted.land.width = painted.land.height = 0;
    painted.water.width = painted.water.height = 0;
    this.chimneys = painted.chimneys;
    this.fires = painted.fires;

    for (let row = 0; row < map.height; row++)
      for (let col = 0; col < map.width; col++) {
        const h = offsetToAxial(col, row);
        const t = tileAt(map, h)!;
        const p = hexToWorld(h, t.elevation);
        if (t.name) {
          const label = new Text({
            text: t.name,
            style: {
              fontFamily: 'Georgia, "Times New Roman", serif',
              fontSize: t.objective ? 13 : 11,
              fontStyle: 'italic',
              fontWeight: t.objective ? '700' : '400',
              fill: 0x1b1a16,
              letterSpacing: 0.5,
              stroke: { color: 0xf1ead6, width: 3, join: 'round' },
            },
          });
          label.anchor.set(0.5, 0);
          label.position.set(p.x, p.y + 17);
          label.resolution = 2;
          this.labels.addChild(label);
        }
        if (t.objective) {
          const star = new Graphics();
          star.circle(0, 0, 9).fill({ color: 0x1a1712, alpha: 0.6 });
          star.star(0, 0, 5, 7.5, 3.2).fill(0xf2c14e).stroke({ width: 1.2, color: 0x3a2a10 });
          star.position.set(p.x - 24, p.y - 16);
          star.label = `obj:${h.q},${h.r}`;
          this.markers.addChild(star);
        }
      }

    if (!this.waterFilter) this.waterFilter = createWaterFilter();
    if (this.waterFilter) this.sea.filters = [this.waterFilter];
  }

  /** Redraw ownership outlines and flags of capturable tiles. */
  drawOwnership(map: GameMap): void {
    this.ownerG.clear();
    for (let row = 0; row < map.height; row++)
      for (let col = 0; col < map.width; col++) {
        const h = offsetToAxial(col, row);
        const t = tileAt(map, h)!;
        if (!TERRAIN[t.terrain].capturable || !t.owner) continue;
        const p = hexToWorld(h, t.elevation);
        const color = FACTION_COLOR[t.owner];
        this.ownerG.poly(flatPoly(hexTopCorners(0.94), p.x, p.y)).stroke({ width: 2, color, alpha: 0.7 });
        this.drawFlag(p.x + 24, p.y - 4, this.nations[t.owner]);
      }
  }

  private drawFlag(x: number, y: number, nation: NationId): void {
    const g = this.ownerG;
    g.moveTo(x, y).lineTo(x, y - 22).stroke({ width: 1.4, color: 0x2a2520 });
    const fx = x + 0.7;
    const fy = y - 22;
    const W = 13;
    const H = 8;
    switch (nation) {
      case 'germany': {
        // Wehrmacht national marking (Balkenkreuz) on field-grey.
        g.rect(fx, fy, W, H).fill(0x8d948e).stroke({ width: 0.8, color: 0x1a1712 });
        const cx = fx + W / 2;
        const cy = fy + H / 2;
        g.rect(cx - 1.6, fy + 1, 3.2, H - 2).fill(0xf2f2ee);
        g.rect(fx + 2.6, cy - 1.6, W - 5.2, 3.2).fill(0xf2f2ee);
        g.rect(cx - 0.8, fy + 1.6, 1.6, H - 3.2).fill(0x111111);
        g.rect(fx + 3.2, cy - 0.8, W - 6.4, 1.6).fill(0x111111);
        break;
      }
      case 'romania':
        g.rect(fx, fy, W / 3, H).fill(0x1d3f8f);
        g.rect(fx + W / 3, fy, W / 3, H).fill(0xf2cf2c);
        g.rect(fx + (2 * W) / 3, fy, W / 3, H).fill(0xc22a24);
        g.rect(fx, fy, W, H).stroke({ width: 0.8, color: 0x1a1712 });
        break;
      case 'ussr':
        g.rect(fx, fy, W, H).fill(0xc0281e).stroke({ width: 0.8, color: 0x1a1712 });
        g.star(fx + 3, fy + 2.6, 5, 1.7, 0.7).fill(0xf2c94c);
        break;
      case 'usa':
        g.rect(fx, fy, W, H).fill(0xf0efe8).stroke({ width: 0.8, color: 0x1a1712 });
        for (let i = 0; i < 4; i++) g.rect(fx, fy + i * 2, W, 1).fill(0xb22234);
        g.rect(fx, fy, 5.5, 4.4).fill(0x3c3b6e);
        break;
      case 'uk':
        g.rect(fx, fy, W, H).fill(0x1f3b7a).stroke({ width: 0.8, color: 0x1a1712 });
        g.rect(fx, fy + H / 2 - 1.2, W, 2.4).fill(0xf0f0f0);
        g.rect(fx + W / 2 - 1.2, fy, 2.4, H).fill(0xf0f0f0);
        g.rect(fx, fy + H / 2 - 0.6, W, 1.2).fill(0xc8102e);
        g.rect(fx + W / 2 - 0.6, fy, 1.2, H).fill(0xc8102e);
        break;
    }
  }

  update(dtMs: number): void {
    this.time += dtMs / 1000;
    if (this.waterFilter) setWaterTime(this.waterFilter, this.time);
  }
}
