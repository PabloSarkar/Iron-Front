/**
 * Procedural "painted" hex-tile art. Each tile is rendered once to an offscreen
 * canvas (cached by terrain + variant + neighbor-connection mask) and uploaded
 * as a texture. Rivers, roads and coastlines connect to their neighbors.
 *
 * This is the stand-in art pipeline: an artist can replace any terrain by
 * registering a PNG in TERRAIN_OVERRIDES with the same footprint.
 */
import { Texture } from 'pixi.js';
import { mulberry } from '../../core/rng';
import type { TerrainId } from '../../core/types';
import { HEX_H, HEX_SIZE, HEX_W, TILT } from '../layout';

/** Extra headroom above the hex top for trees, buildings and peaks. */
export const ART_MARGIN_TOP = 34;
export const ART_MARGIN_SIDE = 4;
export const ART_W = Math.ceil(HEX_W + ART_MARGIN_SIDE * 2);
export const ART_H = Math.ceil(HEX_H + ART_MARGIN_TOP + 4);
/** Anchor: where the hex center sits inside the art canvas. */
export const ART_CX = ART_W / 2;
export const ART_CY = ART_MARGIN_TOP + HEX_H / 2;

export const TERRAIN_OVERRIDES: Partial<Record<TerrainId, string>> = {};

interface Pal {
  base: string;
  light: string;
  dark: string;
}

const PAL: Record<string, Pal> = {
  plains: { base: '#a39a63', light: '#c2b97f', dark: '#7f7748' },
  grassland: { base: '#7f9150', light: '#9db067', dark: '#5f6f3a' },
  forest: { base: '#4f6234', light: '#6b7f45', dark: '#36451f' },
  hills: { base: '#8f8656', light: '#b3a874', dark: '#665e3a' },
  mountains: { base: '#7d7668', light: '#a8a091', dark: '#545046' },
  marsh: { base: '#5f6b45', light: '#7b8758', dark: '#434d30' },
  coast: { base: '#cdbb88', light: '#e3d4a4', dark: '#a8956a' },
  sea: { base: '#2f5a73', light: '#41748f', dark: '#1f3f52' },
  city: { base: '#8c8468', light: '#a59d80', dark: '#6b644d' },
  factory: { base: '#7a776c', light: '#959185', dark: '#5a5850' },
  fortification: { base: '#8b7e55', light: '#a8996b', dark: '#665b3b' },
};

const WINTER: Record<string, Partial<Pal>> = {
  plains: { base: '#d9dcd8', light: '#f2f4f2', dark: '#b4b9b5' },
  grassland: { base: '#d3d8d2', light: '#eef1ee', dark: '#aeb6ae' },
  hills: { base: '#cfd2cd', light: '#f0f2ef', dark: '#a3a8a1' },
  forest: { base: '#c6ccc4', light: '#e8ece6', dark: '#9aa198' },
  marsh: { base: '#b9c0b5', light: '#d8ddd4', dark: '#8f978a' },
  city: { base: '#c8c6be', light: '#e5e3dc', dark: '#a19e94' },
  factory: { base: '#bdbbb4', light: '#dcdad3', dark: '#96948c' },
  fortification: { base: '#c9c3b0', light: '#e5e0cf', dark: '#a39c86' },
};

function corners(cx: number, cy: number, s = 1): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i - 30);
    pts.push([cx + HEX_SIZE * s * Math.cos(a), cy + HEX_SIZE * s * Math.sin(a) * TILT]);
  }
  return pts;
}

function hexPath(g: CanvasRenderingContext2D, cx: number, cy: number, s = 1): void {
  const pts = corners(cx, cy, s);
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < 6; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.closePath();
}

