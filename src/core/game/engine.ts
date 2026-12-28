/**
 * Game engine: the single authority that mutates GameState.
 * Every player/AI action is a serializable Command; applying it yields
 * GameEvents the renderer animates and the UI logs. No DOM/Pixi imports here.
 */
import { hexDistance, hexDirectionTo, hexKey, hexRange, offsetToAxial, type Hex } from '../hex/hex';
import { buildMap, inBounds, tileAt } from '../map/map';
import { canAttackFrom, maxHpOf, resolveAttack, type CombatOutcome } from '../combat/combat';
import { clampMorale } from '../morale/morale';
import { createGeneralState, grantGeneralXp, learnSkill } from '../generals/generals';
import { reinforceCost, supplyIncome, updateSupplyStatus } from '../supply/supply';
import { computeReach, effectiveMove, pathTo, unitAt } from '../units/movement';
import { rngRange } from '../rng';
import { BALANCE, GENERALS, MORALE, SPECIAL_FORCES, TERRAIN, WEATHER, unitType } from '../rules';
import { unitTraits } from '../modifiers/modifiers';
import type { FactionId, FactionState, GameState, LogEntry, ScenarioDef, Unit, WeatherId } from '../types';

export const SAVE_VERSION = 1;
export const FACTION_ORDER: FactionId[] = ['axis', 'allies'];

export const otherFaction = (f: FactionId): FactionId => (f === 'axis' ? 'allies' : 'axis');

// ---------------------------------------------------------------- commands & events

export type Command =
  | { type: 'move'; unitId: string; to: Hex }
  | { type: 'attack'; unitId: string; targetId: string }
  | { type: 'reinforce'; unitId: string }
  | { type: 'deploy'; reserveId: string; at: Hex }
  | { type: 'airStrike'; target: Hex }
  | { type: 'recon'; target: Hex }
  | { type: 'assignGeneral'; generalId: string; unitId: string }
  | { type: 'learnSkill'; generalId: string; skillId: string }
  | { type: 'attachSpecialForce'; unitId: string; specialForceId: string }
  | { type: 'endTurn' };

export interface AirHit {
  unitId: string;
  damage: number;
  killed: boolean;
}

export type GameEvent =
  | { type: 'moved'; unitId: string; path: Hex[] }
  | ({ type: 'combat' } & CombatOutcome)
  | { type: 'destroyed'; unitId: string; unitType: string; faction: FactionId; pos: Hex }
  | { type: 'captured'; hex: Hex; faction: FactionId; name?: string }
  | { type: 'reinforced'; unitId: string; hp: number; cost: number }
  | { type: 'deployed'; unitId: string; at: Hex }
  | { type: 'airStrike'; faction: FactionId; target: Hex; hits: AirHit[]; intercepted: boolean }
  | { type: 'recon'; faction: FactionId; target: Hex; radius: number }
  | { type: 'turnStart'; faction: FactionId; turn: number; weather: WeatherId; income: number }
  | { type: 'generalLevelUp'; generalId: string; level: number }
  | { type: 'generalRetreated'; generalId: string }
  | { type: 'generalAssigned'; generalId: string; unitId: string }
  | { type: 'skillLearned'; generalId: string; skillId: string }
  | { type: 'specialForceAttached'; unitId: string; specialForceId: string }
  | { type: 'gameOver'; winner: FactionId; stars: number }
  | { type: 'achievement'; id: string };

export type CommandResult = { ok: true; events: GameEvent[] } | { ok: false; error: string; events: [] };

const fail = (error: string): CommandResult => ({ ok: false, error, events: [] });

// ---------------------------------------------------------------- setup

export interface NewGameOptions {
  seed?: number;
  /** Overrides scenario's player faction. */
  playerFaction?: FactionId;
  /** Both sides AI (attract mode / balance testing). */
  spectate?: boolean;
}

