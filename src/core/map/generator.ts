/**
 * Procedural map generator for authoring scenarios. Designers place the key
 * points (cities, rivers, coastline) and the generator fills in terrain detail,
 * elevation and the road network. Output is the compact glyph grid stored in
 * scenario JSON, so maps stay hand-editable after generation.
 *
 * Self-contained (no runtime imports) so Node can run it directly from scripts/.
 */

export interface GenSettlement {
  col: number;
  row: number;
  name: string;
  kind: 'city' | 'factory' | 'fortification';
  owner: 'a' | 'l' | '.';
  objective?: boolean;
}

export interface GenParams {
  seed: number;
  width: number;
  height: number;
  /** Sea along an edge, `depth` tiles deep (with noise). */
  sea?: { edge: 'north' | 'south' | 'west' | 'east'; depth: number; wobble?: number };
  /** Inland lakes as [col, row, radius] (water tiles, no beach). */
  lakes?: [number, number, number][];
  /** Rivers as polylines of offset [col,row] control points. */
  rivers?: [number, number][][];
  settlements: GenSettlement[];
  /** Pairs of settlement indices to connect with roads. */
  roads: [number, number][];
  forest?: number; // 0..1 density
  hills?: number; // 0..1
  marsh?: number; // 0..1
  /** Rectangles of mountains [c0,r0,c1,r1]. */
  mountains?: [number, number, number, number][];
  /** Owner by column boundary: tiles with col < split are axis-owned territory (only matters for capturables). */
}

export interface GenOutput {
  rows: string[];
  elevation: string[];
  owners: string[];
  names: { col: number; row: number; name: string }[];
  objectives: { col: number; row: number }[];
}