/** Edge midpoint for axial direction index (0=E,1=NE,2=NW,3=W,4=SW,5=SE). */
function edgeMid(cx: number, cy: number, dir: number): [number, number] {
  const ang = -dir * 60 * (Math.PI / 180);
  const d = HEX_SIZE * 0.866;
  return [cx + Math.cos(ang) * d, cy + Math.sin(ang) * d * TILT];
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return `rgb(${r},${g},${b})`;
}

function groundFill(g: CanvasRenderingContext2D, pal: Pal, rnd: () => number, cx: number, cy: number, speckles = 90): void {
  hexPath(g, cx, cy);
  const grad = g.createLinearGradient(cx - HEX_W / 2, cy - HEX_H / 2, cx + HEX_W / 2, cy + HEX_H / 2);
  grad.addColorStop(0, pal.light);
  grad.addColorStop(0.55, pal.base);
  grad.addColorStop(1, pal.dark);
  g.fillStyle = grad;
  g.fill();
  g.save();
  hexPath(g, cx, cy);
  g.clip();
  // Painterly mottling.
  for (let i = 0; i < 14; i++) {
    const x = cx + (rnd() - 0.5) * HEX_W;
    const y = cy + (rnd() - 0.5) * HEX_H;
    const r = 6 + rnd() * 14;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const c = rnd() > 0.5 ? pal.light : pal.dark;
    gr.addColorStop(0, c);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 0.35;
    g.fillStyle = gr;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.globalAlpha = 1;
  for (let i = 0; i < speckles; i++) {
    const x = cx + (rnd() - 0.5) * HEX_W;
    const y = cy + (rnd() - 0.5) * HEX_H;
    g.fillStyle = rnd() > 0.5 ? shade(pal.base, 18) : shade(pal.base, -22);
    g.globalAlpha = 0.5;
    g.fillRect(x, y, 1.5, 1);
  }
  g.globalAlpha = 1;
  g.restore();
}

function grassTufts(g: CanvasRenderingContext2D, rnd: () => number, cx: number, cy: number, n: number, col: string): void {
  g.save();
  hexPath(g, cx, cy, 0.92);
  g.clip();
  g.strokeStyle = col;
  g.lineWidth = 1;
  for (let i = 0; i < n; i++) {
    const x = cx + (rnd() - 0.5) * HEX_W * 0.9;
    const y = cy + (rnd() - 0.5) * HEX_H * 0.85;
    g.globalAlpha = 0.6;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x - 1.5, y - 3);
    g.moveTo(x, y);
    g.lineTo(x + 1.5, y - 3.2);
    g.stroke();
  }
  g.globalAlpha = 1;
  g.restore();
}

function tree(g: CanvasRenderingContext2D, x: number, y: number, s: number, winter: boolean, conifer: boolean): void {
  // Shadow
  g.fillStyle = 'rgba(20,24,10,0.35)';
  g.beginPath();
  g.ellipse(x + s * 0.4, y + 1, s * 0.9, s * 0.35, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#3d2e1e';
  g.fillRect(x - 0.8, y - s * 0.6, 1.6, s * 0.6);
  if (conifer) {
    const layers = 3;
    for (let i = 0; i < layers; i++) {
      const ly = y - s * 0.4 - i * s * 0.5;
      const w = s * (0.85 - i * 0.2);
      g.fillStyle = winter ? (i % 2 ? '#e9eee9' : '#4b5d43') : i % 2 ? '#3f5a2a' : '#2f4720';
      g.beginPath();
      g.moveTo(x - w, ly);
      g.lineTo(x, ly - s * 0.85);
      g.lineTo(x + w, ly);
      g.closePath();
      g.fill();
      g.fillStyle = winter ? 'rgba(255,255,255,0.7)' : 'rgba(150,180,90,0.35)';
      g.beginPath();
      g.moveTo(x - w * 0.2, ly - s * 0.1);
      g.lineTo(x, ly - s * 0.85);
      g.lineTo(x - w * 0.8, ly - s * 0.05);
      g.fill();
    }
  } else {
    const cy = y - s * 0.95;
    const gr = g.createRadialGradient(x - s * 0.3, cy - s * 0.3, 1, x, cy, s);
    gr.addColorStop(0, winter ? '#f4f6f2' : '#7f9a48');
    gr.addColorStop(0.6, winter ? '#b9c1b4' : '#4a6a2a');
    gr.addColorStop(1, winter ? '#7f8a7a' : '#2c431a');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, cy, s * 0.8, 0, Math.PI * 2);
    g.arc(x - s * 0.45, cy + s * 0.25, s * 0.55, 0, Math.PI * 2);
    g.arc(x + s * 0.45, cy + s * 0.25, s * 0.55, 0, Math.PI * 2);
    g.fill();
  }
}

