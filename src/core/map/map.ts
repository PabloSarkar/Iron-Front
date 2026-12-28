import { axialToOffset, hexNeighbors, offsetToAxial, type Hex } from '../hex/hex';
import { GLYPH_TO_TERRAIN, TERRAIN } from '../rules';
import type { FactionId, GameMap, ScenarioDef, Tile } from '../types';

export function inBounds(map: GameMap, h: Hex): boolean {
  const { col, row } = axialToOffset(h);
  return col >= 0 && row >= 0 && col < map.width && row < map.height;
}

export function tileAt(map: GameMap, h: Hex): Tile | undefined {
  if (!inBounds(map, h)) return undefined;
  const { col, row } = axialToOffset(h);
  return map.tiles[row * map.width + col];
}

export function mapNeighbors(map: GameMap, h: Hex): Hex[] {
  return hexNeighbors(h).filter((n) => inBounds(map, n));
}

export function allHexes(map: GameMap): Hex[] {
  const out: Hex[] = [];
  for (let row = 0; row < map.height; row++)
    for (let col = 0; col < map.width; col++) out.push(offsetToAxial(col, row));
  return out;
}

const OWNER_GLYPH: Record<string, FactionId | null> = { a: 'axis', A: 'axis', l: 'allies', L: 'allies', '.': null };

/** Build a runtime map from the compact authored grid in a scenario. */
export function buildMap(def: ScenarioDef['map']): GameMap {
  const tiles: Tile[] = [];
  for (let row = 0; row < def.height; row++) {
    const line = def.rows[row] ?? '';
    const elev = def.elevation[row] ?? '';
    const own = def.owners[row] ?? '';
    for (let col = 0; col < def.width; col++) {
      const terrain = GLYPH_TO_TERRAIN[line[col] ?? '.'] ?? 'plains';
      const e = elev[col];
      const elevation = e !== undefined && e >= '0' && e <= '9' ? Number(e) : TERRAIN[terrain].baseElevation;
      tiles.push({ terrain, elevation, owner: OWNER_GLYPH[own[col] ?? '.'] ?? null, objective: false });
    }
  }
  const map: GameMap = { width: def.width, height: def.height, tiles };
  for (const o of def.objectives) {
    const t = map.tiles[o.row * def.width + o.col];
    if (t) t.objective = true;
  }
  for (const n of def.names ?? []) {
    const t = map.tiles[n.row * def.width + n.col];
    if (t) t.name = n.name;
  }
  return map;
}
