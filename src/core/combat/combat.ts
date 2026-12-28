/**
 * Combat engine.
 *
 * Damage is HP-scaled: a battered unit hits proportionally softer. Ranged
 * attackers (artillery, rockets, ships) never draw a counterattack unless the
 * defender can reach them; melee exchanges trigger a counter at reduced power.
 * Flanking (other attackers adjacent to the defender) boosts damage and
 * drains morale, and encircled units fight at a heavy disadvantage.
 */
import { hexDistance, hexKey, type Hex } from '../hex/hex';
import { mapNeighbors, tileAt } from '../map/map';
import { applyStat, collectModifiers, unitTraits, type ModContext } from '../modifiers/modifiers';
import { MORALE_ATTACK_MUL, MORALE_DEFENSE_MUL, clampMorale, moraleState } from '../morale/morale';
import { rngRange } from '../rng';
import { BALANCE, TERRAIN, WEATHER, unitType } from '../rules';
import type { GameState, Unit } from '../types';

export interface AttackPreview {
  damage: number;
  counterDamage: number;
  willKill: boolean;
  willBeKilled: boolean;
  flankers: number;
  canCounter: boolean;
}

export interface SplashHit {
  unitId: string;
  damage: number;
  killed: boolean;
}

export interface CombatOutcome {
  attackerId: string;
  defenderId: string;
  from: Hex;
  to: Hex;
  damage: number;
  counterDamage: number;
  killed: boolean;
  counterKilled: boolean;
  ranged: boolean;
  splash: SplashHit[];
  flankers: number;
}

export function attackRange(state: GameState, u: Unit): { min: number; max: number } {
  const t = unitType(u.type);
  const tile = tileAt(state.map, u.pos)!;
  const mods = collectModifiers(state, u);
  const max = Math.round(applyStat(t.maxRange, 'maxRange', mods, t, { terrain: tile.terrain, weather: state.weather }));
  // Indirect-fire units on high ground gain reach.
  const elevBonus = t.traits.includes('indirect') && tile.elevation >= 2 ? 1 : 0;
  return { min: t.minRange, max: max + elevBonus };
}

/** Can `attacker` (positioned at `from`) attack `target` right now? */
export function canAttackFrom(state: GameState, attacker: Unit, target: Unit, from: Hex = attacker.pos): boolean {
  if (attacker.faction === target.faction) return false;
  if (attacker.attacked) return false;
  if (moraleState(attacker.morale) === 'chaos') return false;
  const t = unitType(attacker.type);
  // Indirect-fire units must be stationary to fire (no move-then-shoot).
  if (t.traits.includes('indirect') && (attacker.moved || hexKey(from) !== hexKey(attacker.pos))) return false;
  const d = hexDistance(from, target.pos);
  const { min, max } = attackRange(state, { ...attacker, pos: from });
  const naval = t.movementClass === 'naval';
  const targetNaval = unitType(target.type).movementClass === 'naval';
  if (!naval && targetNaval && !t.traits.includes('indirect') && d > 1) return false;
  return d >= min && d <= max;
}

function countFlankers(state: GameState, attacker: Unit, defender: Unit): number {
  let n = 0;
  const around = new Set(mapNeighbors(state.map, defender.pos).map(hexKey));
  for (const u of Object.values(state.units)) {
    if (u.id === attacker.id || u.faction !== attacker.faction) continue;
    if (around.has(hexKey(u.pos))) n++;
  }
  return Math.min(4, n);
}

interface StrikeParams {
  attacker: Unit;
  defender: Unit;
  attackerPos: Hex;
  role: 'attacker' | 'defender'; // role of the striking unit in this exchange
  flankers: number;
  isCounter: boolean;
}