function house(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, roof: string, wall: string, winter: boolean): void {
  const d = w * 0.45; // depth (iso)
  g.fillStyle = 'rgba(0,0,0,0.3)';
  g.beginPath();
  g.ellipse(x + 3, y + 2, w * 0.8, d * 0.5, 0, 0, Math.PI * 2);
  g.fill();
  // front wall
  g.fillStyle = wall;
  g.fillRect(x - w / 2, y - h, w, h);
  // side wall
  g.fillStyle = shade(wall, -35);
  g.beginPath();
  g.moveTo(x + w / 2, y);
  g.lineTo(x + w / 2 + d * 0.5, y - d * 0.35);
  g.lineTo(x + w / 2 + d * 0.5, y - h - d * 0.35);
  g.lineTo(x + w / 2, y - h);
  g.fill();
  // windows
  g.fillStyle = 'rgba(40,35,25,0.8)';
  for (let i = 0; i < Math.floor(w / 4); i++) g.fillRect(x - w / 2 + 1.5 + i * 4, y - h * 0.65, 1.6, 2);
  // roof
  g.fillStyle = winter ? '#eef0ec' : roof;
  g.beginPath();
  g.moveTo(x - w / 2 - 1, y - h);
  g.lineTo(x - w / 2 + d * 0.5 - 1, y - h - d * 0.35 - h * 0.55);
  g.lineTo(x + w / 2 + d * 0.5 + 1, y - h - d * 0.35 - h * 0.55);
  g.lineTo(x + w / 2 + 1, y - h);
  g.closePath();
  g.fill();
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = 0.6;
  g.stroke();
}

function waterChannel(g: CanvasRenderingContext2D, cx: number, cy: number, dirs: number[], width: number): void {
  const ends = dirs.length ? dirs.map((d) => edgeMid(cx, cy, d)) : [[cx - 20, cy] as [number, number], [cx + 20, cy] as [number, number]];
  const draw = (w: number, style: string) => {
    g.strokeStyle = style;
    g.lineWidth = w;
    g.lineCap = 'round';
    for (const [ex, ey] of ends) {
      g.beginPath();
      g.moveTo(cx, cy);
      g.quadraticCurveTo((cx + ex) / 2 + (ey - cy) * 0.15, (cy + ey) / 2, ex, ey);
      g.stroke();
    }
  };
  draw(width + 6, 'rgba(90,80,50,0.65)'); // muddy bank
  draw(width + 2, '#2c5168');
  draw(width - 2, '#3f7391');
  draw(Math.max(1, width - 8), 'rgba(170,210,230,0.35)');
}

function roadStrip(g: CanvasRenderingContext2D, cx: number, cy: number, dirs: number[], paved: boolean): void {
  const ends = dirs.map((d) => edgeMid(cx, cy, d));
  const draw = (w: number, style: string) => {
    g.strokeStyle = style;
    g.lineWidth = w;
    g.lineCap = 'round';
    for (const [ex, ey] of ends) {
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(ex, ey);
      g.stroke();
    }
    if (ends.length === 1) {
      g.beginPath();
      g.arc(cx, cy, w / 2, 0, Math.PI * 2);
      g.fillStyle = style;
      g.fill();
    }
  };
  draw(9, 'rgba(60,50,35,0.45)');
  draw(6, paved ? '#8d8576' : '#9a835c');
  draw(2, paved ? 'rgba(220,210,190,0.35)' : 'rgba(200,180,140,0.35)');
}