export function createGame(scenario: ScenarioDef, opts: NewGameOptions = {}): GameState {
  const player = opts.playerFaction ?? scenario.playerFaction;
  const map = buildMap(scenario.map);
  const factions = {} as Record<FactionId, FactionState>;
  const generals: GameState['generals'] = {};
  for (const f of FACTION_ORDER) {
    const fd = scenario.factions[f];
    factions[f] = {
      id: f,
      nation: fd.nation,
      supply: fd.supply,
      controller: !opts.spectate && f === player ? 'human' : 'ai',
      airStrikesThisTurn: 0,
      reconThisTurn: 0,
      reconRevealed: [],
      reserves: fd.reserves.map((r) => ({ ...r })),
      coNations: fd.coNations ? [...fd.coNations] : undefined,
    };
    for (const g of fd.generals) generals[g] = createGeneralState(g, f);
  }
  const state: GameState = {
    version: SAVE_VERSION,
    scenarioId: scenario.id,
    attacker: scenario.victory.attacker,
    turnLimit: scenario.turnLimit,
    turn: 1,
    activeFaction: FACTION_ORDER[0],
    phase: 'playing',
    winner: null,
    map,
    units: {},
    factions,
    generals,
    weather: scenario.weather[0] ?? 'clear',
    rngState: (opts.seed ?? 0x1f2e3d) | 0,
    nextUnitSeq: 1,
    stats: {
      unitsLost: { axis: 0, allies: 0 },
      unitsKilled: { axis: 0, allies: 0 },
      airStrikes: { axis: 0, allies: 0 },
      damageDealt: { axis: 0, allies: 0 },
    },
    log: [],
  };
  for (const s of scenario.units) {
    const u = spawnUnit(state, s.type, s.faction, offsetToAxial(s.col, s.row), s.specialForce);
    if (s.hp !== undefined) u.hp = Math.min(u.hp, s.hp);
    if (s.general && generals[s.general]) assignGeneral(state, s.general, u.id);
  }
  for (const f of FACTION_ORDER) updateSupplyStatus(state, f);
  startTurn(state, state.activeFaction, scenarioRef(scenario), []);
  return state;
}

/** Scenario data needed at runtime (weather schedule, objectives) — kept outside the save to keep saves small. */
export interface ScenarioRuntime {
  weather: WeatherId[];
  turnLimit: number;
  starTurns: [number, number, number];
  attacker: FactionId;
}

export const scenarioRef = (s: ScenarioDef): ScenarioRuntime => ({
  weather: s.weather,
  turnLimit: s.turnLimit,
  starTurns: s.starTurns,
  attacker: s.victory.attacker,
});

export function spawnUnit(state: GameState, type: string, faction: FactionId, pos: Hex, specialForceId?: string): Unit {
  const t = unitType(type);
  const id = `u${state.nextUnitSeq++}`;
  const u: Unit = {
    id,
    type,
    faction,
    pos,
    hp: t.maxHp,
    morale: MORALE.start,
    entrenchment: 0,
    xp: 0,
    moved: false,
    attacked: false,
    movePointsLeft: t.move,
    facing: faction === 'axis' ? 0 : 3,
    inSupply: true,
    encircled: false,
    specialForceId,
  };
  state.units[id] = u;
  u.hp = maxHpOf(state, u);
  u.movePointsLeft = effectiveMove(state, u);
  return u;
}

function log(state: GameState, text: string, kind: LogEntry['kind'] = 'info'): void {
  state.log.push({ turn: state.turn, faction: state.activeFaction, text, kind });
  if (state.log.length > 200) state.log.splice(0, state.log.length - 200);
}

function assignGeneral(state: GameState, generalId: string, unitId: string): void {
  const g = state.generals[generalId];
  const u = state.units[unitId];
  if (g.assignedUnit && state.units[g.assignedUnit]) state.units[g.assignedUnit].generalId = undefined;
  g.assignedUnit = unitId;
  u.generalId = generalId;
}

const unitName = (u: Unit): string => {
  const sf = u.specialForceId ? SPECIAL_FORCES[u.specialForceId] : undefined;
  return sf ? sf.name : unitType(u.type).name;
};

// ---------------------------------------------------------------- turn flow

