/**
 * Axial hex coordinate math (pointy-top orientation).
 * Reference conventions: q = column axis, r = row axis, s = -q - r.
 * Maps are stored as rectangular "odd-r" offset grids and converted to axial.
 */

export interface Hex {
  readonly q: number;
  readonly r: number;
}

export interface Offset {
  readonly col: number;
  readonly row: number;
}

export const hex = (q: number, r: number): Hex => ({ q, r });

export const hexKey = (h: Hex): string => `${h.q},${h.r}`;

export const parseHexKey = (k: string): Hex => {
  const [q, r] = k.split(',').map(Number);
  return { q, r };
};

export const hexEquals = (a: Hex, b: Hex): boolean => a.q === b.q && a.r === b.r;

export const hexAdd = (a: Hex, b: Hex): Hex => ({ q: a.q + b.q, r: a.r + b.r });
export const hexSub = (a: Hex, b: Hex): Hex => ({ q: a.q - b.q, r: a.r - b.r });
export const hexScale = (a: Hex, k: number): Hex => ({ q: a.q * k, r: a.r * k });

/** Neighbor directions, clockwise starting East. */
export const HEX_DIRECTIONS: readonly Hex[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export const hexNeighbor = (h: Hex, dir: number): Hex => hexAdd(h, HEX_DIRECTIONS[((dir % 6) + 6) % 6]);

export const hexNeighbors = (h: Hex): Hex[] => HEX_DIRECTIONS.map((d) => hexAdd(h, d));

export const hexDistance = (a: Hex, b: Hex): number => {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
};

export const hexRing = (center: Hex, radius: number): Hex[] => {
  if (radius === 0) return [center];
  const out: Hex[] = [];
  let cur = hexAdd(center, hexScale(HEX_DIRECTIONS[4], radius));
  for (let side = 0; side < 6; side++) {
    for (let step = 0; step < radius; step++) {
      out.push(cur);
      cur = hexNeighbor(cur, side);
    }
  }
  return out;
};

export const hexSpiral = (center: Hex, radius: number): Hex[] => {
  const out: Hex[] = [center];
  for (let k = 1; k <= radius; k++) out.push(...hexRing(center, k));
  return out;
};

export const hexRange = (center: Hex, radius: number): Hex[] => {
  const out: Hex[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    const lo = Math.max(-radius, -dq - radius);
    const hi = Math.min(radius, -dq + radius);
    for (let dr = lo; dr <= hi; dr++) out.push({ q: center.q + dq, r: center.r + dr });
  }
  return out;
};

const cubeRound = (fq: number, fr: number): Hex => {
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
};

export const hexRound = cubeRound;

export const hexLerp = (a: Hex, b: Hex, t: number): { q: number; r: number } => ({
  q: a.q + (b.q - a.q) * t,
  r: a.r + (b.r - a.r) * t,
});

/** Hexes on the straight line between a and b (inclusive). */
export const hexLine = (a: Hex, b: Hex): Hex[] => {
  const n = hexDistance(a, b);
  if (n === 0) return [a];
  const out: Hex[] = [];
  for (let i = 0; i <= n; i++) {
    const p = hexLerp(a, b, i / n);
    out.push(cubeRound(p.q + 1e-6, p.r + 1e-6));
  }
  return out;
};

/** Direction index (0..5) that best points from a toward b. */
export const hexDirectionTo = (a: Hex, b: Hex): number => {
  const p = axialToPixel(b, 1);
  const o = axialToPixel(a, 1);
  const ang = Math.atan2(-(p.y - o.y), p.x - o.x); // screen y down -> flip
  const idx = Math.round(ang / (Math.PI / 3));
  return ((idx % 6) + 6) % 6;
};

// ---------- offset <-> axial (odd-r) ----------

export const offsetToAxial = (col: number, row: number): Hex => ({
  q: col - (row - (row & 1)) / 2,
  r: row,
});

export const axialToOffset = (h: Hex): Offset => ({
  col: h.q + (h.r - (h.r & 1)) / 2,
  row: h.r,
});

// ---------- pixel layout (pointy-top) ----------

export const SQRT3 = Math.sqrt(3);

/** Center of hex in flat 2D (before any 2.5D projection) for a hex of `size` (center->corner). */
export const axialToPixel = (h: Hex, size: number): { x: number; y: number } => ({
  x: size * (SQRT3 * h.q + (SQRT3 / 2) * h.r),
  y: size * (1.5 * h.r),
});

export const pixelToAxial = (x: number, y: number, size: number): Hex => {
  const fq = ((SQRT3 / 3) * x - (1 / 3) * y) / size;
  const fr = ((2 / 3) * y) / size;
  return cubeRound(fq, fr);
};

/** Corner offsets for a pointy-top hex. */
export const hexCorners = (size: number): { x: number; y: number }[] => {
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const ang = (Math.PI / 180) * (60 * i - 30);
    pts.push({ x: size * Math.cos(ang), y: size * Math.sin(ang) });
  }
  return pts;
};