export interface TileArtKey {
  terrain: TerrainId;
  variant: number;
  /** Bitmask of directions connecting to river/water (bits 0-5). */
  water: number;
  /** Bitmask of directions connecting to road/bridge/settlement. */
  road: number;
  /** Bitmask of directions touching sea (for coast). */
  sea: number;
  winter: boolean;
}

const dirsFromMask = (m: number) => [0, 1, 2, 3, 4, 5].filter((d) => m & (1 << d));

const cache = new Map<string, Texture>();

export function tileTexture(k: TileArtKey): Texture {
  const key = `${k.terrain}|${k.variant}|${k.water}|${k.road}|${k.sea}|${k.winter ? 1 : 0}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const tex = Texture.from(paintTile(k));
  cache.set(key, tex);
  return tex;
}

export function paintTile(k: TileArtKey): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = ART_W;
  c.height = ART_H;
  const g = c.getContext('2d')!;
  const rnd = mulberry(k.variant * 7919 + k.terrain.length * 131 + k.water * 17 + k.road * 3);
  const cx = ART_CX;
  const cy = ART_CY;
  const winterPal = (id: string): Pal => ({ ...PAL[id], ...(k.winter ? WINTER[id] : {}) }) as Pal;

  switch (k.terrain) {
    case 'plains':
    case 'grassland': {
      const pal = winterPal(k.terrain);
      groundFill(g, pal, rnd, cx, cy);
      if (!k.winter) grassTufts(g, rnd, cx, cy, k.terrain === 'grassland' ? 40 : 18, k.terrain === 'grassland' ? '#55692f' : '#7a7040');
      if (k.terrain === 'plains' && !k.winter && rnd() > 0.5) {
        // Field furrows
        g.save();
        hexPath(g, cx, cy, 0.85);
        g.clip();
        g.strokeStyle = 'rgba(90,80,40,0.25)';
        g.lineWidth = 1;
        const ang = rnd() * Math.PI;
        for (let i = -6; i <= 6; i++) {
          g.beginPath();
          g.moveTo(cx + Math.cos(ang) * -60 + Math.sin(ang) * i * 5, cy + (Math.sin(ang) * -60 - Math.cos(ang) * i * 5) * TILT);
          g.lineTo(cx + Math.cos(ang) * 60 + Math.sin(ang) * i * 5, cy + (Math.sin(ang) * 60 - Math.cos(ang) * i * 5) * TILT);
          g.stroke();
        }
        g.restore();
      }
      if (k.road) roadStrip(g, cx, cy, dirsFromMask(k.road), false);
      break;
    }
    case 'road': {
      const pal = winterPal('plains');
      groundFill(g, pal, rnd, cx, cy);
      grassTufts(g, rnd, cx, cy, 12, '#6f6a3c');
      roadStrip(g, cx, cy, dirsFromMask(k.road || 0b001001), false);
      break;
    }
    case 'forest': {
      const pal = winterPal('forest');
      groundFill(g, pal, rnd, cx, cy, 60);
      if (k.road) roadStrip(g, cx, cy, dirsFromMask(k.road), false);
      const trees: [number, number, number, boolean][] = [];
      for (let i = 0; i < 16; i++) {
        const a = rnd() * Math.PI * 2;
        const r = Math.sqrt(rnd()) * HEX_SIZE * 0.72;
        trees.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r * TILT + 4, 6 + rnd() * 4, rnd() > 0.45]);
      }
      trees.sort((a, b) => a[1] - b[1]);
      for (const [x, y, s, con] of trees) tree(g, x, y, s, k.winter, con);
      break;
    }
    case 'hills': {
      const pal = winterPal('hills');
      groundFill(g, pal, rnd, cx, cy);
      if (k.road) roadStrip(g, cx, cy, dirsFromMask(k.road), false);
      for (let i = 0; i < 3; i++) {
        const x = cx + (rnd() - 0.5) * HEX_W * 0.5;
        const y = cy + (rnd() - 0.3) * HEX_H * 0.4;
        const w = 18 + rnd() * 12;
        const h = 9 + rnd() * 6;
        const gr = g.createLinearGradient(x - w, y - h, x + w, y);
        gr.addColorStop(0, pal.light);
        gr.addColorStop(0.5, pal.base);
        gr.addColorStop(1, pal.dark);
        g.fillStyle = gr;
        g.beginPath();
        g.ellipse(x, y, w, h, 0, Math.PI, 0);
        g.fill();
        g.strokeStyle = 'rgba(60,50,30,0.25)';
        g.lineWidth = 1;
        g.beginPath();
        g.ellipse(x, y, w * 0.6, h * 0.55, 0, Math.PI * 1.1, Math.PI * 1.9);
        g.stroke();
      }
      if (!k.winter) grassTufts(g, rnd, cx, cy, 14, '#6b6234');
      break;
    }
    case 'mountains': {
      const pal = winterPal('mountains');
      groundFill(g, pal, rnd, cx, cy, 40);
      const peaks: [number, number, number, number][] = [];
      for (let i = 0; i < 3; i++) peaks.push([cx + (i - 1) * 20 + (rnd() - 0.5) * 8, cy + 8 - (i === 1 ? 4 : 0), 18 + rnd() * 8, 26 + rnd() * 16]);
      peaks.sort((a, b) => b[3] - a[3]);
      for (const [x, y, w, h] of peaks) {
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.beginPath();
        g.ellipse(x + 4, y + 2, w, w * 0.3, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = pal.dark;
        g.beginPath();
        g.moveTo(x - w, y);
        g.lineTo(x, y - h);
        g.lineTo(x + w, y);
        g.fill();
        g.fillStyle = pal.light;
        g.beginPath();
        g.moveTo(x - w, y);
        g.lineTo(x, y - h);
        g.lineTo(x - w * 0.15, y);
        g.fill();
        g.fillStyle = '#f3f4f1';
        g.beginPath();
        g.moveTo(x - w * 0.32, y - h * 0.68);
        g.lineTo(x, y - h);
        g.lineTo(x + w * 0.3, y - h * 0.7);
        g.lineTo(x + w * 0.1, y - h * 0.6);
        g.lineTo(x - w * 0.1, y - h * 0.66);
        g.fill();
      }
      break;
    }
    case 'marsh': {
      const pal = winterPal('marsh');
      groundFill(g, pal, rnd, cx, cy);
      g.save();
      hexPath(g, cx, cy, 0.9);
      g.clip();
      for (let i = 0; i < 6; i++) {
        const x = cx + (rnd() - 0.5) * HEX_W * 0.7;
        const y = cy + (rnd() - 0.5) * HEX_H * 0.6;
        g.fillStyle = k.winter ? 'rgba(200,215,225,0.8)' : 'rgba(55,85,90,0.75)';
        g.beginPath();
        g.ellipse(x, y, 6 + rnd() * 7, 2.5 + rnd() * 2.5, 0, 0, Math.PI * 2);
        g.fill();
      }
      g.strokeStyle = k.winter ? '#8a8a70' : '#6d7a3a';
      for (let i = 0; i < 26; i++) {
        const x = cx + (rnd() - 0.5) * HEX_W * 0.85;
        const y = cy + (rnd() - 0.5) * HEX_H * 0.8;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + (rnd() - 0.5) * 2, y - 4 - rnd() * 3);
        g.stroke();
      }
      g.restore();
      break;
    }
    case 'river':
    case 'bridge': {
      const pal = winterPal('grassland');
      groundFill(g, pal, rnd, cx, cy);
      if (!k.winter) grassTufts(g, rnd, cx, cy, 16, '#55692f');
      const wd = dirsFromMask(k.water);
      waterChannel(g, cx, cy, wd.length >= 1 ? wd : [0, 3], 13);
      if (k.terrain === 'bridge') {
        const rd = dirsFromMask(k.road);
        const pair = rd.length >= 2 ? rd.slice(0, 2) : [0, 3];
        roadStrip(g, cx, cy, pair, true);
        // stone deck with parapets
        const [ax, ay] = edgeMid(cx, cy, pair[0]);
        const [bx, by] = edgeMid(cx, cy, pair[1]);
        const ang = Math.atan2(by - ay, bx - ax);
        g.save();
        g.translate(cx, cy);
        g.rotate(ang);
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.fillRect(-20, -2, 40, 10);
        g.fillStyle = '#9b9282';
        g.fillRect(-20, -5, 40, 10);
        g.fillStyle = '#c9c0ae';
        g.fillRect(-20, -6, 40, 2);
        g.fillRect(-20, 4, 40, 2);
        g.fillStyle = '#6f675a';
        for (let i = -18; i <= 18; i += 6) g.fillRect(i, -5, 1, 10);
        g.restore();
      }
      break;
    }
    case 'coast': {
      const pal = winterPal('coast');
      groundFill(g, pal, rnd, cx, cy, 120);
      g.save();
      hexPath(g, cx, cy);
      g.clip();
      for (const d of dirsFromMask(k.sea)) {
        const [ex, ey] = edgeMid(cx, cy, d);
        const gr = g.createRadialGradient(ex, ey, 2, ex, ey, 34);
        gr.addColorStop(0, '#3a6a85');
        gr.addColorStop(0.55, 'rgba(70,130,160,0.85)');
        gr.addColorStop(0.75, 'rgba(230,240,235,0.6)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.fillRect(ex - 40, ey - 40, 80, 80);
      }
      g.restore();
      if (k.road) roadStrip(g, cx, cy, dirsFromMask(k.road), false);
      break;
    }
    case 'sea': {
      // Sea tiles are mostly drawn by the animated water layer; this is the base.
      hexPath(g, cx, cy, 1.02);
      const gr = g.createLinearGradient(cx, cy - HEX_H / 2, cx, cy + HEX_H / 2);
      gr.addColorStop(0, PAL.sea.light);
      gr.addColorStop(1, PAL.sea.dark);
      g.fillStyle = gr;
      g.fill();
      g.strokeStyle = 'rgba(200,230,240,0.18)';
      g.lineWidth = 1;
      for (let i = 0; i < 5; i++) {
        const x = cx + (rnd() - 0.5) * HEX_W * 0.7;
        const y = cy + (rnd() - 0.5) * HEX_H * 0.7;
        g.beginPath();
        g.moveTo(x - 6, y);
        g.quadraticCurveTo(x, y - 2.5, x + 6, y);
        g.stroke();
      }
      break;
    }
    case 'city': {
      const pal = winterPal('city');
      groundFill(g, pal, rnd, cx, cy, 50);
      roadStrip(g, cx, cy, dirsFromMask(k.road || 0b001001), true);
      const roofs = ['#8f3b2a', '#7a4a32', '#6b5a4a', '#9a4d35', '#5d6366'];
      const spots: [number, number][] = [];
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2 + rnd() * 0.5;
        const r = 10 + rnd() * 18;
        spots.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r * TILT + 6]);
      }
      spots.push([cx, cy + 2]);
      spots.sort((a, b) => a[1] - b[1]);
      for (const [x, y] of spots) {
        const big = Math.abs(x - cx) < 2;
        if (big) {
          // church / town hall with spire
          house(g, x, y, 12, 13, '#59606a', '#d8cfbf', k.winter);
          g.fillStyle = '#4a5058';
          g.beginPath();
          g.moveTo(x - 2.5, y - 20);
          g.lineTo(x, y - 34);
          g.lineTo(x + 2.5, y - 20);
          g.fill();
        } else {
          house(g, x, y, 8 + rnd() * 5, 6 + rnd() * 5, roofs[Math.floor(rnd() * roofs.length)], rnd() > 0.5 ? '#cfc4ad' : '#bfae8e', k.winter);
        }
      }
      break;
    }
    case 'factory': {
      const pal = winterPal('factory');
      groundFill(g, pal, rnd, cx, cy, 50);
      roadStrip(g, cx, cy, dirsFromMask(k.road || 0b001001), true);
      // sawtooth sheds
      for (let s = 0; s < 2; s++) {
        const x0 = cx - 26 + s * 22;
        const y0 = cy + 6 - s * 6;
        g.fillStyle = 'rgba(0,0,0,0.3)';
        g.fillRect(x0 + 3, y0, 24, 4);
        g.fillStyle = '#8b5a44';
        g.fillRect(x0, y0 - 10, 24, 10);
        g.fillStyle = 'rgba(30,25,20,0.7)';
        for (let i = 0; i < 4; i++) g.fillRect(x0 + 2 + i * 6, y0 - 7, 3, 3);
        for (let i = 0; i < 4; i++) {
          g.fillStyle = k.winter ? '#eceeea' : '#5d6266';
          g.beginPath();
          g.moveTo(x0 + i * 6, y0 - 10);
          g.lineTo(x0 + i * 6 + 6, y0 - 16);
          g.lineTo(x0 + i * 6 + 6, y0 - 10);
          g.fill();
        }
      }
      // chimneys
      for (let i = 0; i < 2; i++) {
        const x = cx + 12 + i * 8;
        const y = cy - 2 + i * 3;
        g.fillStyle = '#7d4535';
        g.fillRect(x - 2, y - 28, 4, 28);
        g.fillStyle = '#4b2a20';
        g.fillRect(x - 2.5, y - 29, 5, 2);
      }
      break;
    }
    case 'fortification': {
      const pal = winterPal('fortification');
      groundFill(g, pal, rnd, cx, cy);
      if (k.road) roadStrip(g, cx, cy, dirsFromMask(k.road), false);
      // trench ring
      g.strokeStyle = 'rgba(55,45,25,0.8)';
      g.lineWidth = 4;
      g.beginPath();
      g.ellipse(cx, cy + 2, HEX_SIZE * 0.6, HEX_SIZE * 0.6 * TILT, 0, 0, Math.PI * 2);
      g.stroke();
      // sandbags
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2;
        const x = cx + Math.cos(a) * HEX_SIZE * 0.68;
        const y = cy + 2 + Math.sin(a) * HEX_SIZE * 0.68 * TILT;
        g.fillStyle = i % 2 ? '#b8a77a' : '#a39265';
        g.beginPath();
        g.ellipse(x, y, 3.2, 2, a, 0, Math.PI * 2);
        g.fill();
      }
      // concrete bunker
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.beginPath();
      g.ellipse(cx + 3, cy + 4, 15, 6, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = k.winter ? '#d9dad6' : '#8e8b80';
      g.beginPath();
      g.ellipse(cx, cy, 13, 9, 0, Math.PI, 0);
      g.lineTo(cx + 13, cy + 3);
      g.lineTo(cx - 13, cy + 3);
      g.fill();
      g.fillStyle = '#1d1b18';
      g.fillRect(cx - 7, cy - 2, 14, 2.5);
      break;
    }
  }

  // Subtle hex rim for readability.
  hexPath(g, cx, cy);
  g.strokeStyle = 'rgba(30,25,15,0.28)';
  g.lineWidth = 1;
  g.stroke();
  return c;
}
