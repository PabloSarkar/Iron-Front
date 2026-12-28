/**
 * Pre-rendered battlefield map. Instead of stamping one tile sprite per hex,
 * the whole map is painted once into two large canvases, the way a matte painter
 * would build a campaign map:
 *
 *   water  – sea, lakes and rivers (rendered under the land with an animated shader)
 *   land   – continuous ground with organic, noise-warped terrain borders,
 *            relief hillshading from the elevation field, farm parcels, marsh,
 *            roads, bridges, trenches, craters, forests and settlements.
 *            Water areas are cut out of this layer so the shader shows through.
 *
 * Hexes stay the rules grid; the grid itself is drawn by the overlay layer.
 * Everything is deterministic for a given map + seed.
 */
import { HEX_DIRECTIONS, axialToOffset, hexAdd, hexKey, offsetToAxial, pixelToAxial, type Hex } from '../../core/hex/hex';
import type { GameMap, TerrainId, Tile } from '../../core/types';
import { HEX_SIZE, TILT, hexToWorld, mapWorldBounds } from '../layout';
import { boxBlur, fbm, hash2, hexRgb, mixRgb, prng, rgbStr, shade, valueNoise, type RGB } from './noise';

export type Season = 'summer' | 'autumn' | 'winter';

export interface PaintOptions {
  season: Season;
  seed: number;
  /** Settlement names drawn as ruins (e.g. Stalingrad in 1942). */
  ruins?: string[];
  /** Pixels per world unit for the land layer (auto when omitted). */
  resolution?: number;
}

export interface PaintedMap {
  land: HTMLCanvasElement;
  water: HTMLCanvasElement;
  /** World-space position of the canvases' top-left corner. */
  originX: number;
  originY: number;
  /** Pixels per world unit of each canvas. */
  landRes: number;
  waterRes: number;
  /** World positions of factory chimney tops (smoke emitters). */
  chimneys: { x: number; y: number }[];
  /** World positions of burning ruins (fire/smoke emitters). */
  fires: { x: number; y: number }[];
}

// ------------------------------------------------------------------ classes

const enum C {
  Plains,
  Grass,
  Forest,
  Hills,
  Mountains,
  Marsh,
  River,
  Road,
  City,
  Factory,
  Fort,
  Coast,
  Water,
}

const CLASS_OF: Record<TerrainId, C> = {
  plains: C.Plains,
  grassland: C.Grass,
  forest: C.Forest,
  hills: C.Hills,
  mountains: C.Mountains,
  marsh: C.Marsh,
  river: C.River,
  bridge: C.River,
  road: C.Road,
  city: C.City,
  factory: C.Factory,
  fortification: C.Fort,
  coast: C.Coast,
  sea: C.Water,
};

const ROADY = new Set<TerrainId>(['road', 'bridge', 'city', 'factory', 'fortification']);
const RIVERY = new Set<TerrainId>(['river', 'bridge']);

// ------------------------------------------------------------------ palettes

interface Palette {
  plains: [string, string];
  grass: [string, string];
  forest: [string, string];
  hills: [string, string];
  mountains: [string, string];
  marsh: [string, string];
  pond: string;
  meadow: string;
  town: string;
  industry: string;
  fort: string;
  coast: string;
  mud: string;
  shallow: string;
  deep: string;
  road: string;
  roadEdge: string;
  rut: string;
  fields: string[];
  furrow: string;
  grade: string;
}

const PALETTES: Record<Season, Palette> = {
  summer: {
    plains: ['#a39c60', '#8f9853'],
    grass: ['#7b8f4d', '#93a05c'],
    forest: ['#3a4a2a', '#475834'],
    hills: ['#97955c', '#7f8a4f'],
    mountains: ['#8c877b', '#6c675d'],
    marsh: ['#5a6b47', '#6f7b50'],
    pond: '#3b5450',
    meadow: '#7a9350',
    town: '#858a5e',
    industry: '#77756b',
    fort: '#8d7f58',
    coast: '#c4b488',
    mud: '#6d6446',
    shallow: '#4f7a7c',
    deep: '#2b4f5c',
    road: '#ad9b76',
    roadEdge: 'rgba(78,70,48,0.5)',
    rut: 'rgba(96,80,55,0.55)',
    fields: ['#c9b56b', '#b9a85f', '#a7ad5e', '#8fa354', '#9c8656', '#c2ad74', '#84974f'],
    furrow: 'rgba(80,66,40,0.16)',
    grade: 'rgba(255,214,150,0.07)',
  },
  autumn: {
    plains: ['#9a8a58', '#857c4c'],
    grass: ['#857f4b', '#97905a'],
    forest: ['#4a4229', '#57502f'],
    hills: ['#93865a', '#7c754b'],
    mountains: ['#857f74', '#69645a'],
    marsh: ['#5d5e40', '#6e6a46'],
    pond: '#3c4e4a',
    meadow: '#857f4c',
    town: '#867e5c',
    industry: '#75726a',
    fort: '#8a7a56',
    coast: '#bfae85',
    mud: '#665a3e',
    shallow: '#4d6e70',
    deep: '#2a4652',
    road: '#9e8a66',
    roadEdge: 'rgba(60,48,30,0.6)',
    rut: 'rgba(70,56,36,0.6)',
    fields: ['#8a6f45', '#9a8452', '#7f6a44', '#a08a58', '#6f5c3c'],
    furrow: 'rgba(60,46,28,0.2)',
    grade: 'rgba(255,190,120,0.07)',
  },
  winter: {
    plains: ['#eceff1', '#dfe4e8'],
    grass: ['#e7eaec', '#d8dde1'],
    forest: ['#d3d9dd', '#c6cdd3'],
    hills: ['#e9ecee', '#d5dbe0'],
    mountains: ['#9b978f', '#c9ccce'],
    marsh: ['#d6dad8', '#c4c9c4'],
    pond: '#9aa8ae',
    meadow: '#e2e6e8',
    town: '#dadbd8',
    industry: '#b9b8b3',
    fort: '#cfc9bd',
    coast: '#d2d0c6',
    mud: '#8f8a7c',
    shallow: '#56707a',
    deep: '#34495a',
    road: '#bdb6a6',
    roadEdge: 'rgba(90,84,74,0.45)',
    rut: 'rgba(110,96,80,0.55)',
    fields: ['#e4e7ea', '#d9dee2', '#e9ebed'],
    furrow: 'rgba(120,124,124,0.16)',
    grade: 'rgba(150,180,220,0.06)',
  },
};

// ------------------------------------------------------------------ helpers

function tileClamped(map: GameMap, h: Hex): Tile {
  const o = axialToOffset(h);
  const col = Math.max(0, Math.min(map.width - 1, o.col));
  const row = Math.max(0, Math.min(map.height - 1, o.row));
  return map.tiles[row * map.width + col];
}

function hexAtWorld(x: number, y: number): Hex {
  return pixelToAxial(x, y / TILT, HEX_SIZE);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

interface Pt {
  x: number;
  y: number;
}

/** Catmull-Rom spline through points, emitted as bezier segments. */
function splinePath(ctx: CanvasRenderingContext2D, pts: Pt[]): void {
  if (pts.length < 2) return;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    ctx.bezierCurveTo(p1.x + (p2.x - p0.x) / 6, p1.y + (p2.y - p0.y) / 6, p2.x - (p3.x - p1.x) / 6, p2.y - (p3.y - p1.y) / 6, p2.x, p2.y);
  }
}

/** Split an undirected graph into maximal chains between junctions/endpoints. */
function graphChains(nodes: Map<string, Hex>, edges: Map<string, Set<string>>): string[][] {
  const used = new Set<string>();
  const ek = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const chains: string[][] = [];
  const deg = (k: string) => edges.get(k)?.size ?? 0;
  const walk = (start: string, next: string) => {
    const chain = [start, next];
    used.add(ek(start, next));
    let prev = start;
    let cur = next;
    while (deg(cur) === 2) {
      const n = [...edges.get(cur)!].find((x) => x !== prev)!;
      if (used.has(ek(cur, n))) break;
      used.add(ek(cur, n));
      chain.push(n);
      prev = cur;
      cur = n;
    }
    chains.push(chain);
  };
  for (const k of nodes.keys()) if (deg(k) !== 2) for (const n of edges.get(k) ?? []) if (!used.has(ek(k, n))) walk(k, n);
  // Remaining pure loops.
  for (const k of nodes.keys()) for (const n of edges.get(k) ?? []) if (!used.has(ek(k, n))) walk(k, n);
  return chains;
}

