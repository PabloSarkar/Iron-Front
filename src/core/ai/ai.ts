/**
 * Utility-based tactical AI.
 *
 * For each unit the AI enumerates reachable hexes and every attack it could
 * make from each, scoring candidates on:
 *   - expected damage traded (dealt - received, kill bonuses)
 *   - cover (terrain defense, entrenchment, elevation)
 *   - threat (enemy damage potential against the hex next turn)
 *   - flanking (attack a target already engaged by friends)
 *   - objective pressure (capture / defend cities, especially victory objectives)
 *   - general preservation (units with a commander weigh threat far more)
 *   - supply (avoid stepping out of the supply network)
 * The AI then spends supply on reinforcements, air strikes and reserves.
 *
 * It only produces Commands — the engine validates and applies them, so the
 * AI can never cheat the rules. It does see through fog (difficulty knob TBD).
 */
import { hexDistance, hexKey, type Hex } from '../hex/hex';
import { allHexes, mapNeighbors, tileAt } from '../map/map';
import { attackRange, canAttackFrom, maxHpOf, previewAttack } from '../combat/combat';
import { moraleState } from '../morale/morale';
import { computeSupplyNetwork, reinforceCost } from '../supply/supply';
import { computeReach } from '../units/movement';
import { BALANCE, SPECIAL_FORCES, TERRAIN, WEATHER, unitType } from '../rules';
import type { FactionId, GameState, Unit } from '../types';
import { canDeployAt, otherFaction, type Command } from './../game/engine';

export interface AiWeights {
  damage: number;
  kill: number;
  counter: number;
  cover: number;
  threat: number;
  flank: number;
  objective: number;
  capture: number;
  generalPreservation: number;
  supply: number;
  aggression: number;
}

export const DEFAULT_WEIGHTS: AiWeights = {
  damage: 1.0,
  kill: 45,
  counter: 0.9,
  cover: 22,
  threat: 0.35,
  flank: 6,
  objective: 4,
  capture: 90,
  generalPreservation: 1.8,
  supply: 18,
  aggression: 1.0,
};

export interface AiPlan {
  move?: Hex;
  attackTarget?: string;
  score: number;
}

interface Ctx {
  state: GameState;
  faction: FactionId;
  stance: 'attack' | 'defend';
  /** 0 at start of mission, 1 at the turn limit. */
  urgency: number;
  ownObjectives: Hex[];
  enemies: Unit[];
  objectives: Hex[];
  supplyNet: Set<string>;
  threatCache: Map<string, number>;
  w: AiWeights;
}

function buildCtx(state: GameState, faction: FactionId, w: AiWeights): Ctx {
  const enemies = Object.values(state.units).filter((u) => u.faction !== faction);
  const objectives = allHexes(state.map).filter((h) => {
    const t = tileAt(state.map, h)!;
    return TERRAIN[t.terrain].capturable && (t.objective || TERRAIN[t.terrain].supplyIncome > 0);
  });
  const stance = state.attacker === faction ? 'attack' : 'defend';
  const tuned: AiWeights =
    stance === 'attack'
      ? { ...w, threat: w.threat * 0.6, aggression: w.aggression * 1.35, objective: w.objective * 1.5 }
      : { ...w, threat: w.threat * 1.1 };
  const ownObjectives = objectives.filter((h) => {
    const t = tileAt(state.map, h)!;
    return t.owner === faction && t.objective;
  });
  return {
    state,
    faction,
    stance,
    urgency: Math.min(1, state.turn / Math.max(1, state.turnLimit)),
    ownObjectives,
    enemies,
    objectives,
    supplyNet: computeSupplyNetwork(state, faction),
    threatCache: new Map(),
    w: tuned,
  };
}

