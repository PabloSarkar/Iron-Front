/**
 * Rules registry: typed access to the data-driven JSON definitions.
 * Content can be extended (mods/DLC) by calling `registerContent`.
 */
import terrainJson from '../data/terrain.json';
import weatherJson from '../data/weather.json';
import unitsJson from '../data/units.json';
import generalsJson from '../data/generals.json';
import skillsJson from '../data/skills.json';
import specialForcesJson from '../data/specialForces.json';
import type {
  GeneralDef,
  GeneralSkillDef,
  SpecialForceDef,
  TerrainDef,
  TerrainId,
  UnitTypeDef,
  WeatherDef,
  WeatherId,
} from './types';

export const TERRAIN: Record<TerrainId, TerrainDef> = Object.fromEntries(
  Object.entries(terrainJson).map(([id, t]) => [id, { id, ...t }]),
) as Record<TerrainId, TerrainDef>;

export const WEATHER: Record<WeatherId, WeatherDef> = Object.fromEntries(
  Object.entries(weatherJson).map(([id, w]) => [id, { id, ...w }]),
) as Record<WeatherId, WeatherDef>;

export const UNIT_TYPES: Record<string, UnitTypeDef> = {};
export const GENERALS: Record<string, GeneralDef> = {};
export const SKILLS: Record<string, GeneralSkillDef> = {};
export const SPECIAL_FORCES: Record<string, SpecialForceDef> = {};

export const GLYPH_TO_TERRAIN: Record<string, TerrainId> = {};

export function registerContent(content: {
  units?: UnitTypeDef[];
  generals?: GeneralDef[];
  skills?: GeneralSkillDef[];
  specialForces?: SpecialForceDef[];
}): void {
  for (const u of content.units ?? []) UNIT_TYPES[u.id] = u;
  for (const g of content.generals ?? []) GENERALS[g.id] = g;
  for (const s of content.skills ?? []) SKILLS[s.id] = s;
  for (const sf of content.specialForces ?? []) SPECIAL_FORCES[sf.id] = sf;
}

registerContent({
  units: unitsJson as unknown as UnitTypeDef[],
  generals: generalsJson as unknown as GeneralDef[],
  skills: skillsJson as unknown as GeneralSkillDef[],
  specialForces: specialForcesJson as unknown as SpecialForceDef[],
});

for (const t of Object.values(TERRAIN)) GLYPH_TO_TERRAIN[t.glyph] = t.id;

export function unitType(id: string): UnitTypeDef {
  const t = UNIT_TYPES[id];
  if (!t) throw new Error(`Unknown unit type: ${id}`);
  return t;
}

/** Morale thresholds. */
export const MORALE = {
  high: 75,
  normal: 45,
  low: 20,
  start: 65,
  max: 100,
} as const;

/** Global tuning knobs, kept in one place for balancing. */
export const BALANCE = {
  damageScale: 0.9,
  defenseK: 40,
  counterMul: 0.7,
  flankBonusPerUnit: 0.12,
  flankMoraleHit: 4,
  encircledMoraleHit: 18,
  outOfSupplyMoraleHit: 8,
  inSupplyMoraleGain: 8,
  elevationBonusPerLevel: 0.1,
  entrenchPerTurn: 0.08,
  entrenchMax: 3,
  supplyRange: 9,
  reinforceCostPerHpFraction: 0.6,
  airStrikeCost: 90,
  airStrikeDamage: 42,
  airStrikesPerTurn: 2,
  reconCost: 30,
  reconRadius: 3,
  reconPerTurn: 2,
  splashFraction: 0.35,
  xpPerDamage: 0.2,
  xpPerKill: 25,
  generalXpPerLevel: 100,
  generalMaxLevel: 10,
  varianceLow: 0.9,
  varianceHigh: 1.1,
} as const;
