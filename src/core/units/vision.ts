/** Fog of war: per-faction visible hex set from unit vision, terrain and recon. */
import { hexDistance, hexKey, hexLine, hexRange } from '../hex/hex';
import { inBounds, tileAt } from '../map/map';
import { applyStat, collectModifiers } from '../modifiers/modifiers';
import { TERRAIN, WEATHER, unitType } from '../rules';
import type { FactionId, GameState } from '../types';

export function computeVisibility(state: GameState, faction: FactionId): Set<string> {
  const vis = new Set<string>();
  const w = WEATHER[state.weather];
  for (const u of Object.values(state.units)) {
    if (u.faction !== faction) continue;
    const t = unitType(u.type);
    const tile = tileAt(state.map, u.pos)!;
    const mods = collectModifiers(state, u);
    const range = Math.max(
      1,
      Math.round(applyStat(t.vision, 'vision', mods, t, { terrain: tile.terrain, weather: state.weather })) +
        TERRAIN[tile.terrain].visionBonus +
        Math.min(1, tile.elevation) +
        w.visionMod,
    );
    for (const h of hexRange(u.pos, range)) {
      if (!inBounds(state.map, h)) continue;
      const d = hexDistance(u.pos, h);
      if (d > 1) {
        // Intermediate vision-blocking tiles hide what lies behind them, unless we look down from higher ground.
        const line = hexLine(u.pos, h);
        let blocked = false;
        for (let i = 1; i < line.length - 1; i++) {
          const mid = tileAt(state.map, line[i]);
          if (mid && TERRAIN[mid.terrain].blocksVision && mid.elevation >= tile.elevation) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
      }
      vis.add(hexKey(h));
    }
  }
  // Owned cities always grant local vision.
  for (let i = 0; i < state.map.tiles.length; i++) {
    const tile = state.map.tiles[i];
    if (tile.owner !== faction || !TERRAIN[tile.terrain].capturable) continue;
    const col = i % state.map.width;
    const row = Math.floor(i / state.map.width);
    const q = col - (row - (row & 1)) / 2;
    for (const h of hexRange({ q, r: row }, 1)) vis.add(hexKey(h));
  }
  for (const k of state.factions[faction].reconRevealed) vis.add(k);
  return vis;
}