/** Rough sum of damage enemies could inflict on `u` standing at `h` next turn. */
function threatAt(ctx: Ctx, u: Unit, h: Hex): number {
  const k = `${u.id}@${hexKey(h)}`;
  const cached = ctx.threatCache.get(k);
  if (cached !== undefined) return cached;
  let threat = 0;
  const ghost = { ...u, pos: h };
  for (const e of ctx.enemies) {
    const et = unitType(e.type);
    const reachR = attackRange(ctx.state, e).max + (et.traits.includes('indirect') ? 0 : Math.ceil(et.move * 0.8));
    if (hexDistance(e.pos, h) > reachR) continue;
    const fakeAttacker = { ...e, attacked: false, moved: false };
    const pv = previewAttack(ctx.state, fakeAttacker, ghost, e.pos);
    threat += pv.damage * 0.8;
  }
  ctx.threatCache.set(k, threat);
  return threat;
}

function coverScore(ctx: Ctx, h: Hex): number {
  const t = tileAt(ctx.state.map, h)!;
  return TERRAIN[t.terrain].defenseBonus + t.elevation * 0.08;
}

function objectiveScore(ctx: Ctx, u: Unit, h: Hex): number {
  const t = unitType(u.type);
  if (t.movementClass === 'naval') {
    // Ships close in on the nearest enemy.
    let best = Infinity;
    for (const e of ctx.enemies) best = Math.min(best, hexDistance(e.pos, h));
    return best === Infinity ? 0 : -best;
  }
  if (ctx.stance === 'defend' && ctx.ownObjectives.length) {
    // Defenders gravitate to the objective under the most pressure, then hunt nearby enemies.
    let bestScore = -Infinity;
    for (const o of ctx.ownObjectives) {
      let pressure = 0;
      for (const e of ctx.enemies) pressure += Math.max(0, 8 - hexDistance(e.pos, o));
      const s = -hexDistance(o, h) * (1 + pressure * 0.05);
      bestScore = Math.max(bestScore, s);
    }
    let nearestEnemy = Infinity;
    for (const e of ctx.enemies) nearestEnemy = Math.min(nearestEnemy, hexDistance(e.pos, h));
    // Stay within a short leash of the objectives; counterattack from there.
    return Math.max(bestScore, -3) - (nearestEnemy === Infinity ? 0 : Math.min(nearestEnemy, 6) * 0.15);
  }
  let best = Infinity;
  for (const o of ctx.objectives) {
    const tile = tileAt(ctx.state.map, o)!;
    if (tile.owner === ctx.faction) continue;
    const d = hexDistance(o, h) * (tile.objective ? 0.7 : 1);
    best = Math.min(best, d);
  }
  if (best === Infinity) {
    // Nothing left to capture: defend own objectives / hunt enemies.
    for (const e of ctx.enemies) best = Math.min(best, hexDistance(e.pos, h));
  }
  return best === Infinity ? 0 : -best;
}

function evaluate(ctx: Ctx, u: Unit, h: Hex, target: Unit | undefined): number {
  const { state, w } = ctx;
  const t = unitType(u.type);
  const tile = tileAt(state.map, h)!;
  const hpFrac = u.hp / maxHpOf(state, u);
  let score = 0;

  // Combat payoff.
  let hpAfter = u.hp;
  if (target) {
    const pv = previewAttack(state, u, target, h);
    const tv = unitType(target.type).cost / 100;
    score += pv.damage * w.damage * tv * w.aggression;
    if (pv.willKill) score += w.kill * tv + (target.generalId ? 40 : 0);
    score -= pv.counterDamage * w.counter * (t.cost / 100);
    if (pv.willBeKilled) score -= 200;
    score += pv.flankers * w.flank;
    hpAfter -= pv.counterDamage;
  }

  // Position quality.
  score += coverScore(ctx, h) * w.cover * (t.armored && ['forest', 'city'].includes(tile.terrain) ? 0.5 : 1);
  const threat = threatAt(ctx, { ...u, hp: hpAfter }, h);
  const fragility = 1 + (1 - hpFrac) * 1.5;
  const general = u.generalId ? w.generalPreservation : 1;
  score -= threat * w.threat * fragility * general;
  if (threat >= hpAfter) score -= 60 * general;

  // Artillery wants to stay out of contact.
  if (t.traits.includes('indirect')) {
    const near = ctx.enemies.some((e) => hexDistance(e.pos, h) <= 1);
    if (near) score -= 50;
  }

  // Objective pressure & capture.
  const capturable = TERRAIN[tile.terrain].capturable && tile.owner !== ctx.faction && t.traits.includes('captures');
  if (capturable) score += w.capture * (tile.objective ? 1.5 : 1);
  // Holding an owned objective is worth something to the defender.
  if (TERRAIN[tile.terrain].capturable && tile.owner === ctx.faction && tile.objective) {
    score += ctx.stance === 'defend' && t.traits.includes('captures') ? 55 : 15;
  }
  const urgency = ctx.stance === 'attack' ? 1 + ctx.urgency : 1;
  score += objectiveScore(ctx, u, h) * w.objective * urgency * (hpFrac < 0.35 ? -0.5 : 1);

  // Supply lines.
  if (t.movementClass !== 'naval' && !ctx.supplyNet.has(hexKey(h))) score -= w.supply;

  // Badly battered units retreat toward supply sources.
  if (hpFrac < 0.35 && !target) {
    let dSrc = Infinity;
    for (const o of ctx.objectives) {
      const ot = tileAt(state.map, o)!;
      if (ot.owner === ctx.faction) dSrc = Math.min(dSrc, hexDistance(o, h));
    }
    if (dSrc !== Infinity) score -= dSrc * 4;
  }
  return score;
}