/** Deterministic expected damage for one strike (no variance). */
export function strikeDamage(state: GameState, p: StrikeParams): number {
  const { attacker: a, defender: d } = p;
  const at = unitType(a.type);
  const dt = unitType(d.type);
  const aTile = tileAt(state.map, p.attackerPos)!;
  const dTile = tileAt(state.map, d.pos)!;
  const aMods = collectModifiers(state, a);
  const dMods = collectModifiers(state, d);
  const aCtx: ModContext = { terrain: aTile.terrain, role: p.role, vs: dt, weather: state.weather };
  const dCtx: ModContext = {
    terrain: dTile.terrain,
    role: p.role === 'attacker' ? 'defender' : 'attacker',
    vs: at,
    weather: state.weather,
  };

  const atkStat = dt.armored
    ? applyStat(at.hardAttack, 'hardAttack', aMods, at, aCtx)
    : applyStat(at.softAttack, 'softAttack', aMods, at, aCtx);

  const hpFactor = 0.35 + 0.65 * (a.hp / maxHpOf(state, a));
  const moraleMul = MORALE_ATTACK_MUL[moraleState(a.morale)] * (a.encircled ? 0.85 : 1);
  const flankMul = 1 + BALANCE.flankBonusPerUnit * p.flankers;
  const elevDiff = aTile.elevation - dTile.elevation;
  const elevMul = 1 + Math.max(-0.2, Math.min(0.3, elevDiff * BALANCE.elevationBonusPerLevel));
  const weatherMul = WEATHER[state.weather].damageMul;

  let terrainBonus = TERRAIN[dTile.terrain].defenseBonus;
  const aTraits = unitTraits(state, a);
  if (aTraits.has('fortBuster') && ['fortification', 'city', 'factory'].includes(dTile.terrain)) {
    terrainBonus *= 0.4;
  }
  // Armor is poorly suited to dense terrain.
  if (dt.armored && ['forest', 'city', 'factory'].includes(dTile.terrain) && dt.movementClass !== 'naval') {
    terrainBonus *= 0.6;
  }
  const entrench = 1 + Math.min(BALANCE.entrenchMax, d.entrenchment) * BALANCE.entrenchPerTurn;
  const defStat =
    applyStat(dt.defense, 'defense', dMods, dt, dCtx) *
    Math.max(0.5, 1 + terrainBonus) *
    entrench *
    MORALE_DEFENSE_MUL[moraleState(d.morale)];

  let dmg = atkStat * hpFactor * moraleMul * flankMul * elevMul * weatherMul;
  dmg = applyStat(dmg, 'damageDealt', aMods, at, aCtx);
  dmg *= BALANCE.defenseK / (BALANCE.defenseK + defStat);
  dmg = applyStat(dmg, 'damageTaken', dMods, dt, dCtx);
  if (p.isCounter) {
    const ambush = aTraits.has('ambush') ? 1.35 : 1;
    dmg *= BALANCE.counterMul * ambush;
    dmg = applyStat(dmg, 'counterDamageDealt', aMods, at, aCtx);
    dmg = applyStat(dmg, 'counterDamageTaken', dMods, dt, dCtx);
  }
  return Math.max(1, dmg * BALANCE.damageScale);
}

export function maxHpOf(state: GameState, u: Unit): number {
  const t = unitType(u.type);
  const tile = tileAt(state.map, u.pos);
  return Math.round(
    applyStat(t.maxHp, 'maxHp', collectModifiers(state, u), t, { terrain: tile?.terrain ?? 'plains', weather: state.weather }),
  );
}

function defenderCanCounter(state: GameState, attacker: Unit, defender: Unit, attackerPos: Hex): boolean {
  const dt = unitType(defender.type);
  if (!dt.canCounter) return false;
  if (moraleState(defender.morale) === 'chaos') return false;
  const d = hexDistance(attackerPos, defender.pos);
  const { min, max } = attackRange(state, defender);
  const at = unitType(attacker.type);
  // Naval ships and ground units only trade fire at range 1 unless the defender is indirect.
  if (at.movementClass === 'naval' && dt.movementClass !== 'naval' && !dt.traits.includes('indirect') && d > 1) return false;
  return d >= min && d <= max;
}