function startTurn(state: GameState, faction: FactionId, rt: ScenarioRuntime, events: GameEvent[]): void {
  const f = state.factions[faction];
  f.airStrikesThisTurn = 0;
  f.reconThisTurn = 0;
  f.reconRevealed = [];
  if (faction === FACTION_ORDER[0]) state.weather = rt.weather[(state.turn - 1) % Math.max(1, rt.weather.length)] ?? 'clear';
  const income = state.turn === 1 && faction === FACTION_ORDER[0] && state.log.length === 0 ? 0 : supplyIncome(state, faction);
  f.supply += income;
  updateSupplyStatus(state, faction);
  for (const u of Object.values(state.units)) {
    if (u.faction !== faction) continue;
    u.moved = false;
    u.attacked = false;
    u.movePointsLeft = effectiveMove(state, u);
    // Morale drift: recover toward baseline in supply, decay outside it.
    if (u.encircled) u.morale = clampMorale(u.morale - BALANCE.encircledMoraleHit);
    else if (!u.inSupply) u.morale = clampMorale(u.morale - BALANCE.outOfSupplyMoraleHit);
    else if (u.morale < MORALE.start + 10) u.morale = clampMorale(Math.min(MORALE.start + 10, u.morale + BALANCE.inSupplyMoraleGain));
    // A general's presence steadies nearby troops.
    if (u.generalId) {
      for (const o of Object.values(state.units)) {
        if (o.faction === faction && o.id !== u.id && hexDistance(o.pos, u.pos) <= 1) o.morale = clampMorale(o.morale + 3);
      }
    }
  }
  events.push({ type: 'turnStart', faction, turn: state.turn, weather: state.weather, income });
  log(state, `Turn ${state.turn} — ${faction === 'axis' ? 'Axis' : 'Allied'} command. Weather: ${WEATHER[state.weather].name}. Supply +${income}.`, 'system');
}

function endTurn(state: GameState, rt: ScenarioRuntime, events: GameEvent[]): void {
  const cur = state.activeFaction;
  for (const u of Object.values(state.units)) {
    if (u.faction !== cur) continue;
    if (!u.moved && !u.attacked) u.entrenchment = Math.min(BALANCE.entrenchMax, u.entrenchment + 1);
  }
  const idx = FACTION_ORDER.indexOf(cur);
  const next = FACTION_ORDER[(idx + 1) % FACTION_ORDER.length];
  if (idx === FACTION_ORDER.length - 1) state.turn++;
  state.activeFaction = next;
  if (state.turn > rt.turnLimit) {
    finish(state, otherFaction(rt.attacker), rt, events);
    return;
  }
  startTurn(state, next, rt, events);
}

// ---------------------------------------------------------------- victory

export function objectivesHeld(state: GameState, faction: FactionId): { held: number; total: number } {
  let held = 0;
  let total = 0;
  for (const t of state.map.tiles) {
    if (!t.objective) continue;
    total++;
    if (t.owner === faction) held++;
  }
  return { held, total };
}

function checkVictory(state: GameState, rt: ScenarioRuntime, events: GameEvent[]): void {
  if (state.phase !== 'playing') return;
  const { held, total } = objectivesHeld(state, rt.attacker);
  if (total > 0 && held === total) return finish(state, rt.attacker, rt, events);
  for (const f of FACTION_ORDER) {
    const alive = Object.values(state.units).some((u) => u.faction === f);
    const canDeploy = state.factions[f].reserves.some((r) => r.cost <= state.factions[f].supply);
    if (!alive && !canDeploy) return finish(state, otherFaction(f), rt, events);
  }
}

function finish(state: GameState, winner: FactionId, rt: ScenarioRuntime, events: GameEvent[]): void {
  state.winner = winner;
  const human = FACTION_ORDER.find((f) => state.factions[f].controller === 'human');
  state.phase = human === undefined || human === winner ? 'victory' : 'defeat';
  let stars = 0;
  if (winner === rt.attacker) {
    const [s3, s2] = rt.starTurns;
    stars = state.turn <= s3 ? 3 : state.turn <= s2 ? 2 : 1;
  } else {
    stars = state.stats.unitsLost[winner] === 0 ? 3 : state.stats.unitsLost[winner] <= 2 ? 2 : 1;
  }
  events.push({ type: 'gameOver', winner, stars });
  log(state, `${winner === 'axis' ? 'Axis' : 'Allied'} victory! (${'★'.repeat(stars)})`, 'system');
  if (human === winner) {
    events.push({ type: 'achievement', id: 'ACH_FIRST_VICTORY' });
    if (stars === 3) events.push({ type: 'achievement', id: 'ACH_THREE_STARS' });
    if (state.stats.unitsLost[winner] === 0) events.push({ type: 'achievement', id: 'ACH_FLAWLESS' });
  }
}

// ---------------------------------------------------------------- unit removal

