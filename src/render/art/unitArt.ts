/**
 * Painted unit sprites. Every unit type names a `model` (Panzer IV Ausf. F2,
 * T-34 Model 1941, 7.5 cm Pak 40, …) that maps to a spec in this file.
 * Specs are painted once with Canvas 2D at high resolution (metal shading,
 * suspension, mantlets, muzzle brakes, crews, period camouflage, national
 * markings, winter whitewash) and cached as textures.
 *
 * Each sprite keeps a part hierarchy so the renderer can animate it:
 *   root -> body (flipped for facing) -> hull sprite, gun container (recoil/elevation)
 * `muzzle` is the point in `gun` space where flashes and shells spawn.
 */
import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { NationId, UnitTypeDef } from '../../core/types';
import type { Season } from './mapPainter';
import { prng } from './noise';

export interface UnitSprite {
  root: Container;
  body: Container;
  gun: Container;
  muzzle: { x: number; y: number };
  /** Gun elevation in radians (negative = up) for indirect weapons. */
  gunAngle: number;
  big: boolean;
}

/** Base plate colors under each unit. */
export const NATION_COLORS: Record<NationId, { plate: number }> = {
  germany: { plate: 0x2d3540 },
  ussr: { plate: 0x4a1f1a },
  usa: { plate: 0x2a3a24 },
  uk: { plate: 0x4a3f24 },
  romania: { plate: 0x1f2c4a },
};

/** Pixels per world unit used when painting (crisp up to ~4x zoom). */
const PPW = 4;

// ------------------------------------------------------------------ paint & uniforms

interface Paint {
  base: string;
  cloth: string;
  clothDark: string;
  helmet: string;
  boots: string;
  helmetStyle: 'm35' | 'ssh40' | 'm1' | 'brodie' | 'dutch';
}

const PAINT: Record<NationId, Paint> = {
  // Panzergrau (RAL 7021) — standard until early 1943; field-grey uniforms.
  germany: { base: '#4f5552', cloth: '#5f6352', clothDark: '#43463b', helmet: '#4b5048', boots: '#1d1a17', helmetStyle: 'm35' },
  // 4BO protective green; khaki gimnastyorka.
  ussr: { base: '#4b5832', cloth: '#7b7249', clothDark: '#575133', helmet: '#4a5530', boots: '#2a221a', helmetStyle: 'ssh40' },
  // Olive drab.
  usa: { base: '#4d5228', cloth: '#6e6a47', clothDark: '#4f4c33', helmet: '#525a35', boots: '#4a3424', helmetStyle: 'm1' },
  // SCC 15 olive drab; khaki battledress.
  uk: { base: '#555539', cloth: '#7f7352', clothDark: '#5a5139', helmet: '#5a5a3e', boots: '#231d17', helmetStyle: 'brodie' },
  // Romanian khaki-green.
  romania: { base: '#5d5f42', cloth: '#76694a', clothDark: '#544a33', helmet: '#5a5c40', boots: '#251e17', helmetStyle: 'dutch' },
};

const WINTER_CLOTH: Partial<Record<NationId, { cloth: string; clothDark: string }>> = {
  // Field-grey greatcoats.
  germany: { cloth: '#5d6058', clothDark: '#41443d' },
  // Snow smocks over quilted telogreika.
  ussr: { cloth: '#d9dcd8', clothDark: '#a9aea9' },
  // Khaki-brown greatcoats.
  romania: { cloth: '#6e6449', clothDark: '#4f4632' },
};

// ------------------------------------------------------------------ canvas kit

type G = CanvasRenderingContext2D;
interface Pt {
  x: number;
  y: number;
}

interface Part {
  tex: Texture;
  /** Pivot inside the part, in world units from the canvas top-left. */
  ox: number;
  oy: number;
}

/** Paint a part on a canvas whose origin (0,0) is the pivot; extents in world units. */
function part(x0: number, y0: number, x1: number, y1: number, draw: (g: G) => void): Part {
  const c = document.createElement('canvas');
  c.width = Math.ceil((x1 - x0) * PPW);
  c.height = Math.ceil((y1 - y0) * PPW);
  const g = c.getContext('2d')!;
  g.setTransform(PPW, 0, 0, PPW, -x0 * PPW, -y0 * PPW);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  draw(g);
  return { tex: Texture.from(c), ox: -x0, oy: -y0 };
}

function partSprite(p: Part): Sprite {
  const s = new Sprite(p.tex);
  s.anchor.set(p.ox / (p.tex.width / PPW), p.oy / (p.tex.height / PPW));
  s.scale.set(1 / PPW);
  return s;
}

function canvasOf(p: Part): HTMLCanvasElement {
  return p.tex.source.resource as HTMLCanvasElement;
}

function path(g: G, a: number[]): void {
  g.beginPath();
  g.moveTo(a[0], a[1]);
  for (let i = 2; i < a.length; i += 2) g.lineTo(a[i], a[i + 1]);
  g.closePath();
}

function rgbOf(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Lighten (k > 1) towards white or darken (k < 1). */
function tone(c: string, k: number): string {
  const [r, g, b] = rgbOf(c.startsWith('#') ? c : '#808080');
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(k >= 1 ? v + (255 - v) * (k - 1) : v * k)));
  return `#${((f(r) << 16) | (f(g) << 8) | f(b)).toString(16).padStart(6, '0')}`;
}

/** Vertical metal gradient: lit top edge, darker underside. */
function metalV(g: G, y0: number, y1: number, base: string): CanvasGradient {
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, tone(base, 1.28));
  gr.addColorStop(0.18, tone(base, 1.08));
  gr.addColorStop(0.7, tone(base, 0.9));
  gr.addColorStop(1, tone(base, 0.68));
  return gr;
}

function fillPoly(g: G, pts: number[], fill: string | CanvasGradient, stroke = 'rgba(12,12,10,0.75)', lw = 0.35): void {
  path(g, pts);
  g.fillStyle = fill;
  g.fill();
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = lw;
    g.stroke();
  }
}