/** Remove one edge of every triangle so adjacent parallel hexes don't form webs. */
function pruneTriangles(edges: Map<string, Set<string>>): void {
  for (const [a, na] of edges)
    for (const b of [...na])
      for (const c of [...(edges.get(b) ?? [])]) {
        if (c === a || !na.has(c)) continue;
        // a-b-c triangle: drop the edge between the two best-connected nodes.
        const trio = [a, b, c].sort((x, y) => (edges.get(y)!.size - edges.get(x)!.size) || (x < y ? -1 : 1));
        edges.get(trio[0])!.delete(trio[1]);
        edges.get(trio[1])!.delete(trio[0]);
      }
}

// ------------------------------------------------------------------ main

export function paintMap(map: GameMap, opts: PaintOptions): PaintedMap {
  const P = PALETTES[opts.season];
  const winter = opts.season === 'winter';
  const seed = opts.seed;
  const ruins = new Set(opts.ruins ?? []);
  const b = mapWorldBounds(map);
  const worldW = b.maxX - b.minX;
  const worldH = b.maxY - b.minY;
  const res = opts.resolution ?? Math.max(0.9, Math.min(1.6, Math.sqrt(7.2e6 / (worldW * worldH))));
  const lrScale = res * 0.5;
  const LW = Math.ceil(worldW * lrScale);
  const LH = Math.ceil(worldH * lrScale);

  const warp = (x: number, y: number): Pt => ({
    x: x + (fbm(x / 46, y / 46, seed + 3, 3) - 0.5) * 30 + (valueNoise(x / 11, y / 11, seed + 4) - 0.5) * 6,
    y: y + (fbm(x / 46 + 9.1, y / 46, seed + 5, 3) - 0.5) * 30 * TILT + (valueNoise(x / 11, y / 11 + 3, seed + 6) - 0.5) * 5,
  });
  const classify = (x: number, y: number): { c: C; t: Tile } => {
    const w = warp(x, y);
    const t = tileClamped(map, hexAtWorld(w.x, w.y));
    return { c: CLASS_OF[t.terrain], t };
  };

  // ---- 1) Low-resolution fields: class, elevation, water, color.
  const N = LW * LH;
  const cls = new Uint8Array(N);
  const elev = new Float32Array(N);
  const wat = new Float32Array(N);
  const R = new Float32Array(N);
  const G = new Float32Array(N);
  const B = new Float32Array(N);
  const pal = (pair: [string, string], t: number): RGB => mixRgb(hexRgb(pair[0]), hexRgb(pair[1]), t);
  const col: Record<string, RGB> = {};
  const rgb = (s: string) => (col[s] ??= hexRgb(s));

  for (let j = 0; j < LH; j++)
    for (let i = 0; i < LW; i++) {
      const x = b.minX + i / lrScale;
      const y = b.minY + j / lrScale;
      const { c, t } = classify(x, y);
      const k = j * LW + i;
      cls[k] = c;
      elev[k] = c === C.Water ? -0.4 : c === C.River ? -0.15 : t.elevation;
      wat[k] = c === C.Water ? 1 : 0;
      const n1 = fbm(x / 120, y / 90, seed + 11, 3);
      const n2 = valueNoise(x / 18, y / 14, seed + 12);
      let cc: RGB;
      switch (c) {
        case C.Plains:
        case C.Road:
          cc = pal(P.plains, n1 * 0.8 + n2 * 0.2);
          break;
        case C.Grass:
          cc = pal(P.grass, n1 * 0.7 + n2 * 0.3);
          break;
        case C.Forest:
          cc = pal(P.forest, n2);
          break;
        case C.Hills:
          cc = pal(P.hills, n1 * 0.6 + n2 * 0.4);
          break;
        case C.Mountains:
          cc = pal(P.mountains, fbm(x / 22, y / 16, seed + 13));
          break;
        case C.Marsh: {
          cc = pal(P.marsh, n2);
          const pond = fbm(x / 16, y / 12, seed + 14, 3);
          if (pond > 0.6) cc = mixRgb(cc, rgb(P.pond), smoothstep(0.6, 0.68, pond));
          break;
        }
        case C.River:
          cc = mixRgb(rgb(P.meadow), pal(P.grass, n2), 0.4);
          break;
        case C.City:
          cc = mixRgb(rgb(P.town), pal(P.grass, n2), 0.35);
          break;
        case C.Factory:
          cc = rgb(P.industry);
          break;
        case C.Fort:
          cc = mixRgb(rgb(P.fort), pal(P.plains, n2), 0.4);
          break;
        case C.Coast:
          cc = rgb(P.coast);
          break;
        default:
          cc = rgb(P.deep);
      }
      if (winter && c !== C.Water) {
        // Wind-scoured patches where dry steppe grass and earth show through the snow.
        // Snow lay thin and patchy on the Don steppe in November 1942.
        const bare = fbm(x / 26, y / 20, seed + 15, 4);
        const fine = valueNoise(x / 5, y / 4, seed + 17);
        const thresh = c === C.Hills ? 0.52 : c === C.Forest ? 0.7 : 0.55;
        const v = bare + (fine - 0.5) * 0.12;
        if (v > thresh) cc = mixRgb(cc, rgb(fine > 0.5 ? '#a49c7e' : '#8f8a70'), smoothstep(thresh, thresh + 0.14, v) * 0.62);
        // Drifts: large, faint blue-grey undulation.
        const drift = fbm(x / 70, y / 50, seed + 18, 3);
        cc = shade(cc, 0.9 + drift * 0.12);
      } else if (c !== C.Water) {
        // Mottling: darker damp hollows, sun-bleached rises.
        const m = valueNoise(x / 7, y / 6, seed + 16);
        cc = shade(cc, 0.94 + m * 0.1);
      }
      R[k] = cc[0];
      G[k] = cc[1];
      B[k] = cc[2];
    }

  const blurR = Math.max(1, Math.round(2.2 * lrScale));
  boxBlur(R, LW, LH, blurR);
  boxBlur(G, LW, LH, blurR);
  boxBlur(B, LW, LH, blurR);
  const height = new Float32Array(elev);
  boxBlur(height, LW, LH, Math.max(2, Math.round(16 * lrScale)), 3);
  const waterSoft = new Float32Array(wat);
  boxBlur(waterSoft, LW, LH, Math.max(1, Math.round(2.5 * lrScale)));
  const waterDeep = new Float32Array(wat);
  boxBlur(waterDeep, LW, LH, Math.max(2, Math.round(14 * lrScale)), 2);

  // ---- 2) Compose low-res land (hillshade, shoreline, alpha) and water images.
  const lrLand = makeCanvas(LW, LH);
  const lrWater = makeCanvas(LW, LH);
  const lctx = lrLand.getContext('2d')!;
  const wctx = lrWater.getContext('2d')!;
  const limg = lctx.createImageData(LW, LH);
  const wimg = wctx.createImageData(LW, LH);
  const shallow = rgb(P.shallow);
  const deep = rgb(P.deep);
  const mud = rgb(P.mud);
  const hsK = 7.5 / lrScale;
  for (let j = 0; j < LH; j++)
    for (let i = 0; i < LW; i++) {
      const k = j * LW + i;
      const x = b.minX + i / lrScale;
      const y = b.minY + j / lrScale;
      const micro = (fbm(x / 30, y / 24, seed + 21, 3) - 0.5) * 0.35;
      const hx = (height[j * LW + Math.min(LW - 1, i + 1)] - height[j * LW + Math.max(0, i - 1)]) * 0.5;
      const hy = (height[Math.min(LH - 1, j + 1) * LW + i] - height[Math.max(0, j - 1) * LW + i]) * 0.5;
      const mx = (fbm((x + 3) / 30, y / 24, seed + 21, 3) - 0.5) * 0.35 - micro;
      const my = (fbm(x / 30, (y + 3) / 24, seed + 21, 3) - 0.5) * 0.35 - micro;
      // Light from the north-west.
      const slope = (hx + hy) * hsK + (mx + my) * 0.9;
      let sh = 1 - slope * 0.9;
      sh = Math.max(0.62, Math.min(1.3, sh));
      const lift = height[k] * (winter ? 0.0 : 0.025);
      let r = R[k] * (sh + lift);
      let g = G[k] * (sh + lift);
      let bb = B[k] * (sh + lift * 0.6);
      if (winter && sh < 1) {
        // Blue snow shadows.
        const t = (1 - sh) * 0.9;
        r -= 26 * t;
        g -= 12 * t;
        bb += 6 * t;
      }
      const ws = waterSoft[k];
      // Muddy / sandy shoreline band.
      const shore = smoothstep(0.05, 0.4, ws) * (1 - smoothstep(0.45, 0.7, ws));
      if (shore > 0 && cls[k] !== C.Coast) {
        r = r + (mud[0] - r) * shore * 0.6;
        g = g + (mud[1] - g) * shore * 0.6;
        bb = bb + (mud[2] - bb) * shore * 0.6;
      }
      const o = k * 4;
      limg.data[o] = Math.max(0, Math.min(255, r));
      limg.data[o + 1] = Math.max(0, Math.min(255, g));
      limg.data[o + 2] = Math.max(0, Math.min(255, bb));
      limg.data[o + 3] = Math.round(255 * (1 - smoothstep(0.42, 0.62, ws)));

      const d = waterDeep[k];
      let wc = mixRgb(shallow, deep, smoothstep(0.35, 0.95, d));
      const ripple = valueNoise(x / 9, y / 5, seed + 31);
      wc = shade(wc, 0.92 + ripple * 0.14);
      if (winter) {
        // Sludge ice and drifting floes on the Volga.
        const ice = fbm(x / 22, y / 15, seed + 32, 4) + (valueNoise(x / 4, y / 3, seed + 33) - 0.5) * 0.08;
        wc = mixRgb(wc, rgb('#8ea2ae'), smoothstep(0.4, 0.62, ice) * 0.35);
        if (ice > 0.6) wc = mixRgb(wc, rgb('#d3dde2'), smoothstep(0.6, 0.76, ice) * 0.7);
      }
      wimg.data[o] = wc[0];
      wimg.data[o + 1] = wc[1];
      wimg.data[o + 2] = wc[2];
      wimg.data[o + 3] = 255;
    }
  lctx.putImageData(limg, 0, 0);
  wctx.putImageData(wimg, 0, 0);

  // ---- 3) Full-resolution canvases.
  const land = makeCanvas(worldW * res, worldH * res);
  const g = land.getContext('2d')!;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(lrLand, 0, 0, land.width, land.height);

  const waterRes = lrScale;
  const water = lrWater; // already at waterRes
  const wg = wctx;

  // Fine film grain so the upscaled ground never looks smeared.
  const grain = makeCanvas(256, 256);
  {
    const gc = grain.getContext('2d')!;
    const im = gc.createImageData(256, 256);
    const rnd = prng(seed + 77);
    for (let i = 0; i < 256 * 256; i++) {
      const v = 110 + rnd() * 36;
      im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v;
      im.data[i * 4 + 3] = 255;
    }
    gc.putImageData(im, 0, 0);
  }
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.globalAlpha = winter ? 0.06 : 0.1;
  g.fillStyle = g.createPattern(grain, 'repeat')!;
  g.fillRect(0, 0, land.width, land.height);
  g.restore();

  // World transforms.
  const toLand = () => g.setTransform(res, 0, 0, res, -b.minX * res, -b.minY * res);
  const toWater = () => wg.setTransform(waterRes, 0, 0, waterRes, -b.minX * waterRes, -b.minY * waterRes);
  toLand();
  toWater();
  const rnd = prng(seed + 101);

  // ---- 4) Farm parcels (kolkhoz fields with furrows).
  {
    const step = 40;
    g.save();
    g.globalCompositeOperation = 'source-atop';
    for (let y = b.minY; y < b.maxY; y += step * TILT * 0.8)
      for (let x = b.minX; x < b.maxX; x += step) {
        const px = x + (hash2(x | 0, y | 0, seed + 41) - 0.5) * step * 0.6;
        const py = y + (hash2(y | 0, x | 0, seed + 42) - 0.5) * step * 0.4;
        const here = classify(px, py).c;
        if (here !== C.Plains && !(here === C.Grass && hash2(px | 0, py | 0, seed + 43) > 0.75)) continue;
        const ang = (fbm(px / 300, py / 300, seed + 44, 2) - 0.5) * 2.2 + (hash2(px | 0, 7, seed) - 0.5) * 0.4;
        const len = 34 + hash2(px | 0, py | 0, seed + 45) * 34;
        const wid = 14 + hash2(py | 0, px | 0, seed + 46) * 16;
        const color = P.fields[Math.floor(hash2(px | 0, py | 0, seed + 47) * P.fields.length)];
        g.save();
        g.translate(px, py);
        g.scale(1, TILT);
        g.rotate(ang);
        g.globalAlpha = winter ? 0.35 : 0.5;
        g.fillStyle = color;
        g.fillRect(-len / 2, -wid / 2, len, wid);
        // Furrows.
        g.globalAlpha = 1;
        g.strokeStyle = P.furrow;
        g.lineWidth = 0.7;
        g.beginPath();
        for (let f = -wid / 2 + 1.5; f < wid / 2; f += 2.2) {
          g.moveTo(-len / 2, f);
          g.lineTo(len / 2, f);
        }
        g.stroke();
        // Field boundary / track.
        g.strokeStyle = winter ? 'rgba(140,130,110,0.25)' : 'rgba(90,80,50,0.22)';
        g.lineWidth = 0.9;
        g.strokeRect(-len / 2, -wid / 2, len, wid);
        g.restore();
      }
    g.restore();
  }

  // ---- 5) Marsh reeds.
  {
    g.save();
    g.strokeStyle = winter ? 'rgba(120,112,86,0.55)' : 'rgba(58,70,40,0.6)';
    g.lineWidth = 0.6;
    g.beginPath();
    for (let y = b.minY; y < b.maxY; y += 3)
      for (let x = b.minX; x < b.maxX; x += 4) {
        const jx = x + hash2(x, y, seed + 51) * 4;
        const jy = y + hash2(y, x, seed + 52) * 3;
        if (hash2(jx | 0, jy | 0, seed + 53) > 0.45) continue;
        if (classify(jx, jy).c !== C.Marsh) continue;
        g.moveTo(jx, jy);
        g.lineTo(jx + (hash2(jx | 0, 1, seed) - 0.5) * 1.6, jy - 2.4);
      }
    g.stroke();
    g.restore();
  }

  // ---- 6) Rivers: banks on land, channel cut out, water drawn below.
  const hexCenter = (h: Hex) => hexToWorld(h, 0);
  const riverLines: Pt[][] = [];
  {
    const nodes = new Map<string, Hex>();
    const edges = new Map<string, Set<string>>();
    const mouths: [Hex, Hex][] = [];
    for (let row = 0; row < map.height; row++)
      for (let c = 0; c < map.width; c++) {
        const h = offsetToAxial(c, row);
        const t = map.tiles[row * map.width + c];
        if (!RIVERY.has(t.terrain)) continue;
        const k = hexKey(h);
        nodes.set(k, h);
        edges.set(k, edges.get(k) ?? new Set());
        for (const d of HEX_DIRECTIONS) {
          const n = hexAdd(h, d);
          const o = axialToOffset(n);
          if (o.col < 0 || o.row < 0 || o.col >= map.width || o.row >= map.height) {
            mouths.push([h, n]); // flows off the map edge
            continue;
          }
          const nt = map.tiles[o.row * map.width + o.col];
          if (RIVERY.has(nt.terrain)) edges.get(k)!.add(hexKey(n));
          else if (nt.terrain === 'sea') mouths.push([h, n]);
        }
      }
    // Only keep off-map mouths for river ends (degree <= 1).
    pruneTriangles(edges);
    const chains = graphChains(nodes, edges).map((ch) => ch.map((k) => nodes.get(k)!));
    for (const [h, n] of mouths) {
      const deg = edges.get(hexKey(h))?.size ?? 0;
      const o = axialToOffset(n);
      const offMap = o.col < 0 || o.row < 0 || o.col >= map.width || o.row >= map.height;
      if (offMap && deg >= 2) continue;
      chains.push([h, n]);
    }
    for (const k of nodes.keys()) if ((edges.get(k)?.size ?? 0) === 0 && !mouths.some(([h]) => hexKey(h) === k)) chains.push([nodes.get(k)!]);

    const riverPts = (chain: Hex[]): Pt[] => {
      const pts: Pt[] = [];
      chain.forEach((h, i) => {
        const p = hexCenter(h);
        const jx = (hash2(h.q, h.r, seed + 61) - 0.5) * 10;
        const jy = (hash2(h.r, h.q, seed + 62) - 0.5) * 8;
        pts.push({ x: p.x + jx, y: p.y + jy });
        if (i < chain.length - 1) {
          const q = hexCenter(chain[i + 1]);
          const mx = (p.x + q.x) / 2;
          const my = (p.y + q.y) / 2;
          const dx = q.x - p.x;
          const dy = q.y - p.y;
          const len = Math.hypot(dx, dy) || 1;
          const off = (hash2(h.q * 7 + chain[i + 1].q, h.r * 7 + chain[i + 1].r, seed + 63) - 0.5) * 22;
          pts.push({ x: mx + (-dy / len) * off, y: my + (dx / len) * off * TILT });
        }
      });
      if (pts.length === 1) pts.push({ x: pts[0].x + 6, y: pts[0].y + 2 });
      return pts;
    };
    const paths = chains.map(riverPts);
    riverLines.push(...paths);
    const stroke = (ctx: CanvasRenderingContext2D, width: number, style: string) => {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const pts of paths) {
        ctx.beginPath();
        splinePath(ctx, pts);
        ctx.stroke();
      }
    };
    // Banks: damp darker ground and reeds, then the channel.
    g.save();
    stroke(g, 22, winter ? 'rgba(150,150,140,0.35)' : 'rgba(70,90,50,0.35)');
    stroke(g, 15, winter ? 'rgba(120,116,104,0.7)' : rgbStr(mud, 0.85));
    g.globalCompositeOperation = 'destination-out';
    stroke(g, 10.5, 'rgba(0,0,0,1)');
    g.restore();
    // Water channel (under the land layer).
    wg.save();
    stroke(wg, 14, rgbStr(shallow));
    stroke(wg, 6, rgbStr(mixRgb(shallow, deep, 0.6)));
    if (winter) {
      // Early-winter river: shore ice along the banks and drifting floes (the Don had not yet frozen over).
      stroke(wg, 10.5, 'rgba(214,224,230,0.42)');
      stroke(wg, 6.5, rgbStr(mixRgb(shallow, deep, 0.55)));
      const dashes: [number[], number, number, string][] = [
        [[1.6, 6.5, 3.2, 9, 0.8, 5], 3.2, 0, 'rgba(226,234,238,0.7)'],
        [[0.9, 11, 2.2, 7.5], 2.2, 4, 'rgba(238,242,244,0.6)'],
      ];
      for (const [d, w, off, col] of dashes) {
        wg.setLineDash(d);
        wg.lineDashOffset = off;
        stroke(wg, w, col);
      }
      wg.setLineDash([]);
    }
    wg.restore();
  }

  // ---- 7) Roads.
  const roadEdges = new Map<string, Set<string>>();
  const roadNodes = new Map<string, Hex>();
  {
    for (let row = 0; row < map.height; row++)
      for (let c = 0; c < map.width; c++) {
        const t = map.tiles[row * map.width + c];
        if (!ROADY.has(t.terrain)) continue;
        const h = offsetToAxial(c, row);
        const k = hexKey(h);
        roadNodes.set(k, h);
        roadEdges.set(k, roadEdges.get(k) ?? new Set());
        for (const d of HEX_DIRECTIONS) {
          const n = hexAdd(h, d);
          const o = axialToOffset(n);
          if (o.col < 0 || o.row < 0 || o.col >= map.width || o.row >= map.height) continue;
          const nt = map.tiles[o.row * map.width + o.col];
          if (!ROADY.has(nt.terrain)) continue;
          const linky = t.terrain === 'road' || t.terrain === 'bridge' || nt.terrain === 'road' || nt.terrain === 'bridge';
          if (linky) roadEdges.get(k)!.add(hexKey(n));
        }
      }
    pruneTriangles(roadEdges);
    const chains = graphChains(roadNodes, roadEdges).map((ch) => ch.map((k) => roadNodes.get(k)!));
    const roadPts = (chain: Hex[]): Pt[] => {
      const pts: Pt[] = [];
      chain.forEach((h, i) => {
        const p = hexCenter(h);
        pts.push(p);
        if (i < chain.length - 1) {
          const q = hexCenter(chain[i + 1]);
          const dx = q.x - p.x;
          const dy = q.y - p.y;
          const len = Math.hypot(dx, dy) || 1;
          const off = (hash2(h.q * 5 + chain[i + 1].q, h.r * 5 + chain[i + 1].r, seed + 71) - 0.5) * 9;
          pts.push({ x: (p.x + q.x) / 2 + (-dy / len) * off, y: (p.y + q.y) / 2 + (dx / len) * off * TILT });
        }
      });
      return pts;
    };
    const paths = chains.map(roadPts);
    const stroke = (width: number, style: string, dash?: number[]) => {
      g.strokeStyle = style;
      g.lineWidth = width;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.setLineDash(dash ?? []);
      for (const pts of paths) {
        g.beginPath();
        splinePath(g, pts);
        g.stroke();
      }
      g.setLineDash([]);
    };
    g.save();
    stroke(7.5, P.roadEdge);
    stroke(5.2, P.road);
    g.translate(0, -1);
    stroke(0.8, P.rut, [5, 2, 9, 3]);
    g.translate(0, 2);
    stroke(0.8, P.rut, [7, 3, 4, 2]);
    g.restore();
  }

  // Road direction(s) at a hex, used to orient bridges and village streets.
  const roadDirs = (h: Hex): number[] => {
    const out: number[] = [];
    const p = hexCenter(h);
    for (const k of roadEdges.get(hexKey(h)) ?? []) {
      const q = hexCenter(roadNodes.get(k)!);
      out.push(Math.atan2((q.y - p.y) / TILT, q.x - p.x));
    }
    return out;
  };

  // ---- 8) Drawables sorted by depth (trees, buildings, works).
  type Drawable = { y: number; draw: () => void };
  const items: Drawable[] = [];
  const shadows: Pt[][] = [];
  const chimneys: Pt[] = [];
  const fires: Pt[] = [];

  // Tree sprites (pre-rendered variants).
  const treeSprites = buildTreeSprites(opts.season, res, seed);
  {
    const sx = 6.2;
    const sy = 4.6;
    for (let y = b.minY; y < b.maxY + 6; y += sy)
      for (let x = b.minX; x < b.maxX; x += sx) {
        const jx = x + (hash2(x | 0, y | 0, seed + 81) - 0.5) * sx * 1.3;
        const jy = y + (hash2(y | 0, x | 0, seed + 82) - 0.5) * sy * 1.3;
        const { c } = classify(jx, jy);
        const r = hash2(jx | 0, jy | 0, seed + 83);
        let p = 0;
        if (c === C.Forest) p = 0.93;
        else if (c === C.Grass || c === C.Hills) p = winter ? 0.006 : 0.02;
        else if (c === C.Marsh) p = 0.06;
        else if (c === C.City) p = winter ? 0.05 : 0.12;
        if (r > p) continue;
        // Thin trees towards forest edges for a natural fringe.
        const conifer = hash2(jx | 0, jy | 0, seed + 84) < (c === C.Forest ? 0.55 : 0.2);
        const list = conifer ? treeSprites.conifer : treeSprites.broadleaf;
        const spr = list[Math.floor(hash2(jy | 0, jx | 0, seed + 85) * list.length)];
        const s = 0.8 + hash2(jx | 0, 3, seed + 86) * 0.45;
        shadows.push(ellipsePts(jx + 2.4 * s, jy + 0.6, 3.4 * s, 1.5 * s));
        items.push({
          y: jy,
          draw: () => g.drawImage(spr.canvas, jx - (spr.ax * s) / spr.ppw, jy - (spr.ay * s) / spr.ppw, (spr.canvas.width * s) / spr.ppw, (spr.canvas.height * s) / spr.ppw),
        });
      }
  }

  /** Is (x, y) within `m` world units of a river channel? */
  const nearRiver = (x: number, y: number, m: number): boolean => {
    for (const line of riverLines)
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i];
        const c = line[i + 1];
        const dx = c.x - a.x;
        const dy = c.y - a.y;
        const L = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L));
        if (Math.hypot(a.x + dx * t - x, a.y + dy * t - y) < m) return true;
      }
    return false;
  };
  const buildable = (x: number, y: number): boolean => {
    const k = classify(x, y).c;
    if (k === C.Water) return false;
    return !nearRiver(x, y, 11);
  };

  // Settlements.
  for (let row = 0; row < map.height; row++)
    for (let c = 0; c < map.width; c++) {
      const t = map.tiles[row * map.width + c];
      const h = offsetToAxial(c, row);
      const ctr = hexCenter(h);
      const ruined = !!t.name && ruins.has(t.name);
      const hr = prng((seed ^ (c * 7919 + row * 104729)) >>> 0);
      if (t.terrain === 'city') paintTown(items, shadows, fires, ctr, roadDirs(h), t, opts.season, ruined, hr, buildable);
      else if (t.terrain === 'factory') paintFactory(items, shadows, chimneys, fires, ctr, roadDirs(h), opts.season, ruined, hr, buildable);
      else if (t.terrain === 'fortification') paintFortification(g, items, ctr, opts.season, hr);
      else if (t.terrain === 'bridge') paintBridge(items, ctr, roadDirs(h), opts.season);
    }

  // Shell craters around fought-over ground.
  {
    g.save();
    for (let row = 0; row < map.height; row++)
      for (let c = 0; c < map.width; c++) {
        const t = map.tiles[row * map.width + c];
        const ctr = hexCenter(offsetToAxial(c, row));
        const ruined = !!t.name && ruins.has(t.name);
        let n = t.terrain === 'fortification' ? 9 : ruined ? 14 : t.objective ? 4 : rnd() < 0.08 ? 2 : 0;
        if (t.terrain === 'sea' || t.terrain === 'river') n = 0;
        for (let i = 0; i < n; i++) {
          const a = rnd() * Math.PI * 2;
          const d = Math.sqrt(rnd()) * HEX_SIZE * 0.95;
          const x = ctr.x + Math.cos(a) * d;
          const y = ctr.y + Math.sin(a) * d * TILT;
          const r = 1.6 + rnd() * 2.6;
          if (winter) {
            const gr = g.createRadialGradient(x, y, 0, x, y, r * 3);
            gr.addColorStop(0, 'rgba(50,44,38,0.55)');
            gr.addColorStop(1, 'rgba(50,44,38,0)');
            g.fillStyle = gr;
            g.beginPath();
            g.ellipse(x, y, r * 3, r * 3 * TILT, 0, 0, Math.PI * 2);
            g.fill();
          }
          g.fillStyle = 'rgba(40,34,26,0.55)';
          g.beginPath();
          g.ellipse(x, y, r, r * TILT, 0, 0, Math.PI * 2);
          g.fill();
          g.strokeStyle = winter ? 'rgba(120,110,96,0.6)' : 'rgba(150,130,96,0.55)';
          g.lineWidth = 0.7;
          g.beginPath();
          g.ellipse(x, y + 0.3, r + 0.6, (r + 0.6) * TILT, 0, Math.PI * 1.05, Math.PI * 1.95);
          g.stroke();
        }
      }
    g.restore();
  }

  // Shadows first (one pass), then depth-sorted objects.
  g.save();
  g.fillStyle = winter ? 'rgba(40,60,90,0.26)' : 'rgba(10,16,6,0.32)';
  g.beginPath();
  for (const poly of shadows) {
    g.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) g.lineTo(poly[i].x, poly[i].y);
    g.closePath();
  }
  g.fill();
  g.restore();
  items.sort((a, c) => a.y - c.y);
  // Bind drawing context for the painters.
  CTX = g;
  for (const it of items) it.draw();
  CTX = null;

  // ---- 9) Color grade and edge-of-map fade.
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = P.grade;
  g.fillRect(0, 0, land.width, land.height);
  g.restore();
  fadeOutsideMap(g, map, b, res);
  fadeOutsideMapWater(wg, map, b, waterRes);

  return { land, water, originX: b.minX, originY: b.minY, landRes: res, waterRes, chimneys, fires };
}

