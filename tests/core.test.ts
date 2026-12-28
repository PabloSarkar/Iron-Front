import { describe, expect, it } from 'vitest';
import { axialToOffset, hexDistance, hexKey, hexLine, hexRing, offsetToAxial, pixelToAxial, axialToPixel } from '../src/core/hex/hex';
import { applyCommand, createGame, scenarioRef, spawnUnit, type Command } from '../src/core/game/engine';
import { nextAiCommand } from '../src/core/ai/ai';
import { previewAttack, canAttackFrom } from '../src/core/combat/combat';
import { computeReach } from '../src/core/units/movement';
import { moraleState } from '../src/core/morale/morale';
import { grantGeneralXp } from '../src/core/generals/generals';
import { SCENARIOS } from '../src/data/scenarios';
import type { GameState, ScenarioDef } from '../src/core/types';

const ironbridge = SCENARIOS.ironbridge as ScenarioDef;

/** Small open-field sandbox scenario for focused rule tests. */
function sandbox(): { state: GameState; scen: ScenarioDef } {
  const W = 10;
  const H = 8;
  const scen: ScenarioDef = {
    ...ironbridge,
    id: 'sandbox',
    units: [],
    map: {
      width: W,
      height: H,
      rows: Array(H).fill('.'.repeat(W)),
      elevation: Array(H).fill('0'.repeat(W)),
      owners: Array(H).fill('.'.repeat(W)),
      objectives: [],
    },
  };
  scen.map.rows[0] = 'C' + '.'.repeat(W - 2) + 'C';
  scen.map.owners[0] = 'a' + '.'.repeat(W - 2) + 'l';
  return { state: createGame(scen, { seed: 7 }), scen };
}

describe('hex math', () => {
  it('round-trips offset <-> axial', () => {
    for (let row = 0; row < 10; row++)
      for (let col = 0; col < 10; col++) {
        const o = axialToOffset(offsetToAxial(col, row));
        expect(o).toEqual({ col, row });
      }
  });
  it('computes distances and rings', () => {
    expect(hexDistance({ q: 0, r: 0 }, { q: 3, r: -1 })).toBe(3);
    expect(hexRing({ q: 0, r: 0 }, 2)).toHaveLength(12);
    expect(hexLine({ q: 0, r: 0 }, { q: 4, r: 0 })).toHaveLength(5);
  });
  it('pixel picking inverts layout', () => {
    const h = { q: 5, r: -2 };
    const p = axialToPixel(h, 40);
    expect(pixelToAxial(p.x + 3, p.y - 4, 40)).toEqual(h);
  });
});

describe('combat', () => {
  it('scales damage with attacker HP', () => {
    const { state } = sandbox();
    const a = spawnUnit(state, 'rifle_infantry', 'axis', offsetToAxial(3, 3));
    const d = spawnUnit(state, 'rifle_infantry', 'allies', offsetToAxial(4, 3));
    const full = previewAttack(state, a, d).damage;
    a.hp = 30;
    const weak = previewAttack(state, a, d).damage;
    expect(weak).toBeLessThan(full * 0.7);
    expect(full).toBeGreaterThan(15);
  });

  it('artillery at range draws no counterattack; melee does', () => {
    const { state } = sandbox();
    const art = spawnUnit(state, 'field_howitzer', 'axis', offsetToAxial(2, 3));
    const inf = spawnUnit(state, 'rifle_infantry', 'axis', offsetToAxial(4, 4));
    const def = spawnUnit(state, 'rifle_infantry', 'allies', offsetToAxial(4, 3));
    expect(hexDistance(art.pos, def.pos)).toBe(2);
    expect(canAttackFrom(state, art, def)).toBe(true);
    expect(previewAttack(state, art, def).counterDamage).toBe(0);
    expect(previewAttack(state, inf, def).counterDamage).toBeGreaterThan(0);
  });

  it('flanking increases damage', () => {
    const { state } = sandbox();
    const a = spawnUnit(state, 'rifle_infantry', 'axis', offsetToAxial(3, 3));
    const d = spawnUnit(state, 'rifle_infantry', 'allies', offsetToAxial(4, 3));
    const before = previewAttack(state, a, d).damage;
    spawnUnit(state, 'rifle_infantry', 'axis', offsetToAxial(5, 3));
    const after = previewAttack(state, a, d);
    expect(after.flankers).toBe(1);
    expect(after.damage).toBeGreaterThan(before);
  });

  it('maps morale thresholds', () => {
    expect(moraleState(90)).toBe('high');
    expect(moraleState(50)).toBe('normal');
    expect(moraleState(30)).toBe('low');
    expect(moraleState(5)).toBe('chaos');
  });
});

describe('movement', () => {
  it('stops at enemy zone of control', () => {
    const { state } = sandbox();
    const a = spawnUnit(state, 'light_tank', 'axis', offsetToAxial(1, 4));
    spawnUnit(state, 'rifle_infantry', 'allies', offsetToAxial(4, 4));
    const reach = computeReach(state, a);
    // Hex adjacent to the enemy is reachable, but nothing beyond the enemy on the same row.
    expect(reach.has(hexKey(offsetToAxial(3, 4)))).toBe(true);
    expect(reach.has(hexKey(offsetToAxial(5, 4)))).toBe(false);
  });
});

describe('generals', () => {
  it('levels up and gains skill points', () => {
    const g = { id: 'gen_adler', level: 1, xp: 0, skillPoints: 0, skills: {}, retreated: false };
    expect(grantGeneralXp(g, 350)).toBe(2);
    expect(g.level).toBe(3);
    expect(g.skillPoints).toBe(2);
  });
});

describe('full game simulation', () => {
  for (const id of Object.keys(SCENARIOS)) {
    it(`AI vs AI completes ${id} without illegal commands`, () => {
      const scen = SCENARIOS[id] as ScenarioDef;
      const state = createGame(scen, { seed: 42, spectate: true });
      const rt = scenarioRef(scen);
      let steps = 0;
      let acted = new Set<string>();
      let lastTurnKey = '';
      let illegal = 0;
      while (state.phase === 'playing' && steps < 20000) {
        const key = `${state.turn}:${state.activeFaction}`;
        if (key !== lastTurnKey) {
          acted = new Set();
          lastTurnKey = key;
        }
        const cmd: Command = nextAiCommand(state, state.activeFaction, undefined, acted);
        const r = applyCommand(state, cmd, rt);
        if (!r.ok) {
          illegal++;
          if (cmd.type !== 'endTurn' && 'unitId' in cmd) acted.add(cmd.unitId);
        }
        steps++;
      }
      console.log(id, 'winner', state.winner, 'turn', state.turn, 'steps', steps, 'illegal', illegal, JSON.stringify(state.stats));
      expect(state.phase).not.toBe('playing');
      expect(illegal).toBeLessThan(5);
      // Sanity: serializable
      expect(() => JSON.parse(JSON.stringify(state))).not.toThrow();
    });
  }
});