function line(g: G, x0: number, y0: number, x1: number, y1: number, color: string, w: number): void {
  g.strokeStyle = color;
  g.lineWidth = w;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

type Brake = 'none' | 'single' | 'double' | 'flash';

function brakeLength(brake: Brake | undefined, cal: number): number {
  return brake === 'double' ? cal * 2.2 : brake === 'single' ? cal * 1.4 : brake === 'flash' ? cal * 2.2 : 0;
}

/** Gun barrel: cylinder shading, optional muzzle brake / flash hider. */
function barrel(g: G, x0: number, y: number, len: number, cal: number, brake: Brake = 'none', taper = 0.85): void {
  const r0 = cal / 2;
  const r1 = (cal / 2) * taper;
  const gr = g.createLinearGradient(0, y - r0, 0, y + r0);
  gr.addColorStop(0, '#6b6c66');
  gr.addColorStop(0.35, '#3b3c38');
  gr.addColorStop(1, '#1a1a18');
  fillPoly(g, [x0, y - r0, x0 + len, y - r1, x0 + len, y + r1, x0, y + r0], gr, 'rgba(0,0,0,0.8)', 0.25);
  line(g, x0 + 0.5, y - r0 * 0.55, x0 + len - 0.5, y - r1 * 0.55, 'rgba(255,255,255,0.22)', 0.25);
  if (brake === 'single' || brake === 'double') {
    const bw = brakeLength(brake, cal);
    const bh = cal * 1.55;
    fillPoly(g, [x0 + len - 0.2, y - bh / 2, x0 + len + bw, y - bh / 2, x0 + len + bw, y + bh / 2, x0 + len - 0.2, y + bh / 2], metalV(g, y - bh / 2, y + bh / 2, '#3a3b37'));
    if (brake === 'double') line(g, x0 + len + bw / 2, y - bh / 2, x0 + len + bw / 2, y + bh / 2, 'rgba(0,0,0,0.85)', 0.5);
  } else if (brake === 'flash') {
    fillPoly(g, [x0 + len, y - r1 * 1.3, x0 + len + cal * 2.2, y - r1 * 1.6, x0 + len + cal * 2.2, y + r1 * 1.6, x0 + len, y + r1 * 1.3], '#2a2a27');
  }
}

/** Road wheel / idler with rubber rim, dished steel and hub. */
function wheel(g: G, x: number, y: number, r: number, steel: string, spokes = 0): void {
  const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
  gr.addColorStop(0, '#3a3936');
  gr.addColorStop(1, '#121211');
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  const di = g.createRadialGradient(x - r * 0.25, y - r * 0.3, r * 0.05, x, y, r * 0.78);
  di.addColorStop(0, tone(steel, 1.35));
  di.addColorStop(0.6, steel);
  di.addColorStop(1, tone(steel, 0.6));
  g.fillStyle = di;
  g.beginPath();
  g.arc(x, y, r * 0.76, 0, Math.PI * 2);
  g.fill();
  if (spokes) {
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = r * 0.12;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      g.beginPath();
      g.moveTo(x + Math.cos(a) * r * 0.2, y + Math.sin(a) * r * 0.2);
      g.lineTo(x + Math.cos(a) * r * 0.7, y + Math.sin(a) * r * 0.7);
      g.stroke();
    }
  }
  g.fillStyle = tone(steel, 0.55);
  g.beginPath();
  g.arc(x, y, r * 0.24, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(255,255,255,0.25)';
  g.beginPath();
  g.arc(x - r * 0.08, y - r * 0.1, r * 0.09, 0, Math.PI * 2);
  g.fill();
}

/** Soft elliptical ground shadow, offset away from the north-west light. */
function groundShadow(g: G, w: number, h = 3.2, dx = 1.5): void {
  g.save();
  g.translate(dx, 1.2);
  g.scale(1, h / (w * 0.55));
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.55);
  gr.addColorStop(0, 'rgba(0,0,0,0.5)');
  gr.addColorStop(0.65, 'rgba(0,0,0,0.28)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, w * 0.55, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

/**
 * Whitewash: lime wash brushed over the paint in the field. Applied thin and
 * streaky so the base colour shows through on edges, then the panel shading is
 * restored so the vehicle keeps its form.
 */
function whitewash(g: G, x0: number, y0: number, x1: number, y1: number, seed: number): void {
  const rnd = prng(seed);
  const w = x1 - x0;
  const h = y1 - y0;
  g.save();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = 'rgba(228,230,224,0.74)';
  g.fillRect(x0, y0, w, h);
  // Heavier brush strokes.
  for (let i = 0; i < 40; i++) {
    const x = x0 + rnd() * w;
    const y = y0 + rnd() * h;
    line(g, x, y, x + 1.5 + rnd() * 5, y + (rnd() - 0.5) * 0.8, 'rgba(244,245,240,0.55)', 0.5 + rnd() * 0.7);
  }
  // Worn-through streaks where the base paint shows.
  for (let i = 0; i < 22; i++) {
    const x = x0 + rnd() * w;
    const y = y0 + rnd() * h;
    line(g, x, y, x + 1 + rnd() * 3.5, y + (rnd() - 0.5) * 0.5, `rgba(70,76,66,${0.25 + rnd() * 0.3})`, 0.3 + rnd() * 0.5);
  }
  // Restore form: darker towards the lower edge.
  const sh = g.createLinearGradient(0, y0, 0, y1);
  sh.addColorStop(0, 'rgba(0,0,0,0)');
  sh.addColorStop(0.45, 'rgba(20,24,28,0.08)');
  sh.addColorStop(1, 'rgba(20,24,28,0.38)');
  g.fillStyle = sh;
  g.fillRect(x0, y0, w, h);
  g.restore();
}

/** Dust and mud on the lower hull, chipping on edges. */
function weathering(g: G, x0: number, y0: number, x1: number, y1: number, winter: boolean, seed: number): void {
  const rnd = prng(seed + 5);
  g.save();
  g.globalCompositeOperation = 'source-atop';
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, 'rgba(0,0,0,0)');
  gr.addColorStop(0.55, 'rgba(0,0,0,0)');
  gr.addColorStop(1, winter ? 'rgba(90,80,66,0.5)' : 'rgba(120,96,62,0.55)');
  g.fillStyle = gr;
  g.fillRect(x0, y0, x1 - x0, y1 - y0);
  for (let i = 0; i < 60; i++) {
    g.fillStyle = rnd() < 0.5 ? 'rgba(20,18,14,0.35)' : 'rgba(200,190,160,0.22)';
    g.fillRect(x0 + rnd() * (x1 - x0), y0 + rnd() * (y1 - y0), 0.3 + rnd() * 0.6, 0.2 + rnd() * 0.4);
  }
  g.restore();
}

// ------------------------------------------------------------------ national markings

/** Wehrmacht Balkenkreuz (1941–42 style: white outline, black centre). */
function balkenkreuz(g: G, x: number, y: number, s: number): void {
  g.fillStyle = '#f4f4ef';
  g.fillRect(x - s * 0.5, y - s * 0.18, s, s * 0.36);
  g.fillRect(x - s * 0.18, y - s * 0.5, s * 0.36, s);
  g.fillStyle = '#121212';
  g.fillRect(x - s * 0.4, y - s * 0.09, s * 0.8, s * 0.18);
  g.fillRect(x - s * 0.09, y - s * 0.4, s * 0.18, s * 0.8);
}

/** Soviet / Romanian practice: white tactical numbers. */
function tacticalNumber(g: G, x: number, y: number, s: number, n: number, dark = false): void {
  g.font = `bold ${s}px Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // Over whitewash, crews repainted numbers in red or dark paint.
  g.fillStyle = dark ? 'rgba(150,32,26,0.92)' : 'rgba(240,240,232,0.92)';
  g.fillText(String(n), x, y);
}

function usStar(g: G, x: number, y: number, r: number): void {
  g.strokeStyle = 'rgba(240,240,232,0.9)';
  g.lineWidth = r * 0.14;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(240,240,232,0.92)';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.36 : r * 0.88;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i) g.lineTo(px, py);
    else g.moveTo(px, py);
  }
  g.closePath();
  g.fill();
}

function turretMarking(g: G, nation: NationId, x: number, y: number, s: number, seed: number, winter: boolean): void {
  const n = prng(seed)();
  switch (nation) {
    case 'ussr':
      tacticalNumber(g, x, y, s * 0.9, 100 + Math.floor(n * 300), winter);
      break;
    case 'romania':
      tacticalNumber(g, x, y, s * 0.8, 1 + Math.floor(n * 60), winter);
      break;
    case 'uk':
      g.fillStyle = '#b8262a';
      g.fillRect(x - s * 0.35, y - s * 0.25, s * 0.7, s * 0.5);
      g.fillStyle = '#f0f0e8';
      g.font = `bold ${s * 0.4}px Arial`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(40 + Math.floor(n * 30)), x, y);
      break;
    case 'germany':
      // Outlined turret number.
      g.font = `bold ${s * 0.8}px Arial`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.strokeStyle = winter ? 'rgba(20,20,20,0.85)' : 'rgba(240,240,230,0.85)';
      g.lineWidth = 0.25;
      g.strokeText(String(100 + Math.floor(n * 400)), x, y);
      break;
    default:
      break;
  }
}

// ------------------------------------------------------------------ tracked vehicles

type Susp = 'small' | 'paired' | 'large' | 'christie' | 'interleaved' | 'vvss' | 'girder' | 'churchill';

interface TrackedSpec {
  L: number; // hull length
  H: number; // hull side height above the track line
  D: number; // visible deck depth
  glacis: number; // front plate horizontal run
  frontLow: number; // nose height fraction
  rear: number; // rear slope run
  susp: Susp;
  wheels: number;
  wheelR: number;
  rollers: number;
  trackH: number;
  sprocketFront: boolean;
  turret?: {
    x: number; // center offset from hull center (+ = front)
    w: number;
    h: number;
    front: number;
    back: number;
    shape: 'box' | 'cast' | 'hex' | 'round' | 'cone' | 'open';
    cupola?: 'rear' | 'center' | 'none';
    mantlet: 'box' | 'round' | 'cast' | 'shield';
    bustle?: number;
  };
  casemate?: { x: number; w: number; h: number; front: number };
  gun: { len: number; cal: number; brake?: Brake };
  rivets?: boolean;
  exhaust?: boolean;
  spareTracks?: boolean;
  /** Rocket rack above the turret (T34 Calliope). */
  rack?: boolean;
  /** Track run over the full hull side (Churchill). */
  highTrack?: boolean;
}

const TRACKED: Record<string, TrackedSpec> = {
  pz38t: { L: 30, H: 7, D: 4, glacis: 3, frontLow: 0.55, rear: 2, susp: 'large', wheels: 4, wheelR: 3.3, rollers: 2, trackH: 6.6, sprocketFront: true, turret: { x: 1, w: 11, h: 6, front: 1.5, back: 1, shape: 'box', cupola: 'center', mantlet: 'box' }, gun: { len: 10, cal: 1.2 }, rivets: true, exhaust: true },
  r2: { L: 29, H: 7, D: 4, glacis: 3.5, frontLow: 0.5, rear: 2.5, susp: 'paired', wheels: 8, wheelR: 1.6, rollers: 2, trackH: 5.8, sprocketFront: false, turret: { x: 1, w: 10.5, h: 5.8, front: 2, back: 1.5, shape: 'box', cupola: 'center', mantlet: 'box' }, gun: { len: 9.5, cal: 1.2 }, rivets: true },
  pz3h: { L: 36, H: 7.5, D: 4.8, glacis: 3.2, frontLow: 0.6, rear: 2.2, susp: 'small', wheels: 6, wheelR: 2.4, rollers: 3, trackH: 6.2, sprocketFront: true, turret: { x: 0.5, w: 13, h: 6.6, front: 2.2, back: 1.6, shape: 'box', cupola: 'rear', mantlet: 'box' }, gun: { len: 13, cal: 1.45 }, exhaust: true, spareTracks: true },
  pz3l: { L: 36, H: 7.5, D: 4.8, glacis: 3.2, frontLow: 0.6, rear: 2.2, susp: 'small', wheels: 6, wheelR: 2.4, rollers: 3, trackH: 6.2, sprocketFront: true, turret: { x: 0.5, w: 13, h: 6.6, front: 2.2, back: 1.6, shape: 'box', cupola: 'rear', mantlet: 'box' }, gun: { len: 19, cal: 1.4 }, exhaust: true, spareTracks: true },
  pz4f1: { L: 38, H: 8, D: 5, glacis: 3, frontLow: 0.62, rear: 2.4, susp: 'paired', wheels: 8, wheelR: 1.8, rollers: 4, trackH: 6, sprocketFront: true, turret: { x: 0.5, w: 14, h: 6.8, front: 2.4, back: 1.8, shape: 'box', cupola: 'rear', mantlet: 'box' }, gun: { len: 9, cal: 2.1 }, exhaust: true, spareTracks: true },
  pz4f2: { L: 38, H: 8, D: 5, glacis: 3, frontLow: 0.62, rear: 2.4, susp: 'paired', wheels: 8, wheelR: 1.8, rollers: 4, trackH: 6, sprocketFront: true, turret: { x: 0.5, w: 14, h: 6.8, front: 2.4, back: 1.8, shape: 'box', cupola: 'rear', mantlet: 'box' }, gun: { len: 20, cal: 1.6, brake: 'single' }, exhaust: true, spareTracks: true },
  tiger1: { L: 44, H: 9.5, D: 6, glacis: 2.2, frontLow: 0.7, rear: 1.6, susp: 'interleaved', wheels: 8, wheelR: 3.4, rollers: 0, trackH: 7.4, sprocketFront: true, turret: { x: 0, w: 17, h: 7.6, front: 1.2, back: 3.5, shape: 'round', cupola: 'rear', mantlet: 'box' }, gun: { len: 26, cal: 1.9, brake: 'double' }, exhaust: true },
  pzjg1: { L: 30, H: 6.5, D: 4, glacis: 3, frontLow: 0.55, rear: 2, susp: 'girder', wheels: 5, wheelR: 2.2, rollers: 3, trackH: 5.6, sprocketFront: true, turret: { x: 0, w: 10, h: 6.5, front: 2.2, back: 0.5, shape: 'open', cupola: 'none', mantlet: 'shield' }, gun: { len: 14, cal: 1.3 } },
  stug3f: { L: 36, H: 6.5, D: 4.8, glacis: 3.2, frontLow: 0.6, rear: 2.2, susp: 'small', wheels: 6, wheelR: 2.4, rollers: 3, trackH: 6.2, sprocketFront: true, casemate: { x: 2, w: 22, h: 4.6, front: 4.5 }, gun: { len: 20, cal: 1.55, brake: 'single' }, exhaust: true },
  t26: { L: 30, H: 6.6, D: 4.2, glacis: 2.8, frontLow: 0.55, rear: 2.5, susp: 'paired', wheels: 8, wheelR: 1.6, rollers: 4, trackH: 5.6, sprocketFront: true, turret: { x: 1.5, w: 10.5, h: 5.6, front: 0.8, back: 2.5, shape: 'round', cupola: 'none', mantlet: 'round' }, gun: { len: 12, cal: 1.3 }, rivets: true },
  bt7: { L: 34, H: 6.6, D: 4.2, glacis: 6, frontLow: 0.35, rear: 3, susp: 'christie', wheels: 4, wheelR: 4, rollers: 0, trackH: 8, sprocketFront: false, turret: { x: 2, w: 11, h: 5.6, front: 1.6, back: 2, shape: 'cone', cupola: 'none', mantlet: 'round', bustle: 2 }, gun: { len: 12, cal: 1.3 } },
  t70: { L: 29, H: 6.4, D: 4, glacis: 5, frontLow: 0.4, rear: 2.5, susp: 'large', wheels: 5, wheelR: 2.4, rollers: 3, trackH: 5.8, sprocketFront: true, turret: { x: 0, w: 10, h: 5.6, front: 2.5, back: 1.6, shape: 'hex', cupola: 'none', mantlet: 'box' }, gun: { len: 11, cal: 1.3 } },
  t34_41: { L: 40, H: 7.6, D: 5.2, glacis: 9, frontLow: 0.25, rear: 4, susp: 'christie', wheels: 5, wheelR: 3.9, rollers: 0, trackH: 8.4, sprocketFront: false, turret: { x: 4, w: 15, h: 6.4, front: 3.5, back: 2.5, shape: 'hex', cupola: 'none', mantlet: 'cast', bustle: 2.5 }, gun: { len: 17, cal: 1.8 }, exhaust: true },
  kv1: { L: 42, H: 9.6, D: 6, glacis: 4.5, frontLow: 0.5, rear: 3, susp: 'small', wheels: 6, wheelR: 2.6, rollers: 3, trackH: 6.8, sprocketFront: false, turret: { x: 1, w: 16, h: 8.2, front: 2, back: 2.4, shape: 'box', cupola: 'none', mantlet: 'cast', bustle: 1.5 }, gun: { len: 17, cal: 1.8 } },
  m4: { L: 38, H: 9, D: 5.2, glacis: 6, frontLow: 0.45, rear: 2.5, susp: 'vvss', wheels: 6, wheelR: 2.3, rollers: 3, trackH: 6.4, sprocketFront: true, turret: { x: 1, w: 14, h: 6.8, front: 2.6, back: 3, shape: 'cast', cupola: 'center', mantlet: 'cast', bustle: 2 }, gun: { len: 15, cal: 1.7 } },
  calliope: { L: 38, H: 9, D: 5.2, glacis: 6, frontLow: 0.45, rear: 2.5, susp: 'vvss', wheels: 6, wheelR: 2.3, rollers: 3, trackH: 6.4, sprocketFront: true, turret: { x: 1, w: 14, h: 6.8, front: 2.6, back: 3, shape: 'cast', cupola: 'center', mantlet: 'cast', bustle: 2 }, gun: { len: 14, cal: 1.7 }, rack: true },
  m5: { L: 31, H: 7.6, D: 4.4, glacis: 6, frontLow: 0.4, rear: 2, susp: 'vvss', wheels: 4, wheelR: 2.4, rollers: 3, trackH: 6, sprocketFront: true, turret: { x: 0, w: 11, h: 6, front: 1.8, back: 2, shape: 'box', cupola: 'none', mantlet: 'box' }, gun: { len: 11, cal: 1.2 } },
  m10: { L: 38, H: 8.6, D: 5.2, glacis: 7, frontLow: 0.4, rear: 3, susp: 'vvss', wheels: 6, wheelR: 2.3, rollers: 3, trackH: 6.4, sprocketFront: true, turret: { x: 0.5, w: 15, h: 6, front: 2.8, back: 1.6, shape: 'open', cupola: 'none', mantlet: 'box', bustle: 3 }, gun: { len: 21, cal: 1.6 } },
  m26: { L: 44, H: 8.6, D: 6, glacis: 6, frontLow: 0.45, rear: 2.5, susp: 'small', wheels: 6, wheelR: 2.8, rollers: 5, trackH: 7, sprocketFront: false, turret: { x: 0, w: 17, h: 7.2, front: 2.6, back: 4, shape: 'cast', cupola: 'rear', mantlet: 'cast', bustle: 3.5 }, gun: { len: 26, cal: 1.9, brake: 'double' } },
  crusader: { L: 38, H: 6.4, D: 4.6, glacis: 4, frontLow: 0.5, rear: 2, susp: 'christie', wheels: 5, wheelR: 3.8, rollers: 0, trackH: 8, sprocketFront: false, turret: { x: 0, w: 13, h: 5.8, front: 3, back: 2, shape: 'hex', cupola: 'none', mantlet: 'box' }, gun: { len: 16, cal: 1.4 } },
  cromwell: { L: 37, H: 8, D: 5, glacis: 2.5, frontLow: 0.7, rear: 2, susp: 'christie', wheels: 5, wheelR: 3.8, rollers: 0, trackH: 8, sprocketFront: false, turret: { x: 0.5, w: 14, h: 6.8, front: 0.8, back: 1, shape: 'box', cupola: 'rear', mantlet: 'box' }, gun: { len: 15, cal: 1.7 } },
  churchill: { L: 44, H: 9.5, D: 5.6, glacis: 1.8, frontLow: 0.75, rear: 1.5, susp: 'churchill', wheels: 11, wheelR: 1.5, rollers: 0, trackH: 6, sprocketFront: false, turret: { x: 3, w: 14, h: 7, front: 1.2, back: 1.2, shape: 'box', cupola: 'center', mantlet: 'box' }, gun: { len: 15, cal: 1.7 }, highTrack: true },
};

/** Specs are authored loosely; normalise to real side-view proportions (length ≈ 2.2× height). */
for (const s of Object.values(TRACKED)) {
  s.H *= 0.66;
  s.D *= 0.55;
  if (s.turret) s.turret.h *= 0.8;
  if (s.casemate) s.casemate.h *= 0.85;
}

/** Hull side bottom edge: the fender line sits just over the upper track run. */
const fenderY = (s: TrackedSpec) => 1 - s.trackH + 0.5;

function paintTrackRun(g: G, s: TrackedSpec, steel: string): void {
  const L = s.L;
  const bottom = 1;
  const th = s.trackH;
  const top = bottom - th;
  const x0 = -L / 2 + 0.5;
  const x1 = L / 2 - 0.5;
  const tr = g.createLinearGradient(0, top, 0, bottom);
  tr.addColorStop(0, '#3e3d39');
  tr.addColorStop(0.5, '#262522');
  tr.addColorStop(1, '#151412');
  g.fillStyle = tr;
  g.beginPath();
  if (s.highTrack) g.roundRect(x0 - 1, top - s.H * 0.55, x1 - x0 + 2, th + s.H * 0.55, 2.2);
  else g.roundRect(x0, top, x1 - x0, th, th / 2);
  g.fill();
  // Track links.
  g.strokeStyle = 'rgba(90,88,82,0.55)';
  g.lineWidth = 0.28;
  g.beginPath();
  for (let x = x0 + 0.8; x < x1 - 0.5; x += 1.05) {
    g.moveTo(x, bottom - 0.9);
    g.lineTo(x, bottom - 0.1);
    g.moveTo(x + 0.3, top + 0.1);
    g.lineTo(x + 0.3, top + 0.7);
  }
  g.stroke();
  const cy = bottom - th / 2 + 0.4;
  const endR = th * 0.36;
  const sprX = s.sprocketFront ? x1 - endR - 0.2 : x0 + endR + 0.2;
  const idlX = s.sprocketFront ? x0 + endR + 0.4 : x1 - endR - 0.4;
  if (s.susp !== 'churchill') {
    wheel(g, sprX, cy - 0.6, endR, steel);
    g.fillStyle = '#1b1a18';
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      g.beginPath();
      g.arc(sprX + Math.cos(a) * endR, cy - 0.6 + Math.sin(a) * endR, 0.28, 0, Math.PI * 2);
      g.fill();
    }
    wheel(g, idlX, cy - 0.6, endR * 0.9, steel);
  }
  const n = s.wheels;
  const r = s.wheelR;
  const wy = bottom - r - 0.15;
  const start = x0 + th * 0.55 + r;
  const end = x1 - th * 0.55 - r;
  const step = n > 1 ? (end - start) / (n - 1) : 0;
  switch (s.susp) {
    case 'interleaved':
      // Overlapping large road wheels (Tiger I): back row first.
      for (let i = 0; i < n; i++) wheel(g, start + i * step + step * 0.5, wy - 0.25, r, tone(steel, 0.85));
      for (let i = 0; i < n; i++) wheel(g, start + i * step, wy, r, steel);
      break;
    case 'vvss':
      for (let b = 0; b < n / 2; b++) {
        const bx = start + (b * 2 + 0.5) * step;
        fillPoly(g, [bx - step * 0.55, wy - r * 0.2, bx + step * 0.55, wy - r * 0.2, bx + step * 0.35, wy - r * 1.6, bx - step * 0.35, wy - r * 1.6], metalV(g, wy - r * 1.6, wy, steel));
        wheel(g, bx - step * 0.5, wy, r, steel, 6);
        wheel(g, bx + step * 0.5, wy, r, steel, 6);
        wheel(g, bx + step * 0.3, top + 1.1, 0.9, steel);
      }
      break;
    case 'churchill':
      for (let i = 0; i < n; i++) wheel(g, x0 + 2 + i * ((x1 - x0 - 4) / (n - 1)), wy + 0.2, r, steel);
      fillPoly(g, [x0 + 1, top - s.H * 0.5, x1 - 1, top - s.H * 0.5, x1 - 1, top + 2.2, x0 + 1, top + 2.2], metalV(g, top - s.H * 0.5, top + 2.2, steel));
      for (let i = 0; i < 6; i++) {
        const mx = x0 + 4 + i * ((x1 - x0 - 8) / 5);
        fillPoly(g, [mx - 1, top + 0.2, mx + 1, top + 0.2, mx + 1, top + 1.8, mx - 1, top + 1.8], 'rgba(10,10,8,0.8)', '');
      }
      break;
    case 'girder':
      for (let i = 0; i < n; i++) wheel(g, start + i * step, wy, r, steel);
      fillPoly(g, [start - r, wy - r - 0.3, end + r, wy - r - 0.3, end + r, wy - r + 0.9, start - r, wy - r + 0.9], metalV(g, wy - r - 0.3, wy - r + 0.9, steel));
      break;
    case 'paired':
      for (let i = 0; i < n; i++) wheel(g, start + i * step, wy + 0.2, r, steel);
      for (let b = 0; b < n / 2; b++) {
        const bx = start + (b * 2 + 0.5) * step;
        fillPoly(g, [bx - step * 0.8, wy - r * 0.3, bx + step * 0.8, wy - r * 0.3, bx + step * 0.5, wy - r * 1.3, bx - step * 0.5, wy - r * 1.3], metalV(g, wy - r * 1.3, wy, steel), 'rgba(0,0,0,0.6)', 0.25);
      }
      break;
    default:
      for (let i = 0; i < n; i++) wheel(g, start + i * step, wy, r, steel);
  }
  if (s.rollers > 0 && s.susp !== 'vvss') {
    const rs = (end - start) / Math.max(1, s.rollers - 1 + 0.6);
    for (let i = 0; i < s.rollers; i++) wheel(g, start + rs * (i + 0.3), top + 1.15, 0.85, steel);
  }
}

function paintTrackedBody(s: TrackedSpec, nation: NationId, winter: boolean, seed: number): { body: Part; deckY: number } {
  const p = PAINT[nation];
  const L = s.L;
  const ext = { x0: -L / 2 - 3, y0: -s.H - s.D - 8, x1: L / 2 + 3, y1: 5 };
  const hullTop = fenderY(s);
  const yH = hullTop - s.H;
  // Painted surfaces get their own canvas so the wash and dust never stain the tracks.
  const hull = part(ext.x0, ext.y0, ext.x1, ext.y1, (g) => {
    const xr = -L / 2;
    const xf = L / 2;
    const D = s.D;
    const nose = yH + s.H * (1 - s.frontLow);
    fillPoly(g, [xr + s.rear, yH, xf - s.glacis, yH, xf, nose, xf - 0.8, hullTop + 0.6, xr + 0.6, hullTop + 0.6, xr, yH + s.H * 0.35], metalV(g, yH, hullTop, p.base));
    // Deck (lit from above) and the glacis seen from above.
    fillPoly(g, [xr + s.rear, yH, xf - s.glacis, yH, xf - s.glacis + 0.6, yH - D, xr + s.rear + 0.8, yH - D], metalV(g, yH - D, yH, tone(p.base, 1.12)));
    fillPoly(g, [xf - s.glacis, yH, xf, nose, xf + 0.2, nose - D * 0.55, xf - s.glacis + 0.6, yH - D], tone(p.base, 0.82));
    // Fender line, top edge highlight and panel seams.
    line(g, xr + 0.8, hullTop - 0.3, xf - 1.2, hullTop - 0.3, 'rgba(255,255,255,0.18)', 0.35);
    line(g, xr + s.rear + 1, yH + 0.25, xf - s.glacis - 0.5, yH + 0.25, 'rgba(255,255,255,0.28)', 0.3);
    line(g, xr + L * 0.32, yH + 0.6, xr + L * 0.32, hullTop, 'rgba(0,0,0,0.28)', 0.25);
    // Engine deck grilles.
    g.fillStyle = 'rgba(0,0,0,0.3)';
    for (let i = 0; i < 4; i++) g.fillRect(xr + s.rear + 1.2 + i * 1.6, yH - D * 0.75, 0.9, D * 0.5);
    // Driver's visor.
    const vx = xf - s.glacis * 0.55;
    fillPoly(g, [vx - 1.6, yH + 0.4, vx + 1.2, yH + 0.4, vx + 1.4, yH + 1.3, vx - 1.4, yH + 1.3], '#1c1c1a', '');
    if (s.rivets) {
      g.fillStyle = 'rgba(0,0,0,0.45)';
      for (let x = xr + 1.5; x < xf - 1; x += 1.6) {
        g.beginPath();
        g.arc(x, yH + 0.7, 0.18, 0, Math.PI * 2);
        g.arc(x, hullTop - 0.9, 0.18, 0, Math.PI * 2);
        g.fill();
      }
    }
    if (s.spareTracks) for (let i = 0; i < 3; i++) fillPoly(g, [xf - 2.6 + i * 0.7, nose - 2.2 + i * 0.4, xf - 1.6 + i * 0.7, nose - 2.6 + i * 0.4, xf - 1.2 + i * 0.7, nose - 1.1 + i * 0.4, xf - 2.2 + i * 0.7, nose - 0.7 + i * 0.4], '#2c2b27', '');
    // Pioneer tools on the fender.
    line(g, xr + L * 0.38, hullTop - 1.1, xr + L * 0.6, hullTop - 1.1, '#5d4a33', 0.45);
    line(g, xr + L * 0.6, hullTop - 1.1, xr + L * 0.64, hullTop - 1.1, '#2a2a26', 0.6);
    if (s.casemate) {
      // StuG fighting compartment.
      const c = s.casemate;
      const cx0 = c.x - c.w / 2;
      const cx1 = c.x + c.w / 2;
      const base = yH - D * 0.3;
      fillPoly(g, [cx0, base, cx0 + 0.4, base - c.h, cx1 - c.front, base - c.h, cx1 + 0.5, base - c.h * 0.35, cx1 + 1, base + 0.2, cx0, base + 0.2], metalV(g, base - c.h, base, p.base));
      fillPoly(g, [cx0 + 0.6, base - c.h, cx1 - c.front, base - c.h, cx1 - c.front + 0.8, base - c.h - D * 0.6, cx0 + 1.2, base - c.h - D * 0.6], tone(p.base, 1.18));
      fillPoly(g, [cx0 + 2, base - c.h - D * 0.3 - 0.2, cx0 + 4.6, base - c.h - D * 0.3 - 0.2, cx0 + 4.6, base - c.h - D * 0.3 - 1.2, cx0 + 2, base - c.h - D * 0.3 - 1.2], tone(p.base, 0.9));
    }
    if (winter) whitewash(g, ext.x0, ext.y0, ext.x1, ext.y1, seed);
    weathering(g, ext.x0, yH - s.D, ext.x1, hullTop + 1, winter, seed);
    // National marking on the hull side (painted after the wash, as crews did).
    if (nation === 'germany') balkenkreuz(g, xr + L * 0.27, yH + s.H * 0.45, Math.min(4.2, s.H * 0.55));
    if (nation === 'usa') usStar(g, xr + L * 0.5, yH + s.H * 0.48, s.H * 0.35);
    if (s.exhaust) {
      fillPoly(g, [xr - 1.2, yH + 1, xr + 0.3, yH + 1, xr + 0.3, yH + 3.4, xr - 1.2, yH + 3.4], '#3b2a20');
      g.fillStyle = 'rgba(30,26,22,0.6)';
      g.fillRect(xr - 1.2, yH + 1, 1.5, 0.5);
    }
  });
  const merged = part(ext.x0, ext.y0, ext.x1, ext.y1, (g) => {
    groundShadow(g, L * 1.05, 3.6, 1.6);
    paintTrackRun(g, s, '#55574f');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(canvasOf(hull), 0, 0);
  });
  hull.tex.destroy(true);
  return { body: merged, deckY: yH - s.D * 0.5 };
}

function paintTurret(s: TrackedSpec, nation: NationId, winter: boolean, seed: number): { gun: Part; muzzle: Pt } {
  const p = PAINT[nation];
  const t = s.turret!;
  const w = t.w;
  const h = t.h;
  const D = s.D * 0.9;
  const xb = -w / 2;
  const xf = w / 2;
  const gy = -h * 0.45 - 0.2;
  const bust = t.bustle ?? 0;
  const ext = { x0: xb - bust - 4, y0: -h - D - 8, x1: xf + s.gun.len + s.gun.cal * 3 + 2, y1: 2 };
  const gunPart = part(ext.x0, ext.y0, ext.x1, ext.y1, (g) => {
    if (t.mantlet !== 'shield') barrel(g, xf - 0.8, gy, s.gun.len, s.gun.cal, s.gun.brake ?? 'none');
    let side: number[];
    switch (t.shape) {
      case 'round':
        side = [xb - bust, -h + 0.8, xb - bust + 1, -h, xf - t.front, -h, xf, -h + 1.2, xf, 0, xb - bust * 0.4, 0, xb - bust, -h * 0.4];
        break;
      case 'cone':
        side = [xb - bust, -h + 0.4, xf - t.front, -h, xf, -h * 0.25, xf, 0, xb, 0, xb - bust, -h * 0.55];
        break;
      case 'hex':
        side = [xb - bust, -h + 1, xb + t.back, -h, xf - t.front, -h, xf, -h * 0.4, xf - 0.5, 0, xb + 0.4, 0, xb - bust, -h * 0.5];
        break;
      case 'cast':
        side = [xb - bust, -h * 0.55, xb - bust * 0.5, -h + 0.6, xb + t.back, -h, xf - t.front, -h, xf, -h * 0.55, xf - 0.3, 0, xb + 0.5, 0];
        break;
      case 'open':
        side = [xb - bust, -h * 0.65, xf - t.front, -h, xf, -h * 0.35, xf, 0, xb - bust, 0];
        break;
      default:
        side = [xb + t.back, -h, xf - t.front, -h, xf, -h * 0.35, xf, 0, xb, 0, xb, -h + 0.5];
    }
    // Roof (seen from above), then the side face.
    const roof = [xb + t.back * 0.5 - bust * 0.8, -h + 0.3, xf - t.front + 0.2, -h, xf - t.front + 0.9, -h - D, xb + t.back * 0.5 - bust * 0.6 + 0.8, -h - D + 0.3];
    fillPoly(g, roof, t.shape === 'open' ? 'rgba(20,20,18,0.85)' : metalV(g, -h - D, -h, tone(p.base, 1.15)));
    let sideFill: CanvasGradient;
    if (t.shape === 'cast' || t.shape === 'round') {
      sideFill = g.createLinearGradient(0, -h, 0, 0);
      sideFill.addColorStop(0, tone(p.base, 1.3));
      sideFill.addColorStop(0.35, tone(p.base, 1.05));
      sideFill.addColorStop(1, tone(p.base, 0.62));
    } else sideFill = metalV(g, -h, 0, p.base);
    fillPoly(g, side, sideFill);
    if (t.shape === 'cast') {
      const rnd = prng(seed + 9);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      for (let i = 0; i < 40; i++) g.fillRect(xb + rnd() * w, -h + rnd() * h, 0.25, 0.25);
    }
    fillPoly(g, [xb + w * 0.25, -h * 0.55, xb + w * 0.4, -h * 0.55, xb + w * 0.4, -h * 0.42, xb + w * 0.25, -h * 0.42], '#1a1a18', '');
    if (t.shape !== 'open') line(g, xb + t.back + 0.4, -h + 0.3, xf - t.front - 0.3, -h + 0.3, 'rgba(255,255,255,0.3)', 0.3);
    // Mantlet.
    if (t.mantlet === 'box') {
      fillPoly(g, [xf - 1.4, gy - s.gun.cal * 1.5, xf + 1.1, gy - s.gun.cal * 1.3, xf + 1.1, gy + s.gun.cal * 1.3, xf - 1.4, gy + s.gun.cal * 1.5], metalV(g, gy - s.gun.cal * 1.5, gy + s.gun.cal * 1.5, p.base));
    } else if (t.mantlet === 'round' || t.mantlet === 'cast') {
      const gr = g.createRadialGradient(xf - 0.2, gy - 0.8, 0.2, xf, gy, s.gun.cal * 1.6);
      gr.addColorStop(0, tone(p.base, 1.3));
      gr.addColorStop(1, tone(p.base, 0.65));
      g.fillStyle = gr;
      g.beginPath();
      g.ellipse(xf, gy, 1.5, s.gun.cal * 1.5, 0, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.lineWidth = 0.3;
      g.stroke();
    } else {
      // Gun shield of an open self-propelled mount.
      barrel(g, xf - 1.5, gy, s.gun.len + 1, s.gun.cal);
      fillPoly(g, [xb + 1, -h * 0.2, xf - t.front, -h, xf + 0.8, -h * 0.8, xf + 0.6, 0, xb + 1, 0], metalV(g, -h, 0, p.base));
    }
    // Commander's cupola or hatch.
    if (t.cupola && t.cupola !== 'none') {
      const cx = t.cupola === 'rear' ? xb + 2.2 - bust * 0.3 : 0;
      const cb = -h - D * 0.4;
      fillPoly(g, [cx - 1.8, cb, cx + 1.8, cb, cx + 1.6, cb - 1.6, cx - 1.6, cb - 1.6], metalV(g, cb - 1.6, cb, p.base));
      g.fillStyle = 'rgba(15,15,14,0.8)';
      for (let i = 0; i < 3; i++) g.fillRect(cx - 1.4 + i * 1.1, cb - 1.1, 0.5, 0.45);
      fillPoly(g, [cx - 1.7, cb - 1.6, cx + 1.7, cb - 1.6, cx + 1.3, cb - 2.2, cx - 1.3, cb - 2.2], tone(p.base, 1.2));
    } else if (t.shape !== 'open') {
      g.fillStyle = tone(p.base, 0.8);
      g.beginPath();
      g.ellipse(xb + w * 0.35, -h - D * 0.5, 1.6, 0.7, 0, 0, Math.PI * 2);
      g.fill();
    }
    if (s.rack) {
      // T34 Calliope launcher frame above the turret.
      const ry = -h - D;
      fillPoly(g, [xb - 3, ry - 6, xf + 4, ry - 6, xf + 4, ry - 1.2, xb - 3, ry - 1.2], '#3e4230');
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.lineWidth = 0.25;
      for (let i = 0; i < 8; i++) {
        g.beginPath();
        g.moveTo(xb - 3, ry - 5.6 + i * 0.6);
        g.lineTo(xf + 4, ry - 5.6 + i * 0.6);
        g.stroke();
      }
      line(g, xf, ry - 1.2, xf - 1, -h + 1, '#2a2a24', 0.6);
    }
    if (t.shape === 'open') {
      // Crew in the open fighting compartment.
      g.fillStyle = p.helmet;
      g.beginPath();
      g.ellipse(xb + w * 0.4, -h - 0.6, 1.1, 0.9, 0, 0, Math.PI * 2);
      g.ellipse(xb + w * 0.65, -h - 0.4, 1.1, 0.9, 0, 0, Math.PI * 2);
      g.fill();
    }
    if (winter) whitewash(g, ext.x0, -h - D - 3, xf + 1.2, 0.5, seed + 3);
    if (t.shape !== 'open') turretMarking(g, nation, xb + w * 0.4, -h * 0.5, h * 0.7, seed, winter);
  });
  return { gun: gunPart, muzzle: { x: xf - 0.8 + s.gun.len + brakeLength(s.gun.brake, s.gun.cal), y: gy } };
}

function paintCasemateGun(s: TrackedSpec, nation: NationId, winter: boolean, seed: number): { gun: Part; muzzle: Pt } {
  const base = PAINT[nation].base;
  const gunPart = part(-2, -3, s.gun.len + s.gun.cal * 3 + 2, 3, (g) => {
    barrel(g, 0, 0, s.gun.len, s.gun.cal, s.gun.brake ?? 'none');
    fillPoly(g, [-1.5, -1.6, 1.6, -1.3, 1.6, 1.3, -1.5, 1.6], metalV(g, -1.6, 1.6, base));
    if (winter) whitewash(g, -2, -2, 2, 2, seed);
  });
  return { gun: gunPart, muzzle: { x: s.gun.len + brakeLength(s.gun.brake, s.gun.cal), y: 0 } };
}

// ------------------------------------------------------------------ wheeled vehicles

interface WheeledSpec {
  L: number;
  H: number;
  wheels: number[]; // x positions of visible wheels
  wheelR: number;
  kind: 'car' | 'truck' | 'halftrack';
  turret?: { x: number; w: number; h: number; open?: boolean };
  gun: { len: number; cal: number; brake?: Brake };
  /** Rocket rails on the truck bed (BM-13). */
  rails?: number;
  /** Quad machine-gun mount (M45 on the M16). */
  quad?: boolean;
}

const WHEELED: Record<string, WheeledSpec> = {
  sdkfz222: { L: 30, H: 7, wheels: [-9, 9], wheelR: 3.6, kind: 'car', turret: { x: -1, w: 10, h: 3.6, open: true }, gun: { len: 9, cal: 1, brake: 'flash' } },
  ba10: { L: 32, H: 8, wheels: [-10, 4.5, 10], wheelR: 3.2, kind: 'car', turret: { x: -2, w: 10, h: 5 }, gun: { len: 10, cal: 1.2 } },
  m8: { L: 30, H: 6.8, wheels: [-9.5, 0, 9.5], wheelR: 3.3, kind: 'car', turret: { x: 0, w: 11, h: 3.8, open: true }, gun: { len: 10, cal: 1.2 } },
  daimler: { L: 28, H: 7, wheels: [-8.5, 8.5], wheelR: 3.8, kind: 'car', turret: { x: 0, w: 10, h: 4.4 }, gun: { len: 9, cal: 1.1 } },
  bm13: { L: 36, H: 7, wheels: [-11, -5, 11], wheelR: 3.2, kind: 'truck', gun: { len: 0, cal: 0 }, rails: 8 },
  m16: { L: 34, H: 6.6, wheels: [11], wheelR: 3.3, kind: 'halftrack', turret: { x: -5, w: 9, h: 4.6, open: true }, gun: { len: 10, cal: 0.6 }, quad: true },
};

function paintWheeled(s: WheeledSpec, nation: NationId, winter: boolean, seed: number): { body: Part; gun: Part; pivot: Pt; muzzle: Pt; gunAngle: number } {
  const p = PAINT[nation];
  const L = s.L;
  const groundY = 1;
  const axleY = groundY - s.wheelR;
  const bottom = axleY - s.wheelR * 0.2;
  const top = bottom - s.H;
  const body = part(-L / 2 - 3, top - 14, L / 2 + 4, 5, (g) => {
    groundShadow(g, L, 3.2, 1.4);
    const xr = -L / 2;
    const xf = L / 2;
    if (s.kind === 'halftrack') {
      const tx0 = xr + 1;
      const tx1 = xr + L * 0.55;
      g.fillStyle = '#222220';
      g.beginPath();
      g.roundRect(tx0, groundY - 5.6, tx1 - tx0, 5.6, 2.8);
      g.fill();
      for (let i = 0; i < 4; i++) wheel(g, tx0 + 2.4 + i * ((tx1 - tx0 - 4.8) / 3), groundY - 2.5, 2.2, '#585a4f');
    }
    if (s.kind === 'truck') {
      // ZiS-6 chassis: cab forward, open bed behind.
      fillPoly(g, [xr + 1, bottom, xf - 9, bottom, xf - 9, bottom - 2, xr + 1, bottom - 2], '#2b2a26');
      const cx0 = xf - 9.5;
      fillPoly(g, [cx0, bottom - 1, cx0, top - 1.5, cx0 + 4.8, top - 1.5, cx0 + 6.4, top + 2.6, xf - 0.5, top + 3.2, xf, bottom - 1], metalV(g, top - 1.5, bottom, p.base));
      fillPoly(g, [cx0 + 1, top - 0.6, cx0 + 4.3, top - 0.6, cx0 + 5.6, top + 2.2, cx0 + 1, top + 2.2], 'rgba(150,170,175,0.75)', 'rgba(0,0,0,0.6)');
      fillPoly(g, [cx0 + 6.4, top + 2.6, xf - 0.4, top + 3.2, xf - 0.4, top + 3.9, cx0 + 6.4, top + 3.3], tone(p.base, 1.2), '');
      g.fillStyle = 'rgba(0,0,0,0.35)';
      for (let i = 0; i < 3; i++) g.fillRect(cx0 + 7 + i * 1.6, top + 4.2, 0.5, 2.4);
      for (const wx of s.wheels) {
        g.fillStyle = tone(p.base, 0.7);
        g.beginPath();
        g.ellipse(wx, axleY - 0.4, s.wheelR + 0.9, s.wheelR * 0.8, 0, Math.PI, 0);
        g.fill();
      }
      fillPoly(g, [xr + 0.5, bottom - 1.5, cx0 - 0.5, bottom - 1.5, cx0 - 0.5, bottom - 4.2, xr + 0.5, bottom - 4.2], metalV(g, bottom - 4.2, bottom - 1.5, tone(p.base, 0.9)));
    } else {
      // Armoured hull with sloped plates.
      const hullPts =
        s.kind === 'halftrack'
          ? [xr, bottom, xr, top + 1, xf - 9, top + 1, xf - 7, top + 2.4, xf - 0.5, top + 3.2, xf, bottom]
          : [xr + 1.5, bottom, xr, top + s.H * 0.45, xr + 3, top, xf - 6, top, xf, top + s.H * 0.55, xf - 1.2, bottom];
      fillPoly(g, hullPts, metalV(g, top, bottom, p.base));
      fillPoly(g, [xr + 3, top, xf - 6, top, xf - 5.5, top - 2.6, xr + 3.6, top - 2.6], metalV(g, top - 2.6, top, tone(p.base, 1.15)));
      line(g, xr + 3, top + 0.3, xf - 6, top + 0.3, 'rgba(255,255,255,0.25)', 0.3);
      fillPoly(g, [xf - 5.5, top + 1, xf - 3.2, top + 1.9, xf - 3.2, top + 2.7, xf - 5.5, top + 2], '#181816', '');
      if (s.kind === 'halftrack') {
        g.fillStyle = tone(p.base, 0.7);
        g.beginPath();
        g.ellipse(s.wheels[0], axleY - 0.3, s.wheelR + 1, s.wheelR * 0.9, 0, Math.PI, 0);
        g.fill();
      }
    }
    for (const wx of s.wheels) {
      wheel(g, wx, axleY, s.wheelR, '#4a4c44');
      g.strokeStyle = 'rgba(70,68,64,0.6)';
      g.lineWidth = 0.25;
      g.beginPath();
      g.arc(wx, axleY, s.wheelR - 0.3, 0, Math.PI * 2);
      g.stroke();
    }
    if (winter) whitewash(g, xr - 1, top - 3, xf + 1, bottom + 0.5, seed);
    weathering(g, xr - 1, top - 3, xf + 1, groundY, winter, seed);
    if (nation === 'germany') balkenkreuz(g, -L * 0.1, top + s.H * 0.5, 3.4);
    if (nation === 'usa') usStar(g, -L * 0.15, top + s.H * 0.5, 2.6);
    if (nation === 'ussr' && s.kind === 'car') tacticalNumber(g, -L * 0.15, top + s.H * 0.5, 3, 10 + Math.floor(prng(seed)() * 80), winter);
  });
  if (s.rails) {
    const len = L * 0.62;
    const gunPart = part(-2, -6, len + 2, 4, (g) => {
      // Inclined launch rails with M-13 rockets.
      fillPoly(g, [0, -0.8, len, -0.8, len, 0.8, 0, 0.8], '#2f3126');
      for (let i = 0; i < s.rails!; i++) line(g, 0.5, -3.6 + i * 0.5, len - 0.5, -3.6 + i * 0.5, i % 2 ? '#3d4231' : '#5b6248', 0.35);
      for (let i = 0; i < 4; i++) {
        const y = -3.4 + i;
        fillPoly(g, [len * 0.45, y - 0.25, len - 1, y - 0.25, len - 0.3, y, len - 1, y + 0.25, len * 0.45, y + 0.25], '#6f7262', '');
      }
      fillPoly(g, [len * 0.2, 0.8, len * 0.3, 0.8, len * 0.25, 3.5, len * 0.15, 3.5], '#2a2c22', '');
      if (winter) whitewash(g, -2, -6, len + 2, 4, seed + 4);
    });
    return { body, gun: gunPart, pivot: { x: -L / 2 + 3, y: top - 1.5 }, muzzle: { x: len, y: -1.8 }, gunAngle: -0.36 };
  }
  const tu = s.turret!;
  const th = tu.h;
  const gunPart = part(-tu.w / 2 - 2, -th - 4, tu.w / 2 + s.gun.len + 4, 2, (g) => {
    const gy = -th * 0.5;
    if (s.quad) for (const dy of [-1.2, -0.4, 0.4, 1.2]) barrel(g, tu.w / 2 - 1, gy + dy - 1.8, s.gun.len, s.gun.cal, 'none', 1);
    else barrel(g, tu.w / 2 - 1, gy, s.gun.len, s.gun.cal, s.gun.brake ?? 'none');
    const pts = tu.open ? [-tu.w / 2, 0, -tu.w / 2 + 1, -th, tu.w / 2 - 1.2, -th, tu.w / 2, 0] : [-tu.w / 2, 0, -tu.w / 2 + 1.2, -th, tu.w / 2 - 2, -th, tu.w / 2, -th * 0.4, tu.w / 2, 0];
    fillPoly(g, pts, metalV(g, -th, 0, p.base));
    if (tu.open) {
      fillPoly(g, [-tu.w / 2 + 1, -th, tu.w / 2 - 1.2, -th, tu.w / 2 - 1.6, -th - 1.6, -tu.w / 2 + 1.6, -th - 1.6], 'rgba(20,20,18,0.85)');
      g.fillStyle = p.helmet;
      g.beginPath();
      g.ellipse(-1.5, -th - 0.8, 1.1, 0.9, 0, 0, Math.PI * 2);
      g.ellipse(1.2, -th - 0.6, 1.1, 0.9, 0, 0, Math.PI * 2);
      g.fill();
    } else {
      fillPoly(g, [-tu.w / 2 + 1.2, -th, tu.w / 2 - 2, -th, tu.w / 2 - 2.2, -th - 2, -tu.w / 2 + 1.6, -th - 2], tone(p.base, 1.15));
    }
    if (winter) whitewash(g, -tu.w / 2 - 1, -th - 3, tu.w / 2 + 0.5, 0.5, seed + 2);
  });
  return { body, gun: gunPart, pivot: { x: tu.x, y: top - 1.2 }, muzzle: { x: tu.w / 2 - 1 + s.gun.len + brakeLength(s.gun.brake, s.gun.cal), y: -th * 0.5 }, gunAngle: s.quad ? -0.5 : 0 };
}

// ------------------------------------------------------------------ figures

type Pose = 'stand' | 'aim' | 'kneel' | 'prone' | 'advance' | 'crew';

function helmet(g: G, style: Paint['helmetStyle'], x: number, y: number, s: number, color: string): void {
  const gr = g.createLinearGradient(x - s, y - s, x + s, y + s);
  gr.addColorStop(0, tone(color, 1.35));
  gr.addColorStop(1, tone(color, 0.7));
  g.fillStyle = gr;
  g.strokeStyle = 'rgba(0,0,0,0.7)';
  g.lineWidth = 0.15;
  g.beginPath();
  switch (style) {
    case 'm35':
      // German Stahlhelm: deep dome, flared skirt over the neck.
      g.moveTo(x - s * 1.05, y + s * 0.25);
      g.quadraticCurveTo(x - s * 1.1, y - s * 1.05, x + s * 0.1, y - s * 1.05);
      g.quadraticCurveTo(x + s * 1.05, y - s * 0.9, x + s * 0.95, y + s * 0.05);
      g.lineTo(x + s * 1.2, y + s * 0.3);
      g.lineTo(x - s * 1.3, y + s * 0.45);
      break;
    case 'ssh40':
      // Soviet SSh-40: high rounded dome, short brim.
      g.moveTo(x - s * 1.05, y + s * 0.3);
      g.quadraticCurveTo(x - s * 1.05, y - s * 1.2, x, y - s * 1.15);
      g.quadraticCurveTo(x + s * 1.05, y - s * 1.2, x + s * 1.05, y + s * 0.3);
      g.lineTo(x + s * 1.25, y + s * 0.38);
      g.lineTo(x - s * 1.2, y + s * 0.38);
      break;
    case 'm1':
      g.moveTo(x - s * 1.15, y + s * 0.35);
      g.quadraticCurveTo(x - s * 1.05, y - s * 1.1, x, y - s * 1.1);
      g.quadraticCurveTo(x + s * 1.05, y - s * 1.1, x + s * 1.15, y + s * 0.35);
      break;
    case 'brodie':
      // British Mk II: shallow dome, wide flat brim.
      g.moveTo(x - s * 1.6, y + s * 0.1);
      g.lineTo(x - s * 0.8, y - s * 0.1);
      g.quadraticCurveTo(x, y - s * 1.1, x + s * 0.8, y - s * 0.1);
      g.lineTo(x + s * 1.6, y + s * 0.1);
      g.lineTo(x + s * 1.3, y + s * 0.3);
      g.lineTo(x - s * 1.3, y + s * 0.3);
      break;
    case 'dutch':
      // Romanian M1938 (Dutch pattern): rounded dome, narrow all-round brim.
      g.moveTo(x - s * 1.25, y + s * 0.3);
      g.quadraticCurveTo(x - s * 1.0, y - s * 1.15, x, y - s * 1.1);
      g.quadraticCurveTo(x + s * 1.0, y - s * 1.15, x + s * 1.25, y + s * 0.3);
      g.lineTo(x + s * 1.35, y + s * 0.42);
      g.lineTo(x - s * 1.35, y + s * 0.42);
      break;
  }
  g.closePath();
  g.fill();
  g.stroke();
}

function figure(g: G, x: number, y: number, pose: Pose, p: Paint, cloth: string, clothDark: string, flamer = false): void {
  const skin = '#d0a785';
  const bodyGrad = (x0: number, x1: number) => {
    const gr = g.createLinearGradient(x0, 0, x1, 0);
    gr.addColorStop(0, tone(cloth, 1.18));
    gr.addColorStop(1, clothDark);
    return gr;
  };
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath();
  g.ellipse(x + 0.6, y + 0.2, pose === 'prone' ? 4 : 2.2, 0.7, 0, 0, Math.PI * 2);
  g.fill();
  const rifle = (x0: number, y0: number, x1: number, y1: number) => {
    line(g, x0, y0, x1, y1, '#1d1b18', 0.42);
    line(g, x0, y0, x0 + (x1 - x0) * 0.28, y0 + (y1 - y0) * 0.28, '#6b4a2c', 0.62);
  };
  if (pose === 'prone') {
    // Machine-gunner lying behind an MG 34 / DP-28 / Bren.
    fillPoly(g, [x - 4.5, y - 0.4, x + 1.5, y - 1.4, x + 2.2, y - 0.2, x - 4.5, y + 0.4], bodyGrad(x - 4.5, x + 2), 'rgba(0,0,0,0.6)', 0.15);
    fillPoly(g, [x - 6, y + 0.1, x - 4.4, y - 0.5, x - 4.4, y + 0.4, x - 6, y + 0.5], p.boots, '');
    g.fillStyle = skin;
    g.beginPath();
    g.arc(x + 2.7, y - 1.5, 0.85, 0, Math.PI * 2);
    g.fill();
    helmet(g, p.helmetStyle, x + 2.6, y - 1.9, 1.05, p.helmet);
    line(g, x + 1.6, y - 1.0, x + 7.2, y - 1.3, '#1b1a17', 0.55);
    line(g, x + 5.6, y - 1.2, x + 5.2, y + 0.3, '#1b1a17', 0.25);
    line(g, x + 5.9, y - 1.2, x + 6.4, y + 0.3, '#1b1a17', 0.25);
    if (p.helmetStyle === 'ssh40') {
      // DP-28 pan magazine.
      g.fillStyle = '#26241f';
      g.beginPath();
      g.ellipse(x + 4, y - 1.9, 1.1, 0.35, 0, 0, Math.PI * 2);
      g.fill();
    }
    return;
  }
  const kneel = pose === 'kneel' || pose === 'crew';
  const hipY = y - (kneel ? 2.4 : 4.4);
  const lean = pose === 'advance' ? 1.1 : pose === 'aim' ? 0.4 : 0;
  const shY = hipY - 4.2;
  if (kneel) {
    fillPoly(g, [x - 1.2, hipY, x + 0.5, hipY, x + 2.6, y - 0.8, x + 2.4, y, x + 0.8, y, x + 1.2, y - 0.9], clothDark, 'rgba(0,0,0,0.5)', 0.12);
    fillPoly(g, [x - 1.3, hipY, x + 0.2, hipY + 0.3, x - 1.1, y, x - 2.9, y, x - 2.9, y - 0.6, x - 1.8, y - 0.6], cloth, 'rgba(0,0,0,0.5)', 0.12);
    fillPoly(g, [x + 1.5, y - 0.9, x + 2.7, y - 0.9, x + 2.8, y, x + 1.4, y], p.boots, '');
  } else {
    const st = pose === 'advance' ? 1.4 : 0.6;
    fillPoly(g, [x - 1.3, hipY, x - 0.1, hipY, x - 0.3 - st, y - 1.5, x - 0.6 - st, y, x - 1.6 - st, y, x - 1.5 - st * 0.6, y - 1.5], clothDark, 'rgba(0,0,0,0.5)', 0.12);
    fillPoly(g, [x - 0.4, hipY, x + 1.1, hipY, x + 0.9 + st, y - 1.5, x + 1.2 + st, y, x + 0.1 + st, y, x - 0.1 + st * 0.6, y - 1.5], cloth, 'rgba(0,0,0,0.5)', 0.12);
    fillPoly(g, [x - 1.7 - st, y - 1.6, x - 0.5 - st, y - 1.6, x - 0.4 - st, y, x - 1.8 - st, y], p.boots, '');
    fillPoly(g, [x + 0.1 + st, y - 1.6, x + 1.2 + st, y - 1.6, x + 1.4 + st, y, x + st, y], p.boots, '');
  }
  // Torso with belt and webbing.
  fillPoly(g, [x - 1.5 + lean, shY, x + 1.4 + lean, shY, x + 1.4, hipY + 0.6, x - 1.6, hipY + 0.6], bodyGrad(x - 1.6, x + 1.5), 'rgba(0,0,0,0.6)', 0.15);
  line(g, x - 1.55, hipY - 0.2, x + 1.4, hipY - 0.2, '#211d18', 0.4);
  line(g, x - 1.1 + lean, shY + 0.2, x + 0.8, hipY - 0.2, 'rgba(30,26,20,0.55)', 0.25);
  if (flamer) {
    // Flammenwerfer 35 / ROKS-2 fuel tanks.
    fillPoly(g, [x - 3.1 + lean, shY + 0.2, x - 1.5 + lean, shY + 0.2, x - 1.5, hipY + 0.2, x - 3.1, hipY + 0.2], '#3a3d34', 'rgba(0,0,0,0.6)', 0.15);
  } else {
    fillPoly(g, [x - 2.3 + lean, shY + 0.6, x - 1.4 + lean, shY + 0.4, x - 1.4, shY + 2.6, x - 2.3, shY + 2.6], tone(clothDark, 0.85), '');
  }
  const hx = x + lean + 0.1;
  const hy = shY - 1.1;
  g.fillStyle = skin;
  g.beginPath();
  g.arc(hx + 0.2, hy, 0.95, 0, Math.PI * 2);
  g.fill();
  helmet(g, p.helmetStyle, hx, hy - 0.45, 1.12, p.helmet);
  const armY = shY + 0.9;
  if (flamer) {
    line(g, x + 0.4 + lean, armY, x + 2.6 + lean, armY + 1.2, cloth, 0.85);
    line(g, x + 1.4 + lean, armY + 1.4, x + 6.2 + lean, armY + 0.6, '#262420', 0.5);
  } else if (pose === 'aim' || pose === 'kneel') {
    rifle(x + 0.2 + lean, armY - 0.2, x + 7.2 + lean, armY - 0.9);
    line(g, x + 0.6 + lean, armY, x + 2.2 + lean, armY - 0.2, cloth, 0.85);
    line(g, x + 0.2 + lean, armY + 0.4, x + 3.8 + lean, armY - 0.4, clothDark, 0.8);
  } else if (pose === 'crew') {
    line(g, x + 0.4, armY, x + 2.8, armY + 1.4, cloth, 0.85);
  } else {
    rifle(x - 1.2 + lean, armY + 2.4, x + 4.4 + lean, armY - 3);
    line(g, x + 0.4 + lean, armY, x + 1.6 + lean, armY + 0.8, cloth, 0.85);
  }
}

function paintSquad(nation: NationId, winter: boolean, engineer: boolean, seed: number): Part {
  const p = PAINT[nation];
  const wc = winter ? WINTER_CLOTH[nation] : undefined;
  const rnd = prng(seed);
  return part(-20, -16, 22, 4, (g) => {
    const slots: { x: number; y: number; pose: Pose; flamer?: boolean }[] = [
      { x: -12, y: -3.5, pose: 'advance' },
      { x: 4, y: -4.5, pose: engineer ? 'stand' : 'aim', flamer: engineer },
      { x: -4, y: 0.5, pose: 'kneel' },
      { x: 10, y: 0.8, pose: 'prone' },
      { x: 13, y: -3.8, pose: 'stand' },
      { x: -15, y: 1.2, pose: 'kneel' },
    ];
    slots.sort((a, b) => a.y - b.y);
    for (const sl of slots) {
      // Winter 1942: not every Soviet rifleman had a snow smock.
      const c = nation === 'ussr' && winter && rnd() < 0.4 ? { cloth: '#6f6a48', clothDark: '#4e4a33' } : wc;
      figure(g, sl.x + (rnd() - 0.5), sl.y, sl.pose, p, c?.cloth ?? p.cloth, c?.clothDark ?? p.clothDark, sl.flamer);
    }
    if (engineer) {
      for (let i = 0; i < 4; i++) {
        const gr = g.createLinearGradient(0, 0.5, 0, 2.6);
        gr.addColorStop(0, winter ? '#e5e7e5' : '#bba878');
        gr.addColorStop(1, winter ? '#a7aca9' : '#7d6d48');
        g.fillStyle = gr;
        g.beginPath();
        g.ellipse(-6 + i * 3, 2.2, 1.8, 0.9, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
  });
}

// ------------------------------------------------------------------ towed guns

interface GunSpec {
  kind: 'at' | 'howitzer' | 'flak' | 'rocket';
  wheelR: number;
  barrel: number;
  cal: number;
  brake?: Brake;
  shield?: boolean;
  trail: number;
  angle: number;
  /** Multiple tubes (Nebelwerfer, Land Mattress). */
  tubes?: number;
  platform?: 'cross' | 'quad' | 'round' | 'tri';
  spokes?: number;
}

const GUNS: Record<string, GunSpec> = {
  pak36: { kind: 'at', wheelR: 2.6, barrel: 11, cal: 0.9, shield: true, trail: 12, angle: -0.03 },
  pak40: { kind: 'at', wheelR: 3.0, barrel: 17, cal: 1.25, brake: 'double', shield: true, trail: 15, angle: -0.03 },
  gun45: { kind: 'at', wheelR: 2.8, barrel: 13, cal: 1.0, shield: true, trail: 13, angle: -0.03, spokes: 8 },
  zis3: { kind: 'at', wheelR: 3.2, barrel: 18, cal: 1.4, brake: 'single', shield: true, trail: 15, angle: -0.04 },
  gun57: { kind: 'at', wheelR: 3.0, barrel: 16, cal: 1.15, shield: true, trail: 14, angle: -0.03 },
  schneider47: { kind: 'at', wheelR: 2.8, barrel: 13, cal: 1.05, shield: true, trail: 13, angle: -0.03 },
  lefh18: { kind: 'howitzer', wheelR: 4.2, barrel: 15, cal: 1.9, shield: true, trail: 18, angle: -0.42 },
  sfh18: { kind: 'howitzer', wheelR: 4.8, barrel: 20, cal: 2.4, shield: false, trail: 21, angle: -0.48 },
  m30: { kind: 'howitzer', wheelR: 4.2, barrel: 15, cal: 2.0, shield: true, trail: 18, angle: -0.46 },
  ml20: { kind: 'howitzer', wheelR: 4.6, barrel: 23, cal: 2.4, brake: 'single', shield: true, trail: 21, angle: -0.4 },
  m2a1: { kind: 'howitzer', wheelR: 4.0, barrel: 15, cal: 1.9, shield: true, trail: 18, angle: -0.42 },
  pdr25: { kind: 'howitzer', wheelR: 4.2, barrel: 14, cal: 1.7, brake: 'single', shield: true, trail: 15, angle: -0.38, platform: 'round' },
  skoda100: { kind: 'howitzer', wheelR: 4.4, barrel: 13, cal: 2.0, shield: true, trail: 16, angle: -0.44, spokes: 12 },
  flak36: { kind: 'flak', wheelR: 0, barrel: 24, cal: 1.6, shield: false, trail: 0, angle: -0.62, platform: 'cross' },
  flak38: { kind: 'flak', wheelR: 0, barrel: 12, cal: 0.7, brake: 'flash', shield: true, trail: 0, angle: -0.8, platform: 'tri' },
  aa61k: { kind: 'flak', wheelR: 2.4, barrel: 14, cal: 0.9, brake: 'flash', shield: false, trail: 0, angle: -0.85, platform: 'quad' },
  bofors: { kind: 'flak', wheelR: 2.4, barrel: 14, cal: 0.9, brake: 'flash', shield: false, trail: 0, angle: -0.85, platform: 'quad' },
  nebelwerfer: { kind: 'rocket', wheelR: 2.8, barrel: 10, cal: 1.4, trail: 10, angle: -0.5, tubes: 6 },
  mattress: { kind: 'rocket', wheelR: 2.8, barrel: 9, cal: 4.2, trail: 11, angle: -0.6, tubes: 32 },
};

function paintTowed(s: GunSpec, nation: NationId, winter: boolean, seed: number): { body: Part; gun: Part; front: Part; pivot: Pt; muzzle: Pt; gunAngle: number; big: boolean } {
  const p = PAINT[nation];
  const gunColor = winter ? '#cfd2cc' : p.base;
  const wc = winter ? WINTER_CLOTH[nation] : undefined;
  const cloth = wc?.cloth ?? p.cloth;
  const clothDark = wc?.clothDark ?? p.clothDark;
  const axleY = 1 - Math.max(1.2, s.wheelR);
  const raised = !!s.platform && s.platform !== 'round';
  const body = part(-26, -20, 18, 5, (g) => {
    groundShadow(g, 30, 3, -2);
    if (raised) {
      // Firing platform / outriggers and pedestal.
      fillPoly(g, [-12, 0.5, 12, 0.5, 10, -1, -10, -1], metalV(g, -1, 0.5, gunColor));
      if (s.platform === 'cross') {
        fillPoly(g, [-2, 1.6, 2, 1.6, 1.5, -2, -1.5, -2], metalV(g, -2, 1.6, gunColor));
        for (const fx of [-11.5, 11.5]) fillPoly(g, [fx - 1, 1.2, fx + 1, 1.2, fx + 0.8, 0, fx - 0.8, 0], '#2a2a26', '');
      }
      if (s.platform === 'quad') {
        wheel(g, -8, 1 - s.wheelR, s.wheelR, '#4a4c44');
        wheel(g, 8, 1 - s.wheelR, s.wheelR, '#4a4c44');
      }
      fillPoly(g, [-3, -1, 3, -1, 2.2, -5, -2.2, -5], metalV(g, -5, -1, gunColor));
    } else {
      // Split trail running back to the spade.
      fillPoly(g, [-1, axleY - 0.6, -s.trail, 0.2, -s.trail - 0.8, 1, -s.trail + 0.6, 1.2, -1, axleY + 0.9], metalV(g, axleY, 1.2, tone(gunColor, 0.85)));
      fillPoly(g, [-0.5, axleY - 0.3, -s.trail * 0.86, -0.8, -s.trail * 0.86 - 0.4, 0, 0, axleY + 0.6], metalV(g, axleY, 0.5, gunColor));
      fillPoly(g, [-s.trail - 1.4, 0.2, -s.trail + 0.2, 0.2, -s.trail + 0.6, 1.4, -s.trail - 1.2, 1.4], '#262622', '');
      if (s.platform === 'round') {
        g.fillStyle = 'rgba(30,28,24,0.8)';
        g.beginPath();
        g.ellipse(0, 1, 5, 1.2, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
    const crew: [number, number, Pose][] = s.kind === 'flak' ? [[-9, 1.6, 'crew'], [7, 1.8, 'stand']] : [[-s.trail * 0.55, 1.6, 'crew'], [-s.trail * 0.95, 0.8, 'stand'], [6.5, 1.8, 'kneel']];
    for (const [cx, cy, pose] of crew) figure(g, cx, cy, pose, p, cloth, clothDark);
    if (winter && !raised) {
      g.fillStyle = 'rgba(240,242,240,0.7)';
      g.fillRect(-s.trail * 0.8, -0.9, s.trail * 0.6, 0.35);
    }
  });
  const L = s.barrel;
  const gun = part(-8, -9, L + 6, 8, (g) => {
    if (s.tubes && s.tubes > 10) {
      // Land Mattress: box of 32 rocket tubes.
      fillPoly(g, [-1, -s.cal / 2, L, -s.cal / 2, L, s.cal / 2, -1, s.cal / 2], metalV(g, -s.cal / 2, s.cal / 2, gunColor));
      g.fillStyle = '#121210';
      for (let r = 0; r < 4; r++) {
        g.beginPath();
        g.arc(L - 0.3, -s.cal / 2 + 0.6 + r, 0.32, 0, Math.PI * 2);
        g.fill();
      }
      line(g, 0, -s.cal / 4, L, -s.cal / 4, 'rgba(0,0,0,0.4)', 0.2);
      line(g, 0, s.cal / 4, L, s.cal / 4, 'rgba(0,0,0,0.4)', 0.2);
    } else if (s.tubes) {
      // Nebelwerfer 41: six tubes in a hexagonal cluster.
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 2; j++) {
          const y = -1.6 + i * 1.1 + j * 0.3;
          const gr = g.createLinearGradient(0, y - 0.55, 0, y + 0.55);
          gr.addColorStop(0, tone(gunColor, 1.3));
          gr.addColorStop(1, tone(gunColor, 0.6));
          fillPoly(g, [0, y - 0.55, L, y - 0.55, L, y + 0.55, 0, y + 0.55], gr, 'rgba(0,0,0,0.7)', 0.12);
        }
    } else {
      // Cradle / recoil mechanism, then the tube.
      fillPoly(g, [-3.5, -s.cal * 0.9, L * 0.35, -s.cal * 0.75, L * 0.35, s.cal * 0.6, -3.5, s.cal * 0.8], metalV(g, -s.cal, s.cal, tone(gunColor, 0.9)));
      barrel(g, -1, -s.cal * 0.15, L, s.cal, s.brake ?? 'none', 0.9);
      if (s.kind === 'howitzer') fillPoly(g, [-3.5, s.cal * 0.6, L * 0.25, s.cal * 0.6, L * 0.25, s.cal * 1.5, -3.5, s.cal * 1.5], '#30312c', '');
    }
    if (winter) whitewash(g, -4, -3, L, 3, seed);
  });
  // Shield and wheel are drawn above the barrel and stay put while it recoils.
  const front = part(-6, -12, 6, 5, (g) => {
    if (s.wheelR > 0 && s.platform !== 'quad') wheel(g, 0, axleY, s.wheelR, '#4b4d45', s.spokes ?? 0);
    if (s.shield) {
      const sh = s.kind === 'howitzer' ? 8 : 7;
      const base = raised ? -4 : axleY;
      const gr = g.createLinearGradient(-2, 0, 2.5, 0);
      gr.addColorStop(0, tone(gunColor, 1.25));
      gr.addColorStop(1, tone(gunColor, 0.65));
      fillPoly(g, [-1.6, base - 1.2, 1.8, base - 1.6, 2.6, base - sh, 0.4, base - sh - 0.6, -1.2, base - sh + 0.6], gr);
      if (winter) whitewash(g, -2, base - sh - 1, 3, base, seed + 7);
    }
  });
  const pivotY = raised ? -5 : axleY - 2.2;
  const muzzleX = s.tubes ? L : L - 1 + brakeLength(s.brake, s.cal);
  return { body, gun, front, pivot: { x: 0.5, y: pivotY }, muzzle: { x: muzzleX, y: s.tubes ? 0 : -s.cal * 0.15 }, gunAngle: s.angle, big: s.cal >= 2.2 };
}

// ------------------------------------------------------------------ ships

function paintShip(big: boolean, nation: NationId): { body: Part; gun: Part; pivot: Pt; muzzle: Pt; gunAngle: number } {
  const s = big ? 1.45 : 1;
  const grey = nation === 'germany' ? '#8a9096' : nation === 'ussr' ? '#7f8a86' : nation === 'usa' ? '#6f7d8c' : '#8c9196';
  const L = 58 * s;
  const body = part(-L / 2 - 4, -26 * s, L / 2 + 6, 6, (g) => {
    // Wake and bow wave.
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.beginPath();
    g.ellipse(0, 1.5, L * 0.55, 3.2 * s, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.beginPath();
    g.ellipse(L / 2 - 2, 0.8, 4 * s, 1.4 * s, 0, 0, Math.PI * 2);
    g.fill();
    fillPoly(g, [-L / 2, -5 * s, -L / 2 + 2, 0.8, L / 2 - 6 * s, 0.8, L / 2 + 2, -6.4 * s, L / 2 - 2, -6 * s, -L / 2 + 6, -4.4 * s], metalV(g, -6.4 * s, 0.8, grey));
    line(g, -L / 2 + 2, 0.3, L / 2 - 6 * s, 0.3, '#3a2e2a', 0.6);
    fillPoly(g, [-L / 2 + 1, -5 * s, L / 2 - 2, -6 * s, L / 2 - 3, -7.4 * s, -L / 2 + 2, -6.2 * s], tone(grey, 1.15));
    fillPoly(g, [-6 * s, -7 * s, 10 * s, -7.2 * s, 9 * s, -13 * s, -4 * s, -13 * s], metalV(g, -13 * s, -7 * s, grey));
    fillPoly(g, [2 * s, -13 * s, 9 * s, -13 * s, 8 * s, -17 * s, 3 * s, -17 * s], metalV(g, -17 * s, -13 * s, tone(grey, 1.05)));
    g.fillStyle = 'rgba(20,24,28,0.8)';
    g.fillRect(3.5 * s, -16 * s, 4 * s, 0.8 * s);
    for (const fx of big ? [-3 * s] : [-3 * s, -10 * s]) fillPoly(g, [fx - 2 * s, -7 * s, fx + 2 * s, -7 * s, fx + 1.6 * s, -16 * s, fx - 2.4 * s, -16 * s], metalV(g, -16 * s, -7 * s, tone(grey, 0.85)));
    line(g, 5 * s, -17 * s, 5 * s, -24 * s, '#3a3f44', 0.5 * s);
    line(g, 3 * s, -21 * s, 7 * s, -21 * s, '#3a3f44', 0.35 * s);
    for (const tx of big ? [-18 * s, -12 * s] : [-20 * s]) {
      fillPoly(g, [tx - 3 * s, -6.4 * s, tx + 3 * s, -6.4 * s, tx + 2.4 * s, -9 * s, tx - 2.6 * s, -9 * s], metalV(g, -9 * s, -6.4 * s, grey));
      fillPoly(g, [tx - 3 * s, -8.2 * s, tx - 9 * s, -8.0 * s, tx - 9 * s, -7.4 * s, tx - 3 * s, -7.4 * s], '#2f3236', '');
    }
    g.fillStyle = 'rgba(20,20,22,0.7)';
    for (let x = -L / 2 + 6; x < L / 2 - 8; x += 2.2) {
      g.beginPath();
      g.arc(x, -3 * s, 0.25, 0, Math.PI * 2);
      g.fill();
    }
  });
  const gun = part(-4 * s, -4 * s, 18 * s, 3 * s, (g) => {
    barrel(g, 1 * s, -1.2 * s, 12 * s, 0.8 * s);
    if (big) barrel(g, 1 * s, 0.2 * s, 12 * s, 0.8 * s);
    fillPoly(g, [-3.2 * s, 1.2 * s, 3.6 * s, 1.2 * s, 3 * s, -2.2 * s, -2.6 * s, -2.2 * s], metalV(g, -2.2 * s, 1.2 * s, grey));
  });
  return { body, gun, pivot: { x: 16 * s, y: -7.4 * s }, muzzle: { x: 13 * s, y: -1.2 * s }, gunAngle: big ? -0.12 : 0 };
}

// ------------------------------------------------------------------ assembly

interface Recipe {
  body: Part;
  gun: Part;
  front?: Part;
  pivot: Pt;
  muzzle: Pt;
  gunAngle: number;
  big: boolean;
}

const cache = new Map<string, Recipe>();

function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function recipe(nation: NationId, model: string, season: Season): Recipe {
  const winter = season === 'winter';
  const key = `${model}:${nation}:${winter ? 'w' : 's'}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const seed = seedOf(key);
  let out: Recipe;
  const tk = TRACKED[model];
  const wh = WHEELED[model];
  const gs = GUNS[model];
  if (tk) {
    const { body, deckY } = paintTrackedBody(tk, nation, winter, seed);
    if (tk.casemate) {
      const c = tk.casemate;
      const gp = paintCasemateGun(tk, nation, winter, seed);
      const base = fenderY(tk) - tk.H - tk.D * 0.3;
      out = { body, gun: gp.gun, pivot: { x: c.x + c.w / 2 - c.front + 1.6, y: base - c.h * 0.42 }, muzzle: gp.muzzle, gunAngle: 0, big: false };
    } else {
      const tp = paintTurret(tk, nation, winter, seed);
      out = { body, gun: tp.gun, pivot: { x: tk.turret!.x, y: deckY + 0.6 }, muzzle: tp.muzzle, gunAngle: 0, big: tk.L >= 42 };
    }
  } else if (wh) {
    out = { ...paintWheeled(wh, nation, winter, seed), big: false };
  } else if (gs) {
    out = paintTowed(gs, nation, winter, seed);
  } else if (model.startsWith('bb_') || model.startsWith('dd_')) {
    out = { ...paintShip(model.startsWith('bb_'), nation), big: model.startsWith('bb_') };
  } else {
    // Infantry and engineers (inf_*, eng_*).
    const body = paintSquad(nation, winter, model.startsWith('eng'), seed);
    out = { body, gun: part(0, 0, 1, 1, () => undefined), pivot: { x: 14, y: -10 }, muzzle: { x: 2, y: 0 }, gunAngle: 0, big: false };
  }
  cache.set(key, out);
  return out;
}

export function buildUnitSprite(type: UnitTypeDef, opts: { season: Season; model?: string }): UnitSprite {
  const r = recipe(type.nation, opts.model ?? type.model, opts.season);
  const root = new Container();
  const body = new Container();
  const gun = new Container();
  gun.addChild(partSprite(r.gun));
  gun.position.set(r.pivot.x, r.pivot.y);
  gun.rotation = r.gunAngle;
  body.addChild(partSprite(r.body), gun);
  if (r.front) body.addChild(partSprite(r.front));
  root.addChild(body);
  root.scale.set(type.category === 'naval' ? 0.85 : 1.2);
  return { root, body, gun, muzzle: { x: r.muzzle.x, y: r.muzzle.y }, gunAngle: r.gunAngle, big: r.big };
}

/** Ring under each unit marking its side (tinted by nation). */
export function unitBasePlate(nation: NationId, faction: 'axis' | 'allies'): Graphics {
  return new Graphics()
    .ellipse(0, 2, 26, 8.5)
    .fill({ color: NATION_COLORS[nation].plate, alpha: 0.22 })
    .stroke({ width: 1.6, color: faction === 'axis' ? 0xa9b9cc : 0xe0645a, alpha: 0.85 });
}
