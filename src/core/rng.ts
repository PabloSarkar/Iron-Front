/** Deterministic mulberry32 RNG whose state lives in GameState (saves/replays stay reproducible). */
export function rngNext(state: { rngState: number }): number {
  let t = (state.rngState = (state.rngState + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export function rngRange(state: { rngState: number }, lo: number, hi: number): number {
  return lo + (hi - lo) * rngNext(state);
}

export function rngInt(state: { rngState: number }, lo: number, hiInclusive: number): number {
  return Math.floor(rngRange(state, lo, hiInclusive + 1));
}

/** Stateless hash-based noise, handy for procedural maps and art. */
export function hash2(x: number, y: number, seed = 0): number {
  let h = (x * 374761393 + y * 668265263 + seed * 982451653) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function mulberry(seed: number): () => number {
  const s = { rngState: seed | 0 };
  return () => rngNext(s);
}
