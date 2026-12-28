/**
 * Scenario authoring script: lays out designer-placed settlements, rivers and
 * forces, runs the procedural terrain generator, and writes scenario JSON to
 * src/data/scenarios. Re-run with `npm run gen:maps` after tweaking.
 * Generated JSON is committed and may be hand-edited afterwards.
 */
import { writeFileSync } from 'node:fs';
import { generateMap, type GenParams } from '../src/core/map/generator.ts';

type Faction = 'axis' | 'allies';
interface Spawn {
  type: string;
  col: number;
  row: number;
  faction: Faction;
  general?: string;
  specialForce?: string;
  hp?: number;
}

const FOOT_BLOCK = new Set(['s', 'm', '~']);
const NAVAL_OK = new Set(['s', 'b']);
const WHEELS_BLOCK = new Set(['s', 'm', '~', 'w']);

function place(rows: string[], taken: Set<string>, s: Spawn): Spawn {
  const naval = s.type === 'destroyer' || s.type === 'battleship';
  const wheeled = ['armored_car', 'field_howitzer', 'rocket_artillery', 'aa_gun'].includes(s.type);
  const ok = (c: number, r: number) => {
    if (r < 0 || c < 0 || r >= rows.length || c >= rows[0].length) return false;
    if (taken.has(`${c},${r}`)) return false;
    const t = rows[r][c];
    if (naval) return NAVAL_OK.has(t) && t === 's';
    if (t === 'm' && s.type !== 'rifle_infantry' && s.type !== 'assault_engineers') return false;
    return wheeled ? !WHEELS_BLOCK.has(t) : !FOOT_BLOCK.has(t);
  };
  for (let rad = 0; rad < 8; rad++)
    for (let dr = -rad; dr <= rad; dr++)
      for (let dc = -rad; dc <= rad; dc++) {
        if (Math.max(Math.abs(dr), Math.abs(dc)) !== rad) continue;
        const c = s.col + dc;
        const r = s.row + dr;
        if (ok(c, r)) {
          taken.add(`${c},${r}`);
          return { ...s, col: c, row: r };
        }
      }
  throw new Error(`Could not place ${s.type} near ${s.col},${s.row}`);
}

function build(id: string, meta: Record<string, unknown>, gen: GenParams, spawns: Spawn[]) {
  const map = generateMap(gen);
  const taken = new Set<string>();
  const units = spawns.map((s) => place(map.rows, taken, s));
  const scenario = {
    id,
    ...meta,
    map: { width: gen.width, height: gen.height, ...map },
    units,
  };
  const file = new URL(`../src/data/scenarios/${id}.json`, import.meta.url);
  writeFileSync(file, JSON.stringify(scenario, null, 1) + '\n');
  console.log(`wrote ${id}: ${gen.width}x${gen.height}, ${units.length} units`);
  console.log(map.rows.join('\n'));
}