// ------------------------------------------------------------------ edges

function fadeOutsideMap(g: CanvasRenderingContext2D, map: GameMap, b: ReturnType<typeof mapWorldBounds>, res: number): void {
  const x0 = (-b.minX - HEX_SIZE * 0.87) * res;
  const y0 = (-b.minY - HEX_SIZE * TILT) * res;
  const x1 = (map.width * HEX_SIZE * Math.sqrt(3) - b.minX) * res;
  const y1 = ((map.height - 0.5) * HEX_SIZE * 1.5 * TILT - b.minY + HEX_SIZE * TILT * 0.4) * res;
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = 'rgba(14,16,14,0.5)';
  g.beginPath();
  g.rect(0, 0, g.canvas.width, g.canvas.height);
  g.rect(x0, y0, x1 - x0, y1 - y0);
  g.fill('evenodd');
  g.restore();
}

function fadeOutsideMapWater(g: CanvasRenderingContext2D, map: GameMap, b: ReturnType<typeof mapWorldBounds>, res: number): void {
  g.setTransform(1, 0, 0, 1, 0, 0);
  fadeOutsideMap(g, map, b, res);
}

// ------------------------------------------------------------------ painters

/** Painters draw into the land context while the depth-sorted list is flushed. */
let CTX: CanvasRenderingContext2D | null = null;
const ctx = () => CTX!;