function destroyUnit(state: GameState, u: Unit, killer: FactionId, events: GameEvent[]): void {
  delete state.units[u.id];
  state.stats.unitsLost[u.faction]++;
  state.stats.unitsKilled[killer]++;
  events.push({ type: 'destroyed', unitId: u.id, unitType: u.type, faction: u.faction, pos: u.pos });
  log(state, `${unitName(u)} destroyed!`, 'combat');
  if (u.generalId) {
    const g = state.generals[u.generalId];
    g.retreated = true;
    g.assignedUnit = undefined;
    events.push({ type: 'generalRetreated', generalId: g.id });
    log(state, `General ${GENERALS[g.id]?.name} has been forced to retreat from the front.`, 'general');
  }
}

function awardXp(state: GameState, u: Unit, xp: number, events: GameEvent[]): void {
  if (!u.generalId) return;
  const g = state.generals[u.generalId];
  const lv = grantGeneralXp(g, xp);
  if (lv > 0) {
    events.push({ type: 'generalLevelUp', generalId: g.id, level: g.level });
    log(state, `General ${GENERALS[g.id]?.name} reached level ${g.level}!`, 'general');
    if (g.level >= 5 && state.factions[u.faction].controller === 'human') events.push({ type: 'achievement', id: 'ACH_VETERAN_GENERAL' });
  }
}

// ---------------------------------------------------------------- command dispatch