// ------------------------------------------------------------------ Scenario 1
// Operation Ironbridge (1941): an Axis spearhead must force the Selva river and
// seize the industrial district of Dravsk before the defenders dig in.
build(
  'ironbridge',
  {
    name: 'Operation Ironbridge',
    subtitle: 'Summer 1941 — The Selva Crossing',
    briefing:
      'Your armored spearhead has reached the Selva river. Two bridges still stand. Seize the river town of Dravsk, the rail hub of Novy Brod and the Krasnaya Stal works before enemy reserves arrive. Use artillery to soften defenders, flank to break their morale, and keep your columns inside the supply network.',
    year: 1941,
    turnLimit: 16,
    starTurns: [9, 12, 16],
    playerFaction: 'axis',
    victory: { attacker: 'axis' },
    weather: ['clear', 'clear', 'overcast', 'clear', 'rain', 'rain', 'overcast', 'clear', 'clear', 'fog', 'clear', 'overcast'],
    factions: {
      axis: {
        nation: 'germany',
        supply: 300,
        generals: ['gen_adler', 'gen_reinholt', 'gen_vogt'],
        reserves: [
          { id: 'r1', unitType: 'medium_tank', cost: 150 },
          { id: 'r2', unitType: 'rifle_infantry', cost: 60 },
          { id: 'r3', unitType: 'field_howitzer', cost: 120 },
          { id: 'r4', unitType: 'heavy_tank', cost: 300, specialForce: 'sf_tiger' },
        ],
      },
      allies: {
        nation: 'ussr',
        supply: 200,
        generals: ['gen_orlov', 'gen_volkova'],
        reserves: [
          { id: 'r1', unitType: 'rifle_infantry', cost: 60 },
          { id: 'r2', unitType: 'at_gun', cost: 80 },
          { id: 'r3', unitType: 'light_tank', cost: 100 },
        ],
      },
    },
  },
  {
    seed: 1941,
    width: 24,
    height: 16,
    rivers: [
      [
        [10, 0],
        [9, 5],
        [11, 9],
        [10, 15],
      ],
    ],
    settlements: [
      { col: 2, row: 8, name: 'Kaltbrunn', kind: 'city', owner: 'a' },
      { col: 3, row: 3, name: 'Felsdorf', kind: 'factory', owner: 'a' },
      { col: 13, row: 7, name: 'Dravsk', kind: 'city', owner: 'l', objective: true },
      { col: 19, row: 3, name: 'Novy Brod', kind: 'city', owner: 'l', objective: true },
      { col: 20, row: 12, name: 'Krasnaya Stal', kind: 'factory', owner: 'l', objective: true },
      { col: 15, row: 10, name: 'Hill 214', kind: 'fortification', owner: 'l' },
      { col: 22, row: 7, name: 'Lesnoy', kind: 'city', owner: 'l' },
    ],
    roads: [
      [0, 2],
      [1, 0],
      [1, 3],
      [2, 3],
      [2, 5],
      [5, 4],
      [2, 6],
      [3, 6],
      [4, 6],
    ],
    forest: 0.35,
    hills: 0.35,
    marsh: 0.3,
  },
  [
    // Axis spearhead (west bank)
    { type: 'medium_tank', col: 6, row: 7, faction: 'axis', general: 'gen_adler' },
    { type: 'light_tank', col: 6, row: 4, faction: 'axis' },
    { type: 'armored_car', col: 7, row: 10, faction: 'axis' },
    { type: 'rifle_infantry', col: 7, row: 6, faction: 'axis', general: 'gen_vogt' },
    { type: 'rifle_infantry', col: 7, row: 9, faction: 'axis' },
    { type: 'assault_engineers', col: 6, row: 8, faction: 'axis' },
    { type: 'field_howitzer', col: 4, row: 7, faction: 'axis', general: 'gen_reinholt' },
    { type: 'field_howitzer', col: 5, row: 5, faction: 'axis' },
    { type: 'tank_destroyer', col: 5, row: 10, faction: 'axis' },
    { type: 'aa_gun', col: 3, row: 8, faction: 'axis' },
    // Soviet defense (east bank)
    { type: 'rifle_infantry', col: 13, row: 7, faction: 'allies', general: 'gen_orlov' },
    { type: 'rifle_infantry', col: 12, row: 5, faction: 'allies' },
    { type: 'rifle_infantry', col: 12, row: 10, faction: 'allies' },
    { type: 'at_gun', col: 13, row: 8, faction: 'allies' },
    { type: 'rifle_infantry', col: 15, row: 10, faction: 'allies' },
    { type: 'light_tank', col: 16, row: 6, faction: 'allies' },
    { type: 'medium_tank', col: 18, row: 8, faction: 'allies' },
    { type: 'rocket_artillery', col: 17, row: 5, faction: 'allies', general: 'gen_volkova', specialForce: 'sf_katyusha' },
    { type: 'field_howitzer', col: 18, row: 10, faction: 'allies' },
    { type: 'rifle_infantry', col: 19, row: 3, faction: 'allies' },
    { type: 'rifle_infantry', col: 20, row: 12, faction: 'allies', specialForce: 'sf_guards' },
    { type: 'aa_gun', col: 19, row: 6, faction: 'allies' },
  ],
);