/** Best (move, attack) for a single unit given the current state. */
export function planUnit(state: GameState, u: Unit, w: AiWeights = DEFAULT_WEIGHTS, ctx = buildCtx(state, u.faction, w)): AiPlan {
  const t = unitType(u.type);
  let best: AiPlan = { score: -Infinity };
  const consider = (h: Hex, move: boolean) => {
    const ghost = move ? { ...u, pos: h, moved: true } : u;
    let anyAttack = false;
    if (!u.attacked && moraleState(u.morale) !== 'chaos') {
      for (const e of ctx.enemies) {
        if (!canAttackFrom(state, ghost, e, h)) continue;
        anyAttack = true;
        const s = evaluate(ctx, u, h, e);
        if (s > best.score) best = { move: move ? h : undefined, attackTarget: e.id, score: s };
      }
    }
    const s = evaluate(ctx, u, h, undefined) - (anyAttack ? 5 : 0);
    if (s > best.score) best = { move: move ? h : undefined, score: s };
  };

  consider(u.pos, false);
  if (!u.moved && !u.attacked) {
    const reach = computeReach(state, u);
    for (const node of reach.values()) {
      if (!node.canStop || hexKey(node.hex) === hexKey(u.pos)) continue;
      consider(node.hex, true);
    }
  }
  // Indirect fire cannot move then shoot: prefer firing in place if it's good.
  if (t.traits.includes('indirect') && best.move && best.attackTarget) best.attackTarget = undefined;
  return best;
}

/** Order units so ranged fire softens targets first and fragile units act last. */
function actingOrder(state: GameState, faction: FactionId): Unit[] {
  const us = Object.values(state.units).filter((u) => u.faction === faction);
  const prio = (u: Unit) => {
    const t = unitType(u.type);
    if (t.traits.includes('indirect')) return 0;
    if (t.category === 'recon') return 1;
    if (t.armored) return 2;
    return 3;
  };
  return us.sort((a, b) => prio(a) - prio(b));
}

/**
 * Produce the AI's next command, or `endTurn`. Called repeatedly by the
 * controller so each step can be animated before the next is decided.
 */