/** Andrew's monotone chain (same winding as ellipsePts). */
function convexHull(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function ellipsePts(cx: number, cy: number, rx: number, ry: number): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }
  return pts;
}

interface BoxStyle {
  wall: string;
  wallDark: string;
  roofA: string;
  roofB: string;
  /** Flat roof (blocks, sheds) instead of a gable. */
  flat?: boolean;
  ruined?: boolean;
  sawtooth?: boolean;
}

/**
 * A building in the map's 3/4 projection: plan footprint (len × dep, rotated)
 * squashed by TILT, walls extruded up by wallH, gable roof of height roofH.
 */
function boxBuilding(items: { y: number; draw: () => void }[], shadows: Pt[][], cx: number, cy: number, len: number, dep: number, ang: number, wallH: number, roofH: number, st: BoxStyle): void {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const P = (lx: number, ly: number, lift = 0): Pt => ({ x: cx + lx * ca - ly * sa, y: cy + (lx * sa + ly * ca) * TILT - lift });
  const base = [P(-len / 2, -dep / 2), P(len / 2, -dep / 2), P(len / 2, dep / 2), P(-len / 2, dep / 2)];
  const sh = wallH + roofH * 0.6;
  shadows.push(convexHull([...base, ...base.map((p) => ({ x: p.x + sh * 0.75, y: p.y + sh * 0.25 }))]));
  items.push({
    y: cy + dep * 0.3,
    draw: () => {
      const g = ctx();
      const poly = (pts: Pt[], fill: string, stroke?: string) => {
        g.beginPath();
        g.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
        g.closePath();
        g.fillStyle = fill;
        g.fill();
        if (stroke) {
          g.strokeStyle = stroke;
          g.lineWidth = 0.35;
          g.stroke();
        }
      };
      // Walls whose outward normal faces the viewer (screen-down).
      const top = base.map((p) => ({ x: p.x, y: p.y - wallH }));
      for (let i = 0; i < 4; i++) {
        const a = base[i];
        const c = base[(i + 1) % 4];
        const ex = c.x - a.x;
        const ey = c.y - a.y;
        // Outward normal (polygon is clockwise on screen): (ey, -ex).
        const ny = -ex;
        if (ny <= 0) continue;
        const nx = ey;
        const lit = nx < 0;
        poly([a, c, top[(i + 1) % 4], top[i]], lit ? st.wall : st.wallDark, 'rgba(20,16,10,0.35)');
        if (!st.ruined && wallH > 2.2) {
          // windows
          g.fillStyle = 'rgba(24,22,20,0.55)';
          const n = Math.max(1, Math.floor(Math.hypot(ex, ey) / 3.2));
          for (let k = 0; k < n; k++) {
            const t = (k + 0.5) / n;
            const wx = a.x + ex * t;
            const wy = a.y + ey * t - wallH * 0.62;
            g.fillRect(wx - 0.45, wy - 0.5, 0.9, 1.0);
          }
        }
      }
      if (st.ruined) {
        // Roofless shell: dark interior, broken wall tops, rubble.
        poly(top, 'rgba(40,36,32,0.9)', 'rgba(15,12,10,0.6)');
        g.strokeStyle = st.wall;
        g.lineWidth = 0.8;
        g.beginPath();
        for (let i = 0; i < 4; i++) {
          const a = top[i];
          const c = top[(i + 1) % 4];
          g.moveTo(a.x, a.y);
          const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 + 1.2 };
          g.lineTo(mid.x, mid.y);
          g.lineTo(c.x, c.y + 0.8);
        }
        g.stroke();
        return;
      }
      if (st.flat || roofH <= 0) {
        poly(top, st.roofA, 'rgba(20,16,10,0.4)');
        if (st.sawtooth) {
          g.strokeStyle = st.roofB;
          g.lineWidth = 0.9;
          g.beginPath();
          const n = Math.floor(len / 3);
          for (let k = 1; k < n; k++) {
            const lx = -len / 2 + (k * len) / n;
            const p0 = P(lx, -dep / 2, wallH);
            const p1 = P(lx, dep / 2, wallH);
            g.moveTo(p0.x, p0.y);
            g.lineTo(p1.x, p1.y);
          }
          g.stroke();
        }
        return;
      }
      // Gable roof along the long axis.
      const r0 = P(-len / 2, 0, wallH + roofH);
      const r1 = P(len / 2, 0, wallH + roofH);
      const north = [top[0], top[1], r1, r0];
      const south = [top[3], top[2], r1, r0];
      // Draw the plane further from the viewer first.
      const northFirst = (top[0].y + top[1].y) < (top[2].y + top[3].y);
      const planes: [Pt[], string][] = northFirst ? [[north, st.roofA], [south, st.roofB]] : [[south, st.roofB], [north, st.roofA]];
      for (const [pts, fill] of planes) poly(pts, fill, 'rgba(20,16,10,0.45)');
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.lineWidth = 0.4;
      g.beginPath();
      g.moveTo(r0.x, r0.y);
      g.lineTo(r1.x, r1.y);
      g.stroke();
    },
  });
}