// ------------------------------------------------------------------ Scenario 2
// The Steppe Cauldron (1943): a 40x30 theater. Soviet fronts converge to encircle
// an Axis salient anchored on the port of Varnograd and the Tyrlov works.
build(
  'steppe_cauldron',
  {
    name: 'The Steppe Cauldron',
    subtitle: 'Winter 1943 — Closing the Ring',
    briefing:
      'An Axis salient juts deep into the steppe, anchored on the port of Varnograd and the Tyrlov tractor works. Strike from north and east, cut the roads, and close the ring. Encircled enemies lose supply and morale every turn — use that. Enemy battleships cover the coast: bring anti-air and watch the shoreline.',
    year: 1943,
    turnLimit: 26,
    starTurns: [15, 20, 26],
    playerFaction: 'allies',
    victory: { attacker: 'allies' },
    weather: ['snow', 'overcast', 'snow', 'clear', 'clear', 'overcast', 'snow', 'fog', 'clear', 'overcast', 'snow', 'clear'],
    factions: {
      axis: {
        nation: 'germany',
        supply: 350,
        generals: ['gen_adler', 'gen_reinholt', 'gen_vogt'],
        reserves: [
          { id: 'r1', unitType: 'heavy_tank', cost: 300, specialForce: 'sf_tiger' },
          { id: 'r2', unitType: 'rifle_infantry', cost: 60 },
          { id: 'r3', unitType: 'at_gun', cost: 80 },
          { id: 'r4', unitType: 'medium_tank', cost: 150 },
          { id: 'r5', unitType: 'assault_engineers', cost: 200, specialForce: 'sf_brandenburg' },
        ],
      },
      allies: {
        nation: 'ussr',
        supply: 450,
        generals: ['gen_orlov', 'gen_volkova', 'gen_baranov'],
        reserves: [
          { id: 'r1', unitType: 'medium_tank', cost: 150 },
          { id: 'r2', unitType: 'medium_tank', cost: 150 },
          { id: 'r3', unitType: 'rifle_infantry', cost: 60 },
          { id: 'r4', unitType: 'rifle_infantry', cost: 160, specialForce: 'sf_guards' },
          { id: 'r5', unitType: 'rocket_artillery', cost: 300, specialForce: 'sf_katyusha' },
          { id: 'r6', unitType: 'heavy_tank', cost: 240 },
        ],
      },
    },
  },
  {
    seed: 1943,
    width: 40,
    height: 30,
    sea: { edge: 'south', depth: 5 },
    rivers: [
      [
        [14, 0],
        [16, 7],
        [13, 14],
        [15, 20],
        [13, 25],
      ],
      [
        [39, 9],
        [31, 12],
        [24, 11],
        [16, 7],
      ],
    ],
    mountains: [[33, 18, 36, 21]],
    settlements: [
      { col: 22, row: 23, name: 'Varnograd', kind: 'city', owner: 'a', objective: true },
      { col: 25, row: 16, name: 'Tyrlov Works', kind: 'factory', owner: 'a', objective: true },
      { col: 19, row: 18, name: 'Belaya', kind: 'city', owner: 'a', objective: true },
      { col: 28, row: 20, name: 'Kursa', kind: 'city', owner: 'a' },
      { col: 22, row: 13, name: 'Redoubt Ostrov', kind: 'fortification', owner: 'a' },
      { col: 8, row: 22, name: 'Port Selin', kind: 'city', owner: 'a' },
      { col: 6, row: 4, name: 'Zarya', kind: 'city', owner: 'l' },
      { col: 18, row: 3, name: 'Volokh', kind: 'factory', owner: 'l' },
      { col: 35, row: 5, name: 'Gorodets', kind: 'city', owner: 'l' },
      { col: 37, row: 14, name: 'Stanitsa', kind: 'city', owner: 'l' },
      { col: 10, row: 13, name: 'Krasny Yar', kind: 'city', owner: '.' },
      { col: 30, row: 9, name: 'Ivanka', kind: 'city', owner: '.' },
    ],
    roads: [
      [0, 1],
      [1, 2],
      [0, 2],
      [0, 3],
      [1, 3],
      [1, 4],
      [2, 5],
      [6, 10],
      [10, 2],
      [6, 7],
      [7, 4],
      [7, 8],
      [8, 11],
      [11, 4],
      [8, 9],
      [9, 3],
      [10, 5],
    ],
    forest: 0.3,
    hills: 0.3,
    marsh: 0.2,
  },
  [
    // ---- Soviet northern front
    { type: 'medium_tank', col: 17, row: 6, faction: 'allies', general: 'gen_baranov' },
    { type: 'medium_tank', col: 19, row: 7, faction: 'allies' },
    { type: 'light_tank', col: 21, row: 7, faction: 'allies' },
    { type: 'rifle_infantry', col: 15, row: 8, faction: 'allies' },
    { type: 'rifle_infantry', col: 20, row: 9, faction: 'allies', general: 'gen_orlov' },
    { type: 'rifle_infantry', col: 23, row: 9, faction: 'allies' },
    { type: 'assault_engineers', col: 18, row: 9, faction: 'allies' },
    { type: 'rocket_artillery', col: 18, row: 5, faction: 'allies', general: 'gen_volkova', specialForce: 'sf_katyusha' },
    { type: 'field_howitzer', col: 21, row: 5, faction: 'allies' },
    { type: 'aa_gun', col: 19, row: 4, faction: 'allies' },
    { type: 'armored_car', col: 11, row: 10, faction: 'allies' },
    { type: 'rifle_infantry', col: 9, row: 12, faction: 'allies' },
    // ---- Soviet eastern front
    { type: 'heavy_tank', col: 34, row: 13, faction: 'allies' },
    { type: 'medium_tank', col: 33, row: 11, faction: 'allies' },
    { type: 'rifle_infantry', col: 33, row: 15, faction: 'allies', specialForce: 'sf_guards' },
    { type: 'rifle_infantry', col: 32, row: 9, faction: 'allies' },
    { type: 'tank_destroyer', col: 35, row: 16, faction: 'allies' },
    { type: 'field_howitzer', col: 36, row: 12, faction: 'allies' },
    { type: 'armored_car', col: 31, row: 7, faction: 'allies' },
    // ---- Axis salient
    { type: 'rifle_infantry', col: 22, row: 13, faction: 'axis', general: 'gen_vogt' },
    { type: 'rifle_infantry', col: 18, row: 12, faction: 'axis' },
    { type: 'at_gun', col: 20, row: 12, faction: 'axis' },
    { type: 'rifle_infantry', col: 25, row: 13, faction: 'axis' },
    { type: 'medium_tank', col: 24, row: 15, faction: 'axis', general: 'gen_adler' },
    { type: 'heavy_tank', col: 26, row: 17, faction: 'axis', specialForce: 'sf_tiger' },
    { type: 'rifle_infantry', col: 28, row: 15, faction: 'axis' },
    { type: 'at_gun', col: 29, row: 17, faction: 'axis' },
    { type: 'rifle_infantry', col: 28, row: 20, faction: 'axis' },
    { type: 'field_howitzer', col: 21, row: 17, faction: 'axis', general: 'gen_reinholt' },
    { type: 'field_howitzer', col: 25, row: 19, faction: 'axis' },
    { type: 'rifle_infantry', col: 19, row: 18, faction: 'axis' },
    { type: 'tank_destroyer', col: 17, row: 16, faction: 'axis' },
    { type: 'rifle_infantry', col: 22, row: 23, faction: 'axis' },
    { type: 'aa_gun', col: 23, row: 21, faction: 'axis' },
    { type: 'light_tank', col: 14, row: 17, faction: 'axis' },
    { type: 'rifle_infantry', col: 8, row: 22, faction: 'axis' },
    { type: 'rifle_infantry', col: 11, row: 18, faction: 'axis' },
    { type: 'battleship', col: 20, row: 27, faction: 'axis' },
    { type: 'destroyer', col: 27, row: 26, faction: 'axis' },
    { type: 'destroyer', col: 33, row: 27, faction: 'allies' },
  ],
);
