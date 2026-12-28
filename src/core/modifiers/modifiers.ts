/**
 * Unified modifier pipeline. Generals' skills, terrain affinities and special
 * forces all contribute `Modifier`s; combat and movement query a stat through
 * `applyStat`, which folds every matching modifier in.
 */
import { GENERALS, SKILLS, SPECIAL_FORCES, unitType } from '../rules';
import type { GameState, ModStat, Modifier, ModifierCondition, TerrainId, Unit, UnitTypeDef, WeatherId } from '../types';

export interface ModContext {
  terrain: TerrainId;
  role?: 'attacker' | 'defender';
  vs?: UnitTypeDef;
  weather: WeatherId;
}

function matches(cond: ModifierCondition | undefined, self: UnitTypeDef, ctx: ModContext): boolean {
  if (!cond) return true;
  if (cond.terrain && !cond.terrain.includes(ctx.terrain)) return false;
  if (cond.categories && !cond.categories.includes(self.category)) return false;
  if (cond.role && cond.role !== ctx.role) return false;
  if (cond.weather && !cond.weather.includes(ctx.weather)) return false;
  if (cond.vsCategories && (!ctx.vs || !cond.vsCategories.includes(ctx.vs.category))) return false;
  if (cond.vsArmored !== undefined && (!ctx.vs || ctx.vs.armored !== cond.vsArmored)) return false;
  return true;
}

/** Scale a modifier by a skill level. add: value*lvl; mul: 1 + (value-1)*lvl. */
function scaled(m: Modifier, level: number): Modifier {
  if (level === 1) return m;
  return m.op === 'add' ? { ...m, value: m.value * level } : { ...m, value: 1 + (m.value - 1) * level };
}

export function collectModifiers(state: GameState, unit: Unit): Modifier[] {
  const out: Modifier[] = [];
  if (unit.specialForceId) {
    const sf = SPECIAL_FORCES[unit.specialForceId];
    if (sf) out.push(...sf.modifiers.map((m) => ({ ...m, source: sf.name })));
  }
  if (unit.generalId) {
    const gs = state.generals[unit.generalId];
    const gd = GENERALS[unit.generalId];
    if (gs && gd && !gs.retreated) {
      for (const [skillId, lvl] of Object.entries(gs.skills)) {
        const sk = SKILLS[skillId];
        if (!sk || lvl <= 0) continue;
        for (const m of sk.modifiers) out.push({ ...scaled(m, lvl), source: sk.name });
      }
      for (const [terrain, bonus] of Object.entries(gd.terrainBonuses)) {
        const when = { terrain: [terrain as TerrainId] };
        out.push({ stat: 'attack', op: 'mul', value: 1 + (bonus ?? 0), when, source: gd.name });
        out.push({ stat: 'defense', op: 'mul', value: 1 + (bonus ?? 0), when, source: gd.name });
      }
      // Specialty: +5% attack per star of rank when commanding a matching unit.
      const t = unitType(unit.type);
      if (gd.specialties.includes(t.category)) {
        out.push({ stat: 'attack', op: 'mul', value: 1 + 0.03 * gd.rank, source: `${gd.name} (specialty)` });
      }
      // Leadership: each general level adds a little resolve.
      out.push({ stat: 'moraleLossTaken', op: 'mul', value: Math.max(0.6, 1 - 0.03 * gs.level), source: gd.name });
    }
  }
  return out;
}

export function applyStat(base: number, stat: ModStat, mods: Modifier[], self: UnitTypeDef, ctx: ModContext): number {
  let add = 0;
  let mul = 1;
  for (const m of mods) {
    const hit = m.stat === stat || (m.stat === 'attack' && (stat === 'softAttack' || stat === 'hardAttack'));
    if (!hit || !matches(m.when, self, ctx)) continue;
    if (m.op === 'add') add += m.value;
    else mul *= m.value;
  }
  return (base + add) * mul;
}

export function unitTraits(state: GameState, unit: Unit): Set<string> {
  const t = unitType(unit.type);
  const traits = new Set(t.traits);
  if (unit.specialForceId) for (const tr of SPECIAL_FORCES[unit.specialForceId]?.traits ?? []) traits.add(tr);
  if (unit.generalId) {
    const gs = state.generals[unit.generalId];
    for (const [skillId, lvl] of Object.entries(gs?.skills ?? {})) {
      if (lvl > 0) for (const tr of SKILLS[skillId]?.traits ?? []) traits.add(tr);
    }
  }
  return traits;
}