const ROOFS_SUMMER: [string, string][] = [
  ['#7d7a72', '#5e5b55'], // corrugated iron
  ['#8f5a3c', '#6b412b'], // rusted iron
  ['#a48f5e', '#7e6c45'], // thatch
  ['#61705c', '#4a5646'], // green-painted tin
  ['#6f6a62', '#55514a'], // shingles
];
const WALLS: [string, string][] = [
  ['#8a6e4c', '#634e35'], // log izba
  ['#d6cfbc', '#a9a291'], // whitewash
  ['#9b8a6c', '#76684f'], // weathered planks
  ['#c9b28a', '#9c8968'], // ochre plaster
];

type Buildable = (x: number, y: number) => boolean;

function paintTown(items: { y: number; draw: () => void }[], shadows: Pt[][], fires: Pt[], ctr: Pt, dirs: number[], t: Tile, season: Season, ruined: boolean, rnd: () => number, buildable: Buildable): void {
  const winter = season === 'winter';
  const big = t.objective;
  const streets = dirs.length ? dirs : [rnd() * Math.PI];
  const gardens: { x: number; y: number; a: number }[] = [];
  const roof = (): [string, string] => {
    if (winter) return ['#eef1f3', '#c9d0d6'];
    return ROOFS_SUMMER[Math.floor(rnd() * ROOFS_SUMMER.length)];
  };
  const place = (x: number, y: number, len: number, dep: number, ang: number, wallH: number, roofH: number, flat = false) => {
    if (!buildable(x, y)) return;
    const w = WALLS[Math.floor(rnd() * WALLS.length)];
    const r = flat ? (winter ? ['#e6e9eb', '#cfd5da'] : ['#8a867c', '#6e6a62']) : roof();
    boxBuilding(items, shadows, x, y, len, dep, ang, wallH, roofH, { wall: w[0], wallDark: w[1], roofA: r[0], roofB: r[1], flat, ruined: ruined && rnd() < 0.85 });
    if (ruined && rnd() < 0.08) fires.push({ x, y: y - wallH });
  };
  // Houses lining each street out of the center.
  // Village houses (izbas) lining each street out of the center, with garden plots behind.
  const reach = big ? 62 : 40;
  for (const a of streets) {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let d = 8; d < reach; d += 6.5 + rnd() * 2.5) {
      for (const side of [-1, 1]) {
        if (rnd() < 0.15) continue;
        const off = side * (6.5 + rnd() * 1.5);
        const x = ctr.x + ca * d - sa * off;
        const y = ctr.y + (sa * d + ca * off) * TILT;
        place(x, y, 5.6 + rnd() * 2, 4.2 + rnd() * 1.2, a + (rnd() - 0.5) * 0.12, 2.6 + rnd() * 0.6, 2.2, false);
        if (!winter && rnd() < 0.6 && buildable(x - sa * side * 9, y + ca * side * 9 * TILT)) gardens.push({ x: x - sa * side * 9, y: y + ca * side * 9 * TILT, a });
      }
    }
  }
  // Town center: stone blocks around the square, then a ring of houses.
  const n = big ? 30 : 10;
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 7 + Math.sqrt(rnd()) * (big ? 34 : 20);
    const x = ctr.x + Math.cos(a) * d;
    const y = ctr.y + Math.sin(a) * d * TILT;
    const blocky = big && d < 24 && rnd() < 0.65;
    if (blocky) place(x, y, 10 + rnd() * 6, 6 + rnd() * 2.5, streets[0] + (rnd() < 0.5 ? 0 : Math.PI / 2), 5 + rnd() * 3, 0, true);
    else place(x, y, 5.6 + rnd() * 2, 4.2 + rnd(), streets[0] + (rnd() - 0.5) * 0.4, 2.6, 2.2);
  }
  for (const gd of gardens)
    items.push({
      y: gd.y - 6,
      draw: () => {
        const g = ctx();
        g.save();
        g.translate(gd.x, gd.y);
        g.scale(1, TILT);
        g.rotate(gd.a);
        g.fillStyle = rnd() < 0.5 ? 'rgba(92,120,58,0.55)' : 'rgba(120,104,62,0.5)';
        g.fillRect(-4, -3, 8, 6);
        g.strokeStyle = 'rgba(70,56,36,0.6)';
        g.lineWidth = 0.4;
        g.strokeRect(-4, -3, 8, 6);
        g.restore();
      },
    });
  // Orthodox church with an onion dome.
  const cx = ctr.x + (rnd() - 0.5) * 10;
  const cy = ctr.y - 6 - rnd() * 4;
  boxBuilding(items, shadows, cx, cy, 7, 4.5, streets[0], 4.5, 0, {
    wall: ruined ? '#8f8a80' : '#e4dfd2',
    wallDark: ruined ? '#6c6760' : '#b8b2a4',
    roofA: winter ? '#e9ecee' : '#5f7a62',
    roofB: '#3f5242',
    flat: true,
    ruined,
  });
  if (!ruined)
    items.push({
      y: cy + 1,
      draw: () => {
        const g = ctx();
        const tx = cx + 1;
        const ty = cy - 4.5;
        g.fillStyle = '#ddd8cb';
        g.fillRect(tx - 1.4, ty - 5, 2.8, 5);
        g.fillStyle = '#b5ae9f';
        g.fillRect(tx + 0.2, ty - 5, 1.2, 5);
        const dome = g.createRadialGradient(tx - 0.8, ty - 7.2, 0.2, tx, ty - 6.5, 2.6);
        dome.addColorStop(0, winter ? '#ffffff' : '#d8c26a');
        dome.addColorStop(1, winter ? '#9fb0bc' : '#7d6a2a');
        g.fillStyle = dome;
        g.beginPath();
        g.moveTo(tx - 2, ty - 5.2);
        g.bezierCurveTo(tx - 2.6, ty - 7.2, tx - 0.6, ty - 8, tx, ty - 9.6);
        g.bezierCurveTo(tx + 0.6, ty - 8, tx + 2.6, ty - 7.2, tx + 2, ty - 5.2);
        g.closePath();
        g.fill();
        g.strokeStyle = '#3a3020';
        g.lineWidth = 0.35;
        g.beginPath();
        g.moveTo(tx, ty - 9.6);
        g.lineTo(tx, ty - 11.2);
        g.moveTo(tx - 0.7, ty - 10.6);
        g.lineTo(tx + 0.7, ty - 10.6);
        g.stroke();
      },
    });
  if (ruined) {
    // Rubble fields.
    items.push({
      y: ctr.y - 30,
      draw: () => {
        const g = ctx();
        for (let i = 0; i < 70; i++) {
          const a = rnd() * Math.PI * 2;
          const d = Math.sqrt(rnd()) * 36;
          g.fillStyle = rnd() < 0.5 ? 'rgba(90,84,76,0.7)' : 'rgba(60,54,48,0.7)';
          g.fillRect(ctr.x + Math.cos(a) * d, ctr.y + Math.sin(a) * d * TILT, 0.8 + rnd() * 1.4, 0.6 + rnd());
        }
      },
    });
  }
}