export function previewAttack(state: GameState, attacker: Unit, defender: Unit, from: Hex = attacker.pos): AttackPreview {
  const moved = { ...attacker, pos: from };
  const flankers = countFlankers(state, moved, defender);
  const damage = strikeDamage(state, { attacker: moved, defender, attackerPos: from, role: 'attacker', flankers, isCounter: false });
  const willKill = damage >= defender.hp;
  const canCounter = !willKill && defenderCanCounter(state, moved, defender, from);
  let counterDamage = 0;
  if (canCounter) {
    const weakened = { ...defender, hp: defender.hp - damage, morale: defender.morale - moraleLoss(state, defender, damage, flankers) };
    counterDamage = strikeDamage(state, {
      attacker: weakened,
      defender: moved,
      attackerPos: defender.pos,
      role: 'defender',
      flankers: 0,
      isCounter: true,
    });
  }
  return { damage, counterDamage, willKill, willBeKilled: counterDamage >= attacker.hp, flankers, canCounter };
}

export function moraleLoss(state: GameState, victim: Unit, damage: number, flankers: number): number {
  const vt = unitType(victim.type);
  const tile = tileAt(state.map, victim.pos)!;
  const raw = (damage / maxHpOf(state, victim)) * 40 + flankers * BALANCE.flankMoraleHit;
  return applyStat(raw, 'moraleLossTaken', collectModifiers(state, victim), vt, { terrain: tile.terrain, weather: state.weather });
}

/** Resolve an attack, mutating state. Caller is responsible for removing dead units. */
export function resolveAttack(state: GameState, attacker: Unit, defender: Unit): CombatOutcome {
  const at = unitType(attacker.type);
  const flankers = countFlankers(state, attacker, defender);
  const ranged = hexDistance(attacker.pos, defender.pos) > 1;
  const variance = () => rngRange(state, BALANCE.varianceLow, BALANCE.varianceHigh);

  let damage = Math.round(
    strikeDamage(state, { attacker, defender, attackerPos: attacker.pos, role: 'attacker', flankers, isCounter: false }) * variance(),
  );
  damage = Math.min(damage, defender.hp);
  defender.hp -= damage;
  defender.morale = clampMorale(defender.morale - moraleLoss(state, defender, damage, flankers));
  defender.entrenchment = Math.max(0, defender.entrenchment - 1);
  const killed = defender.hp <= 0;

  let counterDamage = 0;
  let counterKilled = false;
  if (!killed && defenderCanCounter(state, attacker, defender, attacker.pos)) {
    counterDamage = Math.round(
      strikeDamage(state, { attacker: defender, defender: attacker, attackerPos: defender.pos, role: 'defender', flankers: 0, isCounter: true }) *
        variance(),
    );
    counterDamage = Math.min(counterDamage, attacker.hp);
    attacker.hp -= counterDamage;
    attacker.morale = clampMorale(attacker.morale - moraleLoss(state, attacker, counterDamage, 0));
    counterKilled = attacker.hp <= 0;
  }

  // Winning the exchange lifts spirits.
  if (damage > counterDamage) attacker.morale = clampMorale(attacker.morale + (killed ? 10 : 4));

  // Splash damage from saturation weapons.
  const splash: SplashHit[] = [];
  if (unitTraits(state, attacker).has('splash')) {
    const around = new Set(mapNeighbors(state.map, defender.pos).map(hexKey));
    for (const u of Object.values(state.units)) {
      if (u.faction === attacker.faction || u.id === defender.id || !around.has(hexKey(u.pos))) continue;
      const base = strikeDamage(state, { attacker, defender: u, attackerPos: attacker.pos, role: 'attacker', flankers: 0, isCounter: false });
      const sd = Math.min(u.hp, Math.max(1, Math.round(base * BALANCE.splashFraction * variance())));
      u.hp -= sd;
      u.morale = clampMorale(u.morale - moraleLoss(state, u, sd, 0));
      splash.push({ unitId: u.id, damage: sd, killed: u.hp <= 0 });
    }
  }

  attacker.attacked = true;
  attacker.movePointsLeft = 0;
  attacker.xp += damage * BALANCE.xpPerDamage + (killed ? BALANCE.xpPerKill : 0);
  if (!at.traits.includes('indirect')) attacker.entrenchment = 0;

  return {
    attackerId: attacker.id,
    defenderId: defender.id,
    from: attacker.pos,
    to: defender.pos,
    damage,
    counterDamage,
    killed,
    counterKilled,
    ranged,
    splash,
    flankers,
  };
}
