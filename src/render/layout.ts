/**
 * 2.5D projection. The hex plane is squashed vertically by TILT and raised by
 * elevation, giving an angled "tabletop" look while keeping axial math intact.
 */
import { axialToPixel, pixelToAxial, type Hex } from '../core/hex/hex';
import { tileAt } from '../core/map/map';
import type { GameMap } from '../core/types';

export const HEX_SIZE = 44;
export const TILT = 0.72;
/** Elevation is shown by relief shading on the painted map, not by raising hexes. */
export const ELEV_H = 0;
export const HEX_W = Math.sqrt(3) * HEX_SIZE;
export const HEX_H = 2 * HEX_SIZE * TILT;

/** Screen-space (world container) center of a hex's top face. */
export function hexToWorld(h: Hex, elevation = 0): { x: number; y: number } {
  const p = axialToPixel(h, HEX_SIZE);
  return { x: p.x, y: p.y * TILT - elevation * ELEV_H };
}

export function hexToWorldOnMap(map: GameMap, h: Hex): { x: number; y: number } {
  return hexToWorld(h, tileAt(map, h)?.elevation ?? 0);
}

/** Corner points of the squashed hex top, relative to its center. */
export function hexTopCorners(scale = 1): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push({ x: HEX_SIZE * scale * Math.cos(a), y: HEX_SIZE * scale * Math.sin(a) * TILT });
  }
  return pts;
}

export const flatPoly = (pts: { x: number; y: number }[], ox = 0, oy = 0): number[] =>
  pts.flatMap((p) => [p.x + ox, p.y + oy]);

/** Elevation-aware picking: prefer the front-most raised tile under the cursor. */
export function worldToHex(map: GameMap, wx: number, wy: number): Hex | null {
  let best: Hex | null = null;
  for (let e = 3; e >= 0; e--) {
    const h = pixelToAxial(wx, (wy + e * ELEV_H) / TILT, HEX_SIZE);
    const t = tileAt(map, h);
    if (t && t.elevation === e) {
      if (!best || h.r > best.r) best = h;
    }
  }
  if (best) return best;
  const h = pixelToAxial(wx, wy / TILT, HEX_SIZE);
  return tileAt(map, h) ? h : null;
}

export function mapWorldBounds(map: GameMap): { minX: number; minY: number; maxX: number; maxY: number } {
  return {
    minX: -HEX_W,
    minY: -HEX_SIZE * 2,
    maxX: map.width * HEX_W + HEX_W,
    maxY: map.height * HEX_SIZE * 1.5 * TILT + HEX_SIZE * 2,
  };
}
