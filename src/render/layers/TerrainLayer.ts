/**
 * Terrain: painted tile sprites sorted back-to-front, elevation side walls,
 * animated sea (shader), settlement labels and ownership/objective markers.
 */
import { Container, Graphics, Sprite, Text, type Filter } from 'pixi.js';
import { HEX_DIRECTIONS, hexAdd, offsetToAxial, type Hex } from '../../core/hex/hex';
import { tileAt } from '../../core/map/map';
import { TERRAIN } from '../../core/rules';
import type { FactionId, GameMap, TerrainId } from '../../core/types';
import { ART_CX, ART_CY, tileTexture } from '../art/terrainArt';
import { ELEV_H, flatPoly, hexToWorld, hexTopCorners } from '../layout';
import { createWaterFilter, setWaterTime } from '../fx/waterFilter';

const WATERY: TerrainId[] = ['river', 'bridge'];
const ROADY: TerrainId[] = ['road', 'bridge', 'city', 'factory', 'fortification'];

const FACTION_COLOR: Record<FactionId, number> = { axis: 0x8aa0b8, allies: 0xd24a3c };

export class TerrainLayer {
  readonly container = new Container();
  readonly sea = new Container();
  readonly land = new Container();
  readonly markers = new Container();
  readonly labels = new Container();
  private waterFilter: Filter | null = null;
  private ownerG = new Graphics();
  private time = 0;
  /** World positions of factory chimneys (for smoke emitters). */
  chimneys: { x: number; y: number }[] = [];

  constructor() {
    this.container.addChild(this.sea, this.land, this.ownerG, this.markers, this.labels);
  }

  build(map: GameMap, winter: boolean): void {
    for (const c of [this.sea, this.land, this.markers, this.labels]) c.removeChildren().forEach((ch) => ch.destroy());
    this.chimneys = [];

    const order: { h: Hex; row: number; col: number }[] = [];
    for (let row = 0; row < map.height; row++) for (let col = 0; col < map.width; col++) order.push({ h: offsetToAxial(col, row), row, col });

    for (const { h, row, col } of order) {
      const t = tileAt(map, h)!;
      const mask = (pred: (id: TerrainId) => boolean) => {
        let m = 0;
        HEX_DIRECTIONS.forEach((d, i) => {
          const n = tileAt(map, hexAdd(h, d));
          if (n && pred(n.terrain)) m |= 1 << i;
        });
        return m;
      };
      const water = WATERY.includes(t.terrain) ? mask((id) => WATERY.includes(id) || id === 'sea' || id === 'coast') : 0;
      const road = mask((id) => ROADY.includes(id)) & (ROADY.includes(t.terrain) ? 0b111111 : 0);
      const sea = t.terrain === 'coast' ? mask((id) => id === 'sea') : 0;
      const tex = tileTexture({ terrain: t.terrain, variant: (col * 7 + row * 13) % 4, water, road, sea, winter });
      const p = hexToWorld(h, t.elevation);

      if (t.terrain === 'sea') {
        const sp = new Sprite(tex);
        sp.anchor.set(ART_CX / tex.width, ART_CY / tex.height);
        sp.position.set(p.x, p.y);
        this.sea.addChild(sp);
        continue;
      }

      // Elevation side walls (south-facing edges extruded down to ground level).
      if (t.elevation > 0) {
        const walls = new Graphics();
        const cs = hexTopCorners();
        const drop = t.elevation * ELEV_H;
        const edges: [number, number, number][] = [
          [0, 1, 0.78],
          [1, 2, 0.62],
          [2, 3, 0.5],
          [3, 4, 0.7],
        ];
        for (const [a, b, light] of edges) {
          const A = cs[a];
          const B = cs[b];
          const base = winter ? 0xb8b6ae : 0x6b5a3e;
          const col = shadeHex(base, light);
          walls
            .poly([p.x + A.x, p.y + A.y, p.x + B.x, p.y + B.y, p.x + B.x, p.y + B.y + drop, p.x + A.x, p.y + A.y + drop])
            .fill(col);
          // strata line
          walls
            .moveTo(p.x + A.x, p.y + A.y + drop * 0.5)
            .lineTo(p.x + B.x, p.y + B.y + drop * 0.5)
            .stroke({ width: 1, color: shadeHex(col, 0.8), alpha: 0.6 });
        }
        // Added in draw order so tiles in later rows cover them.
        this.land.addChild(walls);
      }

      const sp = new Sprite(tex);
      sp.anchor.set(ART_CX / tex.width, ART_CY / tex.height);
      sp.position.set(p.x, p.y);
      this.land.addChild(sp);

      if (t.terrain === 'factory') {
        this.chimneys.push({ x: p.x + 12, y: p.y - 30 }, { x: p.x + 20, y: p.y - 27 });
      }
      if (t.name) {
        const label = new Text({
          text: t.name.toUpperCase(),
          style: { fontFamily: 'Bahnschrift, "Arial Narrow", Arial, sans-serif', fontSize: 11, fill: 0xf4ecd8, fontWeight: '700', letterSpacing: 1, stroke: { color: 0x1a1712, width: 3 } },
        });
        label.anchor.set(0.5, 0);
        label.position.set(p.x, p.y + 15);
        label.resolution = 2;
        this.labels.addChild(label);
      }
      if (t.objective) {
        const star = new Graphics();
        star.star(0, 0, 5, 7, 3).fill(0xf2c14e).stroke({ width: 1.5, color: 0x3a2a10 });
        star.position.set(p.x - 24, p.y - 18);
        star.label = `obj:${h.q},${h.r}`;
        this.markers.addChild(star);
      }
    }

    if (!this.waterFilter) this.waterFilter = createWaterFilter();
    if (this.waterFilter) this.sea.filters = [this.waterFilter];
  }

  /** Redraw ownership borders/flags of capturable tiles. */
  drawOwnership(map: GameMap): void {
    this.ownerG.clear();
    for (let row = 0; row < map.height; row++)
      for (let col = 0; col < map.width; col++) {
        const h = offsetToAxial(col, row);
        const t = tileAt(map, h)!;
        if (!TERRAIN[t.terrain].capturable || !t.owner) continue;
        const p = hexToWorld(h, t.elevation);
        const color = FACTION_COLOR[t.owner];
        this.ownerG.poly(flatPoly(hexTopCorners(0.94), p.x, p.y)).stroke({ width: 2.5, color, alpha: 0.85 });
        // little flag
        this.ownerG.moveTo(p.x + 22, p.y - 6).lineTo(p.x + 22, p.y - 26).stroke({ width: 1.5, color: 0x2a2520 });
        this.ownerG.poly([p.x + 22, p.y - 26, p.x + 34, p.y - 22, p.x + 22, p.y - 18]).fill(color).stroke({ width: 1, color: 0x1a1712 });
      }
  }

  update(dtMs: number): void {
    this.time += dtMs / 1000;
    if (this.waterFilter) setWaterTime(this.waterFilter, this.time);
  }
}

function shadeHex(c: number, k: number): number {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((c >> 8) & 255) * k));
  const b = Math.min(255, Math.round((c & 255) * k));
  return (r << 16) | (g << 8) | b;
}