export function applyCommand(state: GameState, cmd: Command, rt: ScenarioRuntime): CommandResult {
  if (state.phase !== 'playing') return fail('The battle is over.');
  const events: GameEvent[] = [];
  const fac = state.factions[state.activeFaction];

  switch (cmd.type) {
    case 'move': {
      const u = state.units[cmd.unitId];
      if (!u || u.faction !== state.activeFaction) return fail('Not your unit.');
      if (u.attacked) return fail('Unit has already attacked.');
      const reach = computeReach(state, u);
      const node = reach.get(hexKey(cmd.to));
      if (!node || !node.canStop || hexKey(cmd.to) === hexKey(u.pos)) return fail('Cannot move there.');
      const path = pathTo(reach, cmd.to)!;
      u.facing = hexDirectionTo(path[path.length - 2] ?? u.pos, cmd.to);
      u.pos = cmd.to;
      u.movePointsLeft = Math.max(0, u.movePointsLeft - node.cost);
      u.moved = true;
      u.entrenchment = 0;
      events.push({ type: 'moved', unitId: u.id, path });
      const tile = tileAt(state.map, cmd.to)!;
      if (TERRAIN[tile.terrain].capturable && tile.owner !== u.faction && unitTraits(state, u).has('captures')) {
        tile.owner = u.faction;
        events.push({ type: 'captured', hex: cmd.to, faction: u.faction, name: tile.name });
        log(state, `${tile.name ?? TERRAIN[tile.terrain].name} captured by ${u.faction === 'axis' ? 'Axis' : 'Allied'} forces.`, 'capture');
        u.morale = clampMorale(u.morale + 8);
      }
      updateSupplyStatus(state, 'axis');
      updateSupplyStatus(state, 'allies');
      checkVictory(state, rt, events);
      return { ok: true, events };
    }

    case 'attack': {
      const a = state.units[cmd.unitId];
      const d = state.units[cmd.targetId];
      if (!a || !d || a.faction !== state.activeFaction) return fail('Invalid attack.');
      if (!canAttackFrom(state, a, d)) return fail('Target not in range.');
      a.facing = hexDirectionTo(a.pos, d.pos);
      d.facing = hexDirectionTo(d.pos, a.pos);
      const out = resolveAttack(state, a, d);
      events.push({ type: 'combat', ...out });
      state.stats.damageDealt[a.faction] += out.damage;
      state.stats.damageDealt[d.faction] += out.counterDamage;
      log(state, `${unitName(a)} hits ${unitName(d)} for ${out.damage}${out.counterDamage ? `, takes ${out.counterDamage} in return` : ''}.`, 'combat');
      awardXp(state, a, out.damage * 0.6 + (out.killed ? 30 : 0), events);
      awardXp(state, d, out.counterDamage * 0.6, events);
      for (const s of out.splash) if (s.killed && state.units[s.unitId]) destroyUnit(state, state.units[s.unitId], a.faction, events);
      if (out.killed) destroyUnit(state, d, a.faction, events);
      if (out.counterKilled) destroyUnit(state, a, d.faction, events);
      updateSupplyStatus(state, 'axis');
      updateSupplyStatus(state, 'allies');
      checkVictory(state, rt, events);
      return { ok: true, events };
    }

    case 'reinforce': {
      const u = state.units[cmd.unitId];
      if (!u || u.faction !== state.activeFaction) return fail('Not your unit.');
      if (u.attacked || u.moved) return fail('Unit must be fresh this turn to reinforce.');
      if (!u.inSupply) return fail('Unit is cut off from supply.');
      const cost = reinforceCost(state, u);
      if (cost === 0) return fail('Unit is at full strength.');
      if (fac.supply < cost) return fail(`Not enough supply (${cost} needed).`);
      fac.supply -= cost;
      u.hp = maxHpOf(state, u);
      u.morale = clampMorale(u.morale + 10);
      u.moved = true;
      u.attacked = true;
      u.movePointsLeft = 0;
      events.push({ type: 'reinforced', unitId: u.id, hp: u.hp, cost });
      log(state, `${unitName(u)} reinforced to full strength (−${cost} supply).`, 'supply');
      return { ok: true, events };
    }

    case 'deploy': {
      const idx = fac.reserves.findIndex((r) => r.id === cmd.reserveId);
      if (idx < 0) return fail('Reserve not available.');
      const r = fac.reserves[idx];
      if (fac.supply < r.cost) return fail('Not enough supply.');
      if (!canDeployAt(state, state.activeFaction, cmd.at, r.unitType)) return fail('Cannot deploy there.');
      fac.supply -= r.cost;
      fac.reserves.splice(idx, 1);
      const u = spawnUnit(state, r.unitType, state.activeFaction, cmd.at, r.specialForce);
      u.moved = true;
      u.attacked = true;
      u.movePointsLeft = 0;
      events.push({ type: 'deployed', unitId: u.id, at: cmd.at });
      log(state, `${unitName(u)} deployed from reserve (−${r.cost} supply).`, 'supply');
      return { ok: true, events };
    }

    case 'airStrike': {
      if (!WEATHER[state.weather].airStrikesAllowed) return fail('Aircraft are grounded by the weather.');
      if (fac.airStrikesThisTurn >= BALANCE.airStrikesPerTurn) return fail('No more sorties available this turn.');
      if (fac.supply < BALANCE.airStrikeCost) return fail('Not enough supply.');
      if (!inBounds(state.map, cmd.target)) return fail('Invalid target.');
      fac.supply -= BALANCE.airStrikeCost;
      fac.airStrikesThisTurn++;
      state.stats.airStrikes[state.activeFaction]++;
      const enemy = otherFaction(state.activeFaction);
      const aaCovered = Object.values(state.units).some(
        (u) => u.faction === enemy && hexDistance(u.pos, cmd.target) <= 2 && unitTraits(state, u).has('aaCover'),
      );
      const hits: AirHit[] = [];
      for (const h of hexRange(cmd.target, 1)) {
        const u = unitAt(state, h);
        if (!u || u.faction !== enemy) continue;
        const center = hexKey(h) === hexKey(cmd.target);
        const t = unitType(u.type);
        const tile = tileAt(state.map, u.pos)!;
        let dmg = BALANCE.airStrikeDamage * (center ? 1 : 0.4) * (t.armored ? 0.8 : 1) * (aaCovered ? 0.5 : 1);
        dmg *= 1 - Math.max(0, TERRAIN[tile.terrain].defenseBonus) * 0.5;
        dmg = Math.min(u.hp, Math.max(1, Math.round(dmg * rngRange(state, 0.85, 1.15))));
        u.hp -= dmg;
        u.morale = clampMorale(u.morale - (center ? 12 : 5));
        hits.push({ unitId: u.id, damage: dmg, killed: u.hp <= 0 });
      }
      events.push({ type: 'airStrike', faction: state.activeFaction, target: cmd.target, hits, intercepted: aaCovered });
      log(state, `Air strike${aaCovered ? ' (heavy flak!)' : ''} — ${hits.length} unit(s) hit.`, 'combat');
      for (const h of hits) if (h.killed) destroyUnit(state, state.units[h.unitId], state.activeFaction, events);
      if (state.stats.airStrikes[state.activeFaction] >= 10 && fac.controller === 'human') events.push({ type: 'achievement', id: 'ACH_AIR_SUPERIORITY' });
      checkVictory(state, rt, events);
      return { ok: true, events };
    }

    case 'recon': {
      if (fac.reconThisTurn >= BALANCE.reconPerTurn) return fail('No recon flights left this turn.');
      if (fac.supply < BALANCE.reconCost) return fail('Not enough supply.');
      if (!inBounds(state.map, cmd.target)) return fail('Invalid target.');
      fac.supply -= BALANCE.reconCost;
      fac.reconThisTurn++;
      const keys = hexRange(cmd.target, BALANCE.reconRadius).filter((h) => inBounds(state.map, h)).map(hexKey);
      fac.reconRevealed = [...new Set([...fac.reconRevealed, ...keys])];
      events.push({ type: 'recon', faction: state.activeFaction, target: cmd.target, radius: BALANCE.reconRadius });
      log(state, `Reconnaissance flight over the front (−${BALANCE.reconCost} supply).`, 'supply');
      return { ok: true, events };
    }

    case 'assignGeneral': {
      const g = state.generals[cmd.generalId];
      const u = state.units[cmd.unitId];
      const gd = GENERALS[cmd.generalId];
      if (!g || !u || !gd || u.faction !== state.activeFaction) return fail('Invalid assignment.');
      if (unitType(u.type).nation !== gd.nation) return fail(`${gd.name} can only command units of his own nation.`);
      if (g.retreated) return fail('This general has retreated from the front.');
      if (g.assignedUnit && state.units[g.assignedUnit]) return fail('General already commands a unit.');
      if (u.generalId) return fail('Unit already has a commander.');
      if (u.moved || u.attacked) return fail('Unit must be fresh this turn.');
      assignGeneral(state, g.id, u.id);
      u.moved = true;
      u.movePointsLeft = 0;
      events.push({ type: 'generalAssigned', generalId: g.id, unitId: u.id });
      log(state, `General ${gd.name} takes command of ${unitName(u)}.`, 'general');
      return { ok: true, events };
    }

    case 'learnSkill': {
      const g = state.generals[cmd.generalId];
      if (!g) return fail('Unknown general.');
      const gd = GENERALS[cmd.generalId];
      if ((g.faction ?? state.activeFaction) !== state.activeFaction || !gd) return fail('Not your general.');
      const r = learnSkill(state, cmd.generalId, cmd.skillId);
      if (!r.ok) return fail(r.reason);
      events.push({ type: 'skillLearned', generalId: g.id, skillId: cmd.skillId });
      return { ok: true, events };
    }

    case 'attachSpecialForce': {
      const u = state.units[cmd.unitId];
      const sf = SPECIAL_FORCES[cmd.specialForceId];
      if (!u || !sf || u.faction !== state.activeFaction) return fail('Invalid attachment.');
      if (u.specialForceId) return fail('Unit already has special forces attached.');
      if (sf.nation !== 'any' && sf.nation !== unitType(u.type).nation) return fail('Wrong nation.');
      if (!sf.attachTo.includes(unitType(u.type).category)) return fail('Incompatible unit type.');
      if (!u.inSupply) return fail('Unit must be in supply.');
      if (u.moved || u.attacked) return fail('Unit must be fresh this turn.');
      if (fac.supply < sf.cost) return fail('Not enough supply.');
      const prevMax = maxHpOf(state, u);
      fac.supply -= sf.cost;
      u.specialForceId = sf.id;
      u.hp = Math.round((u.hp / prevMax) * maxHpOf(state, u));
      u.moved = true;
      u.attacked = true;
      u.movePointsLeft = 0;
      events.push({ type: 'specialForceAttached', unitId: u.id, specialForceId: sf.id });
      log(state, `${sf.name} attached (−${sf.cost} supply).`, 'supply');
      return { ok: true, events };
    }

    case 'endTurn': {
      endTurn(state, rt, events);
      checkVictory(state, rt, events);
      return { ok: true, events };
    }
  }
}

export function canDeployAt(state: GameState, faction: FactionId, at: Hex, type: string): boolean {
  const tile = tileAt(state.map, at);
  if (!tile || tile.owner !== faction || !TERRAIN[tile.terrain].supplySource) return false;
  if (unitAt(state, at)) return false;
  const t = unitType(type);
  return TERRAIN[tile.terrain].moveCost[t.movementClass] !== null;
}

export function deployHexes(state: GameState, faction: FactionId, type: string): Hex[] {
  const out: Hex[] = [];
  for (let row = 0; row < state.map.height; row++)
    for (let col = 0; col < state.map.width; col++) {
      const h = offsetToAxial(col, row);
      if (canDeployAt(state, faction, h, type)) out.push(h);
    }
  return out;
}