function paintFactory(items: { y: number; draw: () => void }[], shadows: Pt[][], chimneys: Pt[], fires: Pt[], ctr: Pt, dirs: number[], season: Season, ruined: boolean, rnd: () => number, buildable: Buildable): void {
  const winter = season === 'winter';
  const ang = (dirs[0] ?? 0) + (rnd() - 0.5) * 0.2;
  // Yard.
  items.push({
    y: ctr.y - 40,
    draw: () => {
      const g = ctx();
      g.save();
      g.translate(ctr.x, ctr.y);
      g.scale(1, TILT);
      g.rotate(ang);
      g.fillStyle = winter ? 'rgba(150,148,140,0.55)' : 'rgba(96,94,86,0.6)';
      g.fillRect(-30, -20, 60, 40);
      // Rail sidings.
      g.strokeStyle = 'rgba(40,36,32,0.8)';
      g.lineWidth = 0.6;
      for (const ry of [-14, 16]) {
        g.beginPath();
        g.moveTo(-36, ry - 0.8);
        g.lineTo(36, ry - 0.8);
        g.moveTo(-36, ry + 0.8);
        g.lineTo(36, ry + 0.8);
        g.stroke();
        g.lineWidth = 0.5;
        g.beginPath();
        for (let x = -36; x < 36; x += 1.6) {
          g.moveTo(x, ry - 1.4);
          g.lineTo(x, ry + 1.4);
        }
        g.stroke();
      }
      g.restore();
    },
  });
  const sheds = 3 + Math.floor(rnd() * 2);
  for (let i = 0; i < sheds; i++) {
    const lx = -14 + (i % 2) * 26 + (rnd() - 0.5) * 4;
    const ly = -6 + Math.floor(i / 2) * 14 + (rnd() - 0.5) * 3;
    const x = ctr.x + lx * Math.cos(ang) - ly * Math.sin(ang);
    const y = ctr.y + (lx * Math.sin(ang) + ly * Math.cos(ang)) * TILT;
    if (!buildable(x, y)) continue;
    boxBuilding(items, shadows, x, y, 20 + rnd() * 8, 9 + rnd() * 3, ang, 5 + rnd() * 2, 0, {
      wall: winter ? '#9b8e7c' : '#8d6f58',
      wallDark: winter ? '#6f6558' : '#654f3e',
      roofA: winter ? '#dfe3e6' : '#6f6e6a',
      roofB: winter ? '#aeb6bd' : '#4c4b48',
      flat: true,
      sawtooth: true,
      ruined: ruined && rnd() < 0.7,
    });
    if (ruined && rnd() < 0.5) fires.push({ x, y: y - 6 });
  }
  // Chimneys.
  const stacks = 2 + Math.floor(rnd() * 2);
  for (let i = 0; i < stacks; i++) {
    const x = ctr.x + 10 + i * 6 + (rnd() - 0.5) * 3;
    const y = ctr.y - 8 + (rnd() - 0.5) * 4;
    const hgt = ruined && rnd() < 0.4 ? 9 : 20 + rnd() * 6;
    shadows.push([
      { x: x - 1, y },
      { x: x + hgt * 0.75, y: y + hgt * 0.22 },
      { x: x + hgt * 0.75 + 1.5, y: y + hgt * 0.22 + 0.5 },
      { x: x + 1.6, y: y + 0.6 },
    ]);
    items.push({
      y,
      draw: () => {
        const g = ctx();
        const grd = g.createLinearGradient(x - 1.6, 0, x + 1.6, 0);
        grd.addColorStop(0, '#9b6a50');
        grd.addColorStop(0.5, '#7c4e3a');
        grd.addColorStop(1, '#4a2e22');
        g.fillStyle = grd;
        g.beginPath();
        g.moveTo(x - 1.8, y);
        g.lineTo(x - 1.1, y - hgt);
        g.lineTo(x + 1.1, y - hgt);
        g.lineTo(x + 1.8, y);
        g.closePath();
        g.fill();
        g.fillStyle = '#22201e';
        g.beginPath();
        g.ellipse(x, y - hgt, 1.15, 0.5, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.25)';
        g.fillRect(x - 1.5, y - hgt * 0.8, 3, 0.5);
      },
    });
    if (hgt > 10) chimneys.push({ x, y: y - hgt });
  }
}

