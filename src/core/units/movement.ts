/**
 * Movement: Dijkstra flood over move points with terrain costs per movement class,
 * zones of control, weather penalties and friendly pass-through.
 */
import { hexKey, type Hex } from '../hex/hex';
import { mapNeighbors, tileAt } from '../map/map';
import { applyStat, collectModifiers, unitTraits } from '../modifiers/modifiers';
import { TERRAIN, WEATHER, unitType } from '../rules';
import type { GameState, Unit } from '../types';

export interface ReachNode {
  hex: Hex;
  cost: number;
  prev: string | null;
  /** True if the unit may end its move here (no other unit occupying). */
  canStop: boolean;
}

export type ReachMap = Map<string, ReachNode>;

export function unitAt(state: GameState, h: Hex): Unit | undefined {
  for (const u of Object.values(state.units)) if (u.pos.q === h.q && u.pos.r === h.r) return u;
  return undefined;
}

export function buildOccupancy(state: GameState): Map<string, Unit> {
  const m = new Map<string, Unit>();
  for (const u of Object.values(state.units)) m.set(hexKey(u.pos), u);
  return m;
}

export function effectiveMove(state: GameState, unit: Unit): number {
  const t = unitType(unit.type);
  const tile = tileAt(state.map, unit.pos)!;
  const mods = collectModifiers(state, unit);
  let mv = applyStat(t.move, 'move', mods, t, { terrain: tile.terrain, weather: state.weather });
  const morale = unit.morale;
  if (morale < 20) mv -= 1;
  return Math.max(1, Math.floor(mv));
}

export function stepCost(state: GameState, unit: Unit, to: Hex): number | null {
  const t = unitType(unit.type);
  const tile = tileAt(state.map, to);
  if (!tile) return null;
  const def = TERRAIN[tile.terrain];
  const base = def.moveCost[t.movementClass];
  if (base === null) return null;
  if (t.movementClass === 'naval') return base;
  const w = WEATHER[state.weather];
  const onRoad = tile.terrain === 'road' || tile.terrain === 'bridge';
  let c = base;
  if (!onRoad) {
    c += w.landPenalty;
    if (t.movementClass === 'wheeled') c += w.wheeledPenalty;
  }
  return c;
}

/** Hexes adjacent to any enemy land/naval unit exert ZOC. */
export function zocSet(state: GameState, faction: string): Set<string> {
  const s = new Set<string>();
  for (const u of Object.values(state.units)) {
    if (u.faction === faction) continue;
    for (const n of mapNeighbors(state.map, u.pos)) s.add(hexKey(n));
  }
  return s;
}

export function computeReach(state: GameState, unit: Unit, budget = unit.movePointsLeft): ReachMap {
  const occ = buildOccupancy(state);
  const zoc = unitTraits(state, unit).has('ignoreZoc') ? new Set<string>() : zocSet(state, unit.faction);
  const startKey = hexKey(unit.pos);
  const reach: ReachMap = new Map([[startKey, { hex: unit.pos, cost: 0, prev: null, canStop: true }]]);
  // Small maps (<= 40x30) make a simple array-backed priority queue plenty fast.
  const open: { key: string; hex: Hex; cost: number }[] = [{ key: startKey, hex: unit.pos, cost: 0 }];
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].cost < open[bi].cost) bi = i;
    const cur = open.splice(bi, 1)[0];
    if (cur.cost > (reach.get(cur.key)?.cost ?? Infinity)) continue;
    // Entering an enemy ZOC hex ends movement (except the starting hex).
    if (cur.key !== startKey && zoc.has(cur.key)) continue;
    for (const n of mapNeighbors(state.map, cur.hex)) {
      const k = hexKey(n);
      const occupant = occ.get(k);
      if (occupant && occupant.faction !== unit.faction) continue;
      const sc = stepCost(state, unit, n);
      if (sc === null) continue;
      const nc = cur.cost + sc;
      if (nc > budget + 1e-9) continue;
      const prev = reach.get(k);
      if (prev && prev.cost <= nc) continue;
      reach.set(k, { hex: n, cost: nc, prev: cur.key, canStop: !occupant });
      open.push({ key: k, hex: n, cost: nc });
    }
  }
  return reach;
}

export function pathTo(reach: ReachMap, target: Hex): Hex[] | null {
  let k: string | null = hexKey(target);
  if (!reach.has(k)) return null;
  const path: Hex[] = [];
  while (k) {
    const node: ReachNode = reach.get(k)!;
    path.push(node.hex);
    k = node.prev;
  }
  return path.reverse();
}
