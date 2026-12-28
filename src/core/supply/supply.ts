/**
 * Supply lines & the mission supply pool.
 * A unit is in supply if a flood fill from a friendly supply source (owned city
 * or factory) reaches it within BALANCE.supplyRange steps without passing
 * through enemy units or enemy-controlled zones. Units out of supply that are
 * also hemmed in are flagged as encircled.
 */
import { hexKey, type Hex } from '../hex/hex';
import { allHexes, mapNeighbors, tileAt } from '../map/map';
import { applyStat, collectModifiers } from '../modifiers/modifiers';
import { buildOccupancy, zocSet } from '../units/movement';
import { BALANCE, TERRAIN, unitType } from '../rules';
import type { FactionId, GameState, Unit } from '../types';
import { maxHpOf } from '../combat/combat';

export function supplySources(state: GameState, faction: FactionId): Hex[] {
  return allHexes(state.map).filter((h) => {
    const t = tileAt(state.map, h)!;
    return t.owner === faction && TERRAIN[t.terrain].supplySource;
  });
}

export function computeSupplyNetwork(state: GameState, faction: FactionId): Set<string> {
  const occ = buildOccupancy(state);
  const enemyZoc = zocSet(state, faction);
  const reached = new Map<string, number>();
  const queue: { h: Hex; d: number }[] = [];
  for (const s of supplySources(state, faction)) {
    const occupant = occ.get(hexKey(s));
    if (occupant && occupant.faction !== faction) continue;
    reached.set(hexKey(s), 0);
    queue.push({ h: s, d: 0 });
  }
  while (queue.length) {
    const { h, d } = queue.shift()!;
    if (d >= BALANCE.supplyRange) continue;
    for (const n of mapNeighbors(state.map, h)) {
      const k = hexKey(n);
      if (reached.has(k)) continue;
      const occupant = occ.get(k);
      if (occupant && occupant.faction !== faction) continue;
      const t = tileAt(state.map, n)!;
      const passable = TERRAIN[t.terrain].moveCost.foot !== null || TERRAIN[t.terrain].moveCost.naval !== null;
      if (!passable) continue;
      reached.set(k, d + 1);
      // Supply can enter an enemy-ZOC hex (to supply the front line) but not flow beyond it,
      // unless a friendly unit holds that hex.
      if (enemyZoc.has(k) && !(occupant && occupant.faction === faction)) continue;
      queue.push({ h: n, d: d + 1 });
    }
  }
  return new Set(reached.keys());
}

export function updateSupplyStatus(state: GameState, faction: FactionId): void {
  const net = computeSupplyNetwork(state, faction);
  const occ = buildOccupancy(state);
  const enemyZoc = zocSet(state, faction);
  for (const u of Object.values(state.units)) {
    if (u.faction !== faction) continue;
    const naval = unitType(u.type).movementClass === 'naval';
    u.inSupply = naval || net.has(hexKey(u.pos));
    if (u.inSupply) {
      u.encircled = false;
      continue;
    }
    let blocked = 0;
    const ns = mapNeighbors(state.map, u.pos);
    for (const n of ns) {
      const o = occ.get(hexKey(n));
      const t = tileAt(state.map, n)!;
      if ((o && o.faction !== faction) || enemyZoc.has(hexKey(n)) || TERRAIN[t.terrain].moveCost.foot === null) blocked++;
    }
    u.encircled = blocked >= Math.min(5, ns.length);
  }
}

export function supplyIncome(state: GameState, faction: FactionId): number {
  let inc = 10;
  for (const t of state.map.tiles) if (t.owner === faction) inc += TERRAIN[t.terrain].supplyIncome;
  return inc;
}

export function reinforceCost(state: GameState, u: Unit): number {
  const t = unitType(u.type);
  const max = maxHpOf(state, u);
  const missing = Math.max(0, max - u.hp);
  if (missing === 0) return 0;
  const tile = tileAt(state.map, u.pos)!;
  const base = t.cost * (missing / max) * BALANCE.reinforceCostPerHpFraction;
  return Math.max(5, Math.round(applyStat(base, 'reinforceCost', collectModifiers(state, u), t, { terrain: tile.terrain, weather: state.weather })));
}