function paintFortification(g: CanvasRenderingContext2D, items: { y: number; draw: () => void }[], ctr: Pt, season: Season, rnd: () => number): void {
  const winter = season === 'winter';
  g.save();
  // Trench lines: zig-zag with parapets.
  for (let line = 0; line < 3; line++) {
    const baseY = ctr.y + (line - 1) * 12 * TILT + (rnd() - 0.5) * 4;
    const pts: Pt[] = [];
    let x = ctr.x - 34 + rnd() * 6;
    let up = rnd() < 0.5;
    while (x < ctr.x + 34) {
      pts.push({ x, y: baseY + (up ? -2.4 : 2.4) * TILT + (rnd() - 0.5) * 1.2 });
      x += 4 + rnd() * 3;
      up = !up;
    }
    const path = () => {
      g.beginPath();
      g.moveTo(pts[0].x, pts[0].y);
      for (const p of pts) g.lineTo(p.x, p.y);
    };
    g.lineJoin = 'round';
    g.lineCap = 'round';
    path();
    g.strokeStyle = winter ? 'rgba(120,108,92,0.9)' : 'rgba(130,110,76,0.95)';
    g.lineWidth = 3.4;
    g.stroke();
    g.save();
    g.translate(0, 0.6);
    path();
    g.strokeStyle = 'rgba(28,22,16,0.95)';
    g.lineWidth = 1.5;
    g.stroke();
    g.restore();
  }
  // Barbed wire belt.
  g.strokeStyle = 'rgba(60,56,52,0.75)';
  g.lineWidth = 0.4;
  g.beginPath();
  const wy = ctr.y - 22 * TILT;
  for (let x = ctr.x - 34; x < ctr.x + 34; x += 2) {
    g.moveTo(x, wy - 1);
    g.lineTo(x + 2, wy + 1);
    g.moveTo(x, wy + 1);
    g.lineTo(x + 2, wy - 1);
  }
  g.stroke();
  g.restore();
  // Bunkers and dugouts.
  for (let i = 0; i < 3; i++) {
    const x = ctr.x + (rnd() - 0.5) * 50;
    const y = ctr.y + (rnd() - 0.5) * 30 * TILT;
    items.push({
      y,
      draw: () => {
        const c = ctx();
        const grd = c.createRadialGradient(x - 1, y - 1.5, 0.3, x, y - 0.5, 4.2);
        grd.addColorStop(0, winter ? '#f0f2f3' : '#9c9a8a');
        grd.addColorStop(1, winter ? '#9aa3aa' : '#5c5a4e');
        c.fillStyle = grd;
        c.beginPath();
        c.ellipse(x, y, 4.2, 2.6, 0, Math.PI, 0);
        c.lineTo(x + 4.2, y + 0.6);
        c.lineTo(x - 4.2, y + 0.6);
        c.fill();
        c.fillStyle = '#151310';
        c.fillRect(x - 1.8, y - 1.1, 3.6, 0.8);
      },
    });
  }
}

