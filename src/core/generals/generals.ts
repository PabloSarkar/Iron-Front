/** Generals: XP, levelling, skill-tree purchases and unit assignment. */
import { BALANCE, GENERALS, SKILLS } from '../rules';
import type { FactionId, GameState, GeneralState } from '../types';

export function createGeneralState(id: string, faction?: FactionId): GeneralState {
  const def = GENERALS[id];
  if (!def) throw new Error(`Unknown general: ${id}`);
  return { id, level: 1, xp: 0, skillPoints: 1, skills: { ...def.startingSkills }, retreated: false, faction };
}

/** Generals of a faction in the current scenario. */
export function factionGenerals(state: GameState, faction: FactionId): GeneralState[] {
  return Object.values(state.generals).filter((g) => (g.faction ? g.faction === faction : GENERALS[g.id]?.nation === state.factions[faction].nation));
}

/** Adds XP; returns the number of levels gained. */
export function grantGeneralXp(g: GeneralState, xp: number): number {
  let gained = 0;
  g.xp += xp;
  while (g.level < BALANCE.generalMaxLevel && g.xp >= g.level * BALANCE.generalXpPerLevel) {
    g.xp -= g.level * BALANCE.generalXpPerLevel;
    g.level++;
    g.skillPoints++;
    gained++;
  }
  return gained;
}

export type SkillCheck = { ok: true } | { ok: false; reason: string };

export function canLearnSkill(state: GameState, generalId: string, skillId: string): SkillCheck {
  const g = state.generals[generalId];
  const def = GENERALS[generalId];
  const sk = SKILLS[skillId];
  if (!g || !def || !sk) return { ok: false, reason: 'Unknown general or skill' };
  if (!def.skillTree.includes(skillId)) return { ok: false, reason: 'Not in this general’s doctrine' };
  const cur = g.skills[skillId] ?? 0;
  if (cur >= sk.maxLevel) return { ok: false, reason: 'Already mastered' };
  if (g.skillPoints <= 0) return { ok: false, reason: 'No skill points' };
  for (const req of sk.requires ?? []) {
    if ((g.skills[req.skill] ?? 0) < req.level) return { ok: false, reason: `Requires ${SKILLS[req.skill]?.name ?? req.skill} ${req.level}` };
  }
  return { ok: true };
}

export function learnSkill(state: GameState, generalId: string, skillId: string): SkillCheck {
  const chk = canLearnSkill(state, generalId, skillId);
  if (!chk.ok) return chk;
  const g = state.generals[generalId];
  g.skills[skillId] = (g.skills[skillId] ?? 0) + 1;
  g.skillPoints--;
  return chk;
}