// ---------- tiny deterministic noise ----------
function hash(x: number, y: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + s * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function smooth(t: number) {
  return t * t * (3 - 2 * t);
}
function valueNoise(x: number, y: number, s: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = smooth(x - xi);
  const yf = smooth(y - yi);
  const a = hash(xi, yi, s);
  const b = hash(xi + 1, yi, s);
  const c = hash(xi, yi + 1, s);
  const d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}
function fbm(x: number, y: number, s: number, oct = 4): number {
  let amp = 0.5;
  let f = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * valueNoise(x * f, y * f, s + i * 17);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

// ---------- hex helpers (odd-r offset) ----------
const toAxial = (c: number, r: number) => ({ q: c - (r - (r & 1)) / 2, r });
const toOffset = (q: number, r: number) => ({ c: q + (r - (r & 1)) / 2, r });
const DIRS = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];
function axialRound(fq: number, fr: number) {
  const fs = -fq - fr;
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return { q, r };
}
function axialDist(a: { q: number; r: number }, b: { q: number; r: number }) {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}
function lineOffsets(c0: number, r0: number, c1: number, r1: number): { c: number; r: number }[] {
  const a = toAxial(c0, r0);
  const b = toAxial(c1, r1);
  const n = axialDist(a, b);
  const out: { c: number; r: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const t = n === 0 ? 0 : i / n;
    const p = axialRound(a.q + (b.q - a.q) * t + 1e-6, a.r + (b.r - a.r) * t + 1e-6);
    out.push(toOffset(p.q, p.r));
  }
  return out;
}

export function generateMap(p: GenParams): GenOutput {
  const W = p.width;
  const H = p.height;
  const T: string[][] = Array.from({ length: H }, () => Array(W).fill('.'));
  const E: number[][] = Array.from({ length: H }, () => Array(W).fill(0));
  const O: string[][] = Array.from({ length: H }, () => Array(W).fill('.'));
  const inB = (c: number, r: number) => c >= 0 && r >= 0 && c < W && r < H;

  // 1) Elevation & base vegetation.
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const x = c + (r & 1) * 0.5;
      const e = fbm(x / 7, r / 7, p.seed);
      const m = fbm(x / 5, r / 5, p.seed + 101);
      const hillT = 0.7 - (p.hills ?? 0.3) * 0.25;
      if (e > hillT + 0.12) {
        T[r][c] = 'h';
        E[r][c] = 2;
      } else if (e > hillT) {
        T[r][c] = 'h';
        E[r][c] = 1;
      } else {
        T[r][c] = m > 0.55 ? ',' : '.';
      }
      if (T[r][c] !== 'h' && m > 1 - (p.forest ?? 0.3) * 0.6) T[r][c] = 'f';
      if (T[r][c] === 'h' && E[r][c] === 1 && m > 0.62) T[r][c] = 'f'; // wooded hills keep elevation 1
      if (T[r][c] !== 'h' && T[r][c] !== 'f' && e < 0.3 && m > 0.6 - (p.marsh ?? 0.2) * 0.2) T[r][c] = 'w';
    }

  for (const [c0, r0, c1, r1] of p.mountains ?? [])
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        if (!inB(c, r)) continue;
        const n = hash(c, r, p.seed + 7);
        T[r][c] = n > 0.25 ? 'm' : 'h';
        E[r][c] = n > 0.25 ? 3 : 2;
      }

  // 2) Sea & coast.
  if (p.sea) {
    for (let r = 0; r < H; r++)
      for (let c = 0; c < W; c++) {
        const along = p.sea.edge === 'north' || p.sea.edge === 'south' ? c : r;
        const depthPos =
          p.sea.edge === 'north' ? r : p.sea.edge === 'south' ? H - 1 - r : p.sea.edge === 'west' ? c : W - 1 - c;
        const wobble = (fbm(along / 6, 3.3, p.seed + 55) - 0.5) * (p.sea.wobble ?? 5);
        if (depthPos < p.sea.depth + wobble) {
          T[r][c] = 's';
          E[r][c] = 0;
        }
      }
    for (let r = 0; r < H; r++)
      for (let c = 0; c < W; c++) {
        if (T[r][c] === 's') continue;
        const a = toAxial(c, r);
        const nearSea = DIRS.some(([dq, dr]) => {
          const o = toOffset(a.q + dq, a.r + dr);
          return inB(o.c, o.r) && T[o.r][o.c] === 's';
        });
        if (nearSea) {
          T[r][c] = 'b';
          E[r][c] = 0;
        }
      }
  }

  // 2b) Lakes.
  for (const [lc, lr, rad] of p.lakes ?? []) {
    const center = toAxial(lc, lr);
    for (let r = 0; r < H; r++)
      for (let c = 0; c < W; c++) {
        const d = axialDist(toAxial(c, r), center);
        if (d <= rad - 1 || (d <= rad && hash(c, r, p.seed + 91) > 0.45)) {
          T[r][c] = 's';
          E[r][c] = 0;
        }
      }
  }

  // 3) Rivers.
  for (const poly of p.rivers ?? []) {
    for (let i = 0; i < poly.length - 1; i++) {
      for (const { c, r } of lineOffsets(poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1])) {
        if (!inB(c, r) || T[r][c] === 's') continue;
        T[r][c] = '~';
        E[r][c] = 0;
      }
    }
  }

  // 4) Settlements (flatten the ground under them).
  const names: GenOutput['names'] = [];
  const objectives: GenOutput['objectives'] = [];
  for (const s of p.settlements) {
    T[s.row][s.col] = s.kind === 'city' ? 'C' : s.kind === 'factory' ? 'F' : 'X';
    E[s.row][s.col] = Math.min(E[s.row][s.col], s.kind === 'fortification' ? 2 : 1);
    O[s.row][s.col] = s.owner;
    names.push({ col: s.col, row: s.row, name: s.name });
    if (s.objective) objectives.push({ col: s.col, row: s.row });
  }

  // 5) Roads via Dijkstra preferring flat, dry ground; crossing rivers makes bridges.
  const cost = (c: number, r: number): number => {
    const t = T[r][c];
    switch (t) {
      case 's':
        return Infinity;
      case 'm':
        return 30;
      case '~':
        return 6;
      case 'h':
        return 3 + E[r][c];
      case 'f':
        return 3;
      case 'w':
        return 5;
      case '+':
      case '=':
        return 0.3;
      case 'C':
      case 'F':
      case 'X':
        return 0.5;
      default:
        return 1;
    }
  };
  for (const [ia, ib] of p.roads) {
    const A = p.settlements[ia];
    const B = p.settlements[ib];
    const dist = new Map<string, number>();
    const prev = new Map<string, string>();
    const key = (c: number, r: number) => `${c},${r}`;
    const open: [number, number, number][] = [[0, A.col, A.row]];
    dist.set(key(A.col, A.row), 0);
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
      const [d, c, r] = open.splice(bi, 1)[0];
      if (c === B.col && r === B.row) break;
      if (d > (dist.get(key(c, r)) ?? Infinity)) continue;
      const a = toAxial(c, r);
      for (const [dq, dr] of DIRS) {
        const o = toOffset(a.q + dq, a.r + dr);
        if (!inB(o.c, o.r)) continue;
        const nd = d + cost(o.c, o.r);
        if (nd < (dist.get(key(o.c, o.r)) ?? Infinity)) {
          dist.set(key(o.c, o.r), nd);
          prev.set(key(o.c, o.r), key(c, r));
          open.push([nd, o.c, o.r]);
        }
      }
    }
    let k: string | undefined = key(B.col, B.row);
    while (k && k !== key(A.col, A.row)) {
      const [c, r] = k.split(',').map(Number);
      const t = T[r][c];
      if (t === '~') T[r][c] = '=';
      else if (!'CFX='.includes(t)) {
        T[r][c] = '+';
        E[r][c] = Math.min(E[r][c], 1);
      }
      k = prev.get(k);
    }
  }

  return {
    rows: T.map((row) => row.join('')),
    elevation: E.map((row) => row.join('')),
    owners: O.map((row) => row.join('')),
    names,
    objectives,
  };
}