function paintBridge(items: { y: number; draw: () => void }[], ctr: Pt, dirs: number[], season: Season): void {
  const winter = season === 'winter';
  const a = dirs.length >= 2 ? Math.atan2(Math.sin(dirs[0]) - Math.sin(dirs[1]), Math.cos(dirs[0]) - Math.cos(dirs[1])) : dirs[0] ?? 0;
  items.push({
    y: ctr.y + 4,
    draw: () => {
      const g = ctx();
      g.save();
      g.translate(ctr.x, ctr.y);
      g.scale(1, TILT);
      g.rotate(a);
      const L = 30;
      const W = 6.5;
      // Shadow on the water.
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(-L / 2 + 2, -W / 2 + 3, L, W);
      // Piers.
      g.fillStyle = '#4a443c';
      for (const px of [-8, 0, 8]) g.fillRect(px - 1, -W / 2 - 0.6, 2, W + 1.2);
      // Deck.
      g.fillStyle = winter ? '#d7d8d4' : '#8a7458';
      g.fillRect(-L / 2, -W / 2, L, W);
      g.strokeStyle = winter ? 'rgba(120,110,96,0.5)' : 'rgba(50,38,24,0.55)';
      g.lineWidth = 0.4;
      g.beginPath();
      for (let x = -L / 2 + 1; x < L / 2; x += 1.4) {
        g.moveTo(x, -W / 2);
        g.lineTo(x, W / 2);
      }
      g.stroke();
      // Railings / trusses.
      g.strokeStyle = '#2f2a24';
      g.lineWidth = 0.9;
      g.beginPath();
      g.moveTo(-L / 2, -W / 2);
      g.lineTo(L / 2, -W / 2);
      g.moveTo(-L / 2, W / 2);
      g.lineTo(L / 2, W / 2);
      g.stroke();
      g.lineWidth = 0.5;
      g.beginPath();
      for (let x = -L / 2; x < L / 2; x += 4) {
        g.moveTo(x, -W / 2);
        g.lineTo(x + 2, -W / 2 - 1.6);
        g.lineTo(x + 4, -W / 2);
      }
      g.stroke();
      g.restore();
    },
  });
}

// ------------------------------------------------------------------ trees

interface TreeSprite {
  canvas: HTMLCanvasElement;
  /** Sprite pixels per world unit. */
  ppw: number;
  /** Anchor (trunk base) in sprite pixels. */
  ax: number;
  ay: number;
}

function buildTreeSprites(season: Season, res: number, seed: number): { conifer: TreeSprite[]; broadleaf: TreeSprite[] } {
  const rnd = prng(seed + 909);
  const S = res * 2; // supersample for crisp edges when zoomed in
  const conifer: TreeSprite[] = [];
  const broadleaf: TreeSprite[] = [];
  const winter = season === 'winter';
  for (let v = 0; v < 6; v++) {
    const w = 9;
    const h = 15;
    const c = makeCanvas(w * S, h * S);
    const g = c.getContext('2d')!;
    g.scale(S, S);
    const cx = w / 2;
    const base = h - 1;
    const tall = 10 + rnd() * 3;
    const wid = 3 + rnd() * 1;
    // Trunk.
    g.fillStyle = '#3a2c20';
    g.fillRect(cx - 0.35, base - 2, 0.7, 2);
    // Tiered cone.
    const tiers = 4;
    const dark = winter ? '#23342a' : ['#26402a', '#2b4630', '#22392a'][v % 3];
    const mid = winter ? '#33473a' : ['#355a38', '#3c623f', '#2f5134'][v % 3];
    const lite = winter ? '#e9eef0' : ['#5d8a55', '#64925a', '#58824f'][v % 3];
    for (let i = 0; i < tiers; i++) {
      const t0 = base - 1.5 - (i * tall) / tiers;
      const tw = wid * (1 - i / (tiers + 0.6));
      const top = t0 - tall / tiers - 1.6;
      const grd = g.createLinearGradient(cx - tw, 0, cx + tw, 0);
      grd.addColorStop(0, mid);
      grd.addColorStop(0.45, mid);
      grd.addColorStop(1, dark);
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(cx - tw, t0);
      g.quadraticCurveTo(cx - tw * 0.3, t0 - (t0 - top) * 0.5, cx, top);
      g.quadraticCurveTo(cx + tw * 0.3, t0 - (t0 - top) * 0.5, cx + tw, t0);
      g.quadraticCurveTo(cx, t0 + 0.8, cx - tw, t0);
      g.fill();
      // Light catch on the north-west side (or snow on the branches).
      g.strokeStyle = lite;
      g.globalAlpha = winter ? 0.85 : 0.6;
      g.lineWidth = winter ? 0.7 : 0.45;
      g.beginPath();
      g.moveTo(cx - tw * 0.9, t0 - 0.2);
      g.quadraticCurveTo(cx - tw * 0.3, t0 - (t0 - top) * 0.45, cx - 0.1, top + 0.4);
      g.stroke();
      g.globalAlpha = 1;
    }
    conifer.push({ canvas: c, ax: cx * S, ay: base * S, ppw: S });
  }
  for (let v = 0; v < 6; v++) {
    const w = 12;
    const h = 13;
    const c = makeCanvas(w * S, h * S);
    const g = c.getContext('2d')!;
    g.scale(S, S);
    const cx = w / 2;
    const base = h - 0.8;
    g.fillStyle = '#4a3a2a';
    g.fillRect(cx - 0.4, base - 3.4, 0.8, 3.4);
    if (winter) {
      // Bare crown: fine dark twigs.
      g.strokeStyle = 'rgba(70,58,48,0.85)';
      g.lineWidth = 0.35;
      g.beginPath();
      for (let i = 0; i < 14; i++) {
        const a = -Math.PI / 2 + (rnd() - 0.5) * 2.2;
        const l = 3 + rnd() * 3.5;
        g.moveTo(cx, base - 3);
        g.lineTo(cx + Math.cos(a) * l, base - 3 + Math.sin(a) * l);
      }
      g.stroke();
      g.fillStyle = 'rgba(120,104,90,0.25)';
      g.beginPath();
      g.ellipse(cx, base - 6.5, 4, 3.6, 0, 0, Math.PI * 2);
      g.fill();
    } else {
      const greens =
        season === 'autumn'
          ? [['#a8722e', '#6e4318', '#d39c4a'], ['#8a6a2a', '#5a4116', '#c5a052'], ['#6f6a30', '#45401a', '#a9a050']]
          : [['#4f7a3a', '#2f4d24', '#7fa85a'], ['#5a8040', '#344f25', '#8db262'], ['#466d36', '#2a4420', '#76a055']];
      const [m, d, l] = greens[v % 3];
      const blobs = 5 + Math.floor(rnd() * 3);
      for (let i = 0; i < blobs; i++) {
        const bx = cx + (rnd() - 0.5) * 5.5;
        const by = base - 5 - rnd() * 4.5;
        const r = 2 + rnd() * 1.6;
        const grd = g.createRadialGradient(bx - r * 0.4, by - r * 0.5, r * 0.15, bx, by, r);
        grd.addColorStop(0, l);
        grd.addColorStop(0.55, m);
        grd.addColorStop(1, d);
        g.fillStyle = grd;
        g.beginPath();
        g.arc(bx, by, r, 0, Math.PI * 2);
        g.fill();
      }
    }
    broadleaf.push({ canvas: c, ax: cx * S, ay: base * S, ppw: S });
  }
  return { conifer, broadleaf };
}