export function nextAiCommand(state: GameState, faction: FactionId, w: AiWeights = DEFAULT_WEIGHTS, acted: Set<string> = new Set()): Command {
  const fac = state.factions[faction];

  // 1) Strategic spending at the start of the turn.
  const sCmd = strategicCommand(state, faction, acted);
  if (sCmd) return sCmd;

  // 2) Tactical unit actions.
  const ctx = buildCtx(state, faction, w);
  for (const u of actingOrder(state, faction)) {
    if (acted.has(u.id)) continue;
    if (u.attacked) {
      acted.add(u.id);
      continue;
    }
    // Reinforce badly hurt units that are safe-ish.
    const hpFrac = u.hp / maxHpOf(state, u);
    if (!u.moved && hpFrac < 0.45 && u.inSupply) {
      const cost = reinforceCost(state, u);
      if (cost > 0 && cost <= fac.supply * 0.6) {
        acted.add(u.id);
        return { type: 'reinforce', unitId: u.id };
      }
    }
    const plan = planUnit(state, u, w, ctx);
    if (plan.move) {
      if (!plan.attackTarget) acted.add(u.id);
      return { type: 'move', unitId: u.id, to: plan.move };
    }
    acted.add(u.id);
    if (plan.attackTarget) return { type: 'attack', unitId: u.id, targetId: plan.attackTarget };
  }

  // 3) Late-turn reserve deployment.
  const dCmd = deployCommand(state, faction);
  if (dCmd) return dCmd;
  return { type: 'endTurn' };
}

function strategicCommand(state: GameState, faction: FactionId, acted: Set<string>): Command | null {
  const fac = state.factions[faction];
  const enemy = otherFaction(faction);
  // Air strike: hit the highest-value cluster, avoiding flak.
  if (
    WEATHER[state.weather].airStrikesAllowed &&
    fac.airStrikesThisTurn < BALANCE.airStrikesPerTurn &&
    fac.supply >= BALANCE.airStrikeCost + 120 &&
    (fac.airStrikesThisTurn === 0 || fac.supply >= 400) &&
    !acted.has(`air${fac.airStrikesThisTurn}`)
  ) {
    let best: { h: Hex; v: number } | null = null;
    for (const e of Object.values(state.units)) {
      if (e.faction !== enemy) continue;
      const flak = Object.values(state.units).some(
        (o) => o.faction === enemy && hexDistance(o.pos, e.pos) <= 2 && unitType(o.type).traits.includes('aaCover'),
      );
      let v = unitType(e.type).cost * (flak ? 0.4 : 1) * (e.generalId ? 1.5 : 1);
      for (const n of mapNeighbors(state.map, e.pos)) {
        const o = Object.values(state.units).find((x) => x.pos.q === n.q && x.pos.r === n.r && x.faction === enemy);
        if (o) v += unitType(o.type).cost * 0.3;
      }
      if (e.hp <= BALANCE.airStrikeDamage) v *= 1.6;
      if (!best || v > best.v) best = { h: e.pos, v };
    }
    acted.add(`air${fac.airStrikesThisTurn}`);
    if (best && best.v > 180) return { type: 'airStrike', target: best.h };
  }
  // Attach special forces to a fresh compatible unit if rich.
  if (fac.supply > 400) {
    for (const u of Object.values(state.units)) {
      if (u.faction !== faction || u.specialForceId || u.moved || u.attacked || !u.inSupply) continue;
      const cat = unitType(u.type).category;
      const nat = unitType(u.type).nation;
      const sf = Object.values(SPECIAL_FORCES).find((s) => (s.nation === nat || s.nation === 'any') && s.attachTo.includes(cat));
      if (sf && fac.supply - sf.cost > 250 && !acted.has(`sf${u.id}`)) {
        acted.add(`sf${u.id}`);
        return { type: 'attachSpecialForce', unitId: u.id, specialForceId: sf.id };
      }
    }
  }
  return null;
}

function deployCommand(state: GameState, faction: FactionId): Command | null {
  const fac = state.factions[faction];
  const affordable = fac.reserves.filter((r) => r.cost <= fac.supply - 40).sort((a, b) => b.cost - a.cost);
  for (const r of affordable) {
    let best: { h: Hex; d: number } | null = null;
    for (const h of allHexes(state.map)) {
      if (!canDeployAt(state, faction, h, r.unitType)) continue;
      let d = Infinity;
      for (const e of Object.values(state.units)) if (e.faction !== faction) d = Math.min(d, hexDistance(e.pos, h));
      // Deploy near (but not on top of) the front.
      const score = Math.abs(d - 3);
      if (!best || score < best.d) best = { h, d: score };
    }
    if (best) return { type: 'deploy', reserveId: r.id, at: best.h };
  }
  return null;
}
