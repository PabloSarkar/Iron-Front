/**
 * Scenario authoring script: lays out designer-placed settlements, rivers and
 * forces, runs the procedural terrain generator, and writes scenario JSON to
 * src/data/scenarios. Re-run with `npm run gen:maps` after tweaking.
 * Generated JSON is committed and may be hand-edited afterwards.
 *
 * Both operations are historical. Geography is compressed onto the hex grid
 * but keeps the real relative positions of towns, rivers and fronts; the
 * orders of battle use the equipment each side actually fielded at the time.
 */
import { readFileSync, writeFileSync } from 'node:fs';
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

interface UnitJson {
  id: string;
  nation: string;
  movementClass: string;
  category: string;
  service: [number, number];
}
const UNITS: Record<string, UnitJson> = Object.fromEntries(
  (JSON.parse(readFileSync(new URL('../src/data/units.json', import.meta.url), 'utf8')) as UnitJson[]).map((u) => [u.id, u]),
);
const GENERALS = new Map<string, string>(
  (JSON.parse(readFileSync(new URL('../src/data/generals.json', import.meta.url), 'utf8')) as { id: string; nation: string }[]).map((g) => [g.id, g.nation]),
);

const FOOT_BLOCK = new Set(['s', 'm', '~']);
const WHEELS_BLOCK = new Set(['s', 'm', '~', 'w']);

function place(rows: string[], taken: Set<string>, s: Spawn): Spawn {
  const def = UNITS[s.type];
  if (!def) throw new Error(`Unknown unit type ${s.type}`);
  const naval = def.movementClass === 'naval';
  const wheeled = def.movementClass === 'wheeled';
  const footSoldier = def.category === 'infantry' || def.category === 'engineer';
  const ok = (c: number, r: number) => {
    if (r < 0 || c < 0 || r >= rows.length || c >= rows[0].length) return false;
    if (taken.has(`${c},${r}`)) return false;
    const t = rows[r][c];
    if (naval) return t === 's';
    if (t === 'm' && !footSoldier) return false;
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

/** Guards against anachronisms and mismatched commanders. */
function validate(id: string, year: number, spawns: Spawn[], meta: { factions: Record<Faction, { nation: string; coNations?: string[]; reserves: { unitType: string }[] }> }) {
  const check = (type: string, faction: Faction, where: string) => {
    const u = UNITS[type];
    const f = meta.factions[faction];
    const nations = [f.nation, ...(f.coNations ?? [])];
    if (!nations.includes(u.nation)) throw new Error(`${id}: ${type} (${u.nation}) not fielded by ${faction} (${where})`);
    if (year < u.service[0] || year > u.service[1]) throw new Error(`${id}: ${type} not in service in ${year} (${where})`);
  };
  for (const s of spawns) {
    check(s.type, s.faction, `${s.col},${s.row}`);
    if (s.general && GENERALS.get(s.general) !== UNITS[s.type].nation) throw new Error(`${id}: ${s.general} cannot command ${s.type}`);
  }
  for (const f of ['axis', 'allies'] as Faction[]) for (const r of meta.factions[f].reserves) check(r.unitType, f, 'reserve');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function build(id: string, meta: Record<string, any>, gen: GenParams, spawns: Spawn[]) {
  validate(id, meta.year, spawns, meta as never);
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
// The Dnieper Line, 10–26 July 1941. Guderian's Panzergruppe 2 forces the
// Dnieper north and south of Mogilev (at Shklov and Stary Bykhov) while the
// Soviet 61st Rifle Corps holds Mogilev itself.
build(
  'dnieper_1941',
  {
    name: 'The Dnieper Line',
    subtitle: 'Mogilev, July 1941',
    date: '10–26 July 1941',
    season: 'summer',
    briefing:
      'Panzergruppe 2 has reached the Dnieper. Soviet reserves are digging in along the east bank, and the 172nd Rifle Division has turned Mogilev into a fortress. Force crossings at Shklov and Stary Bykhov, take Mogilev, and drive on to the rail junction at Chausy before the Western Front can recover. Bring the heavy howitzers forward: the KV-1 and T-34 are nearly immune to the 3.7 cm Pak.',
    history:
      'Historically, XXIV and XLVI Panzer Corps crossed on 10–11 July. Bypassed Mogilev held until 26 July, and on 14 July the first Katyusha battery fired its salvo at Orsha, just to the north.',
    year: 1941,
    turnLimit: 16,
    starTurns: [9, 12, 16],
    playerFaction: 'axis',
    victory: { attacker: 'axis' },
    weather: ['clear', 'clear', 'overcast', 'clear', 'rain', 'clear', 'clear', 'overcast', 'rain', 'clear', 'clear', 'fog'],
    factions: {
      axis: {
        nation: 'germany',
        supply: 300,
        generals: ['gen_guderian', 'gen_model'],
        reserves: [
          { id: 'r1', unitType: 'de_pz3h', cost: 130 },
          { id: 'r2', unitType: 'de_schuetzen', cost: 170, specialForce: 'sf_gd' },
          { id: 'r3', unitType: 'de_sfh18', cost: 165 },
          { id: 'r4', unitType: 'de_pzjg1', cost: 100 },
          { id: 'r5', unitType: 'de_pioniere', cost: 200, specialForce: 'sf_brandenburg' },
        ],
      },
      allies: {
        nation: 'ussr',
        supply: 220,
        generals: ['gen_timoshenko', 'gen_romanov'],
        reserves: [
          { id: 'r1', unitType: 'su_strelki', cost: 55 },
          { id: 'r2', unitType: 'su_45mm', cost: 55 },
          { id: 'r3', unitType: 'su_bm13', cost: 150 },
          { id: 'r4', unitType: 'su_kv1', cost: 240 },
          { id: 'r5', unitType: 'su_bt7', cost: 85 },
        ],
      },
    },
  },
  {
    seed: 1941,
    width: 26,
    height: 18,
    rivers: [
      // Dnieper, flowing north to south past Shklov, Mogilev and Bykhov.
      [
        [13, 0],
        [12, 4],
        [13, 8],
        [12, 12],
        [14, 17],
      ],
      // Drut, a western tributary.
      [
        [5, 0],
        [6, 6],
        [7, 12],
        [9, 17],
      ],
    ],
    settlements: [
      { col: 2, row: 6, name: 'Belynichi', kind: 'city', owner: 'a' },
      { col: 2, row: 14, name: 'Bobruisk Road', kind: 'factory', owner: 'a' },
      { col: 11, row: 2, name: 'Shklov', kind: 'city', owner: 'l', objective: true },
      { col: 12, row: 8, name: 'Mogilev', kind: 'city', owner: 'l', objective: true },
      { col: 14, row: 8, name: 'Lupolovo', kind: 'factory', owner: 'l' },
      { col: 11, row: 10, name: 'Buinichi Field', kind: 'fortification', owner: 'l' },
      { col: 13, row: 15, name: 'Stary Bykhov', kind: 'city', owner: 'l', objective: true },
      { col: 22, row: 7, name: 'Chausy', kind: 'city', owner: 'l', objective: true },
      { col: 22, row: 15, name: 'Propoisk', kind: 'city', owner: 'l' },
      { col: 18, row: 2, name: 'Gorki Road', kind: 'fortification', owner: 'l' },
    ],
    roads: [
      [0, 3],
      [1, 6],
      [0, 2],
      [3, 4],
      [4, 7],
      [3, 5],
      [6, 8],
      [2, 9],
      [9, 7],
      [7, 8],
      [0, 1],
    ],
    forest: 0.85,
    hills: 0.08,
    marsh: 0.7,
  },
  [
    // ---- Panzergruppe 2 (west bank)
    { type: 'de_pz3h', col: 6, row: 13, faction: 'axis', general: 'gen_model' },
    { type: 'de_pz3h', col: 7, row: 3, faction: 'axis', general: 'gen_guderian' },
    { type: 'de_pz4f', col: 7, row: 14, faction: 'axis' },
    { type: 'de_pz38t', col: 8, row: 2, faction: 'axis' },
    { type: 'de_sdkfz222', col: 8, row: 11, faction: 'axis' },
    { type: 'de_schuetzen', col: 8, row: 7, faction: 'axis' },
    { type: 'de_schuetzen', col: 9, row: 4, faction: 'axis' },
    { type: 'de_schuetzen', col: 9, row: 14, faction: 'axis' },
    { type: 'de_pioniere', col: 9, row: 9, faction: 'axis' },
    { type: 'de_lefh18', col: 5, row: 8, faction: 'axis' },
    { type: 'de_lefh18', col: 6, row: 4, faction: 'axis' },
    { type: 'de_nebelwerfer', col: 5, row: 12, faction: 'axis' },
    { type: 'de_pak36', col: 8, row: 9, faction: 'axis' },
    { type: 'de_flak36', col: 4, row: 7, faction: 'axis' },
    // ---- Soviet 13th Army / 61st Rifle Corps
    { type: 'su_strelki', col: 12, row: 8, faction: 'allies', general: 'gen_romanov' },
    { type: 'su_strelki', col: 11, row: 10, faction: 'allies' },
    { type: 'su_strelki', col: 11, row: 2, faction: 'allies' },
    { type: 'su_strelki', col: 13, row: 15, faction: 'allies' },
    { type: 'su_strelki', col: 14, row: 5, faction: 'allies' },
    { type: 'su_strelki', col: 15, row: 12, faction: 'allies' },
    { type: 'su_sapery', col: 14, row: 8, faction: 'allies' },
    { type: 'su_45mm', col: 12, row: 7, faction: 'allies' },
    { type: 'su_45mm', col: 14, row: 14, faction: 'allies' },
    { type: 'su_m30', col: 16, row: 8, faction: 'allies' },
    { type: 'su_m30', col: 16, row: 4, faction: 'allies' },
    { type: 'su_ml20', col: 17, row: 11, faction: 'allies' },
    { type: 'su_t26', col: 16, row: 14, faction: 'allies' },
    { type: 'su_t26', col: 16, row: 2, faction: 'allies' },
    { type: 'su_t34', col: 18, row: 7, faction: 'allies' },
    { type: 'su_ba10', col: 19, row: 10, faction: 'allies' },
    { type: 'su_61k', col: 15, row: 9, faction: 'allies' },
    { type: 'su_strelki', col: 22, row: 7, faction: 'allies' },
  ],
);

// ------------------------------------------------------------------ Scenario 2
// Operation Uranus, 19–23 November 1942. The Southwestern and Don Fronts break
// the Romanian 3rd Army on the Don; the Stalingrad Front breaks the Romanian
// 4th Army among the southern lakes. The pincers meet at Kalach and Sovetsky,
// encircling the German 6th Army in Stalingrad.
build(
  'uranus_1942',
  {
    name: 'Operation Uranus',
    subtitle: 'Stalingrad, November 1942',
    date: '19–23 November 1942',
    season: 'winter',
    briefing:
      'The 6th Army is bogged down in the ruins of Stalingrad, and its flanks are held by thinly spread Romanian armies with few anti-tank guns. Strike from the Serafimovich and Kletskaya bridgeheads in the north and from the lake country in the south. Take Perelazovsky, the Don bridge at Kalach, Sovetsky and Abganerovo to close the ring before the panzers can react.',
    history:
      'Uranus opened in freezing fog on 19 November 1942. On 23 November the 4th Tank Corps and 4th Mechanized Corps met near Sovetsky, trapping about 300,000 Axis troops.',
    year: 1942,
    ruins: ['Tractor Factory', 'Krasny Oktyabr', 'Stalingrad', 'Gumrak'],
    turnLimit: 24,
    starTurns: [14, 19, 24],
    playerFaction: 'allies',
    victory: { attacker: 'allies' },
    weather: ['fog', 'snow', 'overcast', 'fog', 'snow', 'overcast', 'clear', 'snow', 'overcast', 'fog', 'clear', 'snow'],
    factions: {
      axis: {
        nation: 'germany',
        coNations: ['romania'],
        supply: 300,
        generals: ['gen_paulus', 'gen_hoth', 'gen_heim', 'gen_dumitrescu', 'gen_constantinescu'],
        reserves: [
          { id: 'r1', unitType: 'de_pz4f2', cost: 165 },
          { id: 'r2', unitType: 'de_stug3f', cost: 160 },
          { id: 'r3', unitType: 'de_pak40', cost: 95 },
          { id: 'r4', unitType: 'de_schuetzen', cost: 60 },
          { id: 'r5', unitType: 'ro_infanterie', cost: 50 },
        ],
      },
      allies: {
        nation: 'ussr',
        supply: 450,
        generals: ['gen_vatutin', 'gen_romanenko', 'gen_rokossovsky', 'gen_yeryomenko'],
        reserves: [
          { id: 'r1', unitType: 'su_t34', cost: 155 },
          { id: 'r2', unitType: 'su_t34', cost: 285, specialForce: 'sf_filippov' },
          { id: 'r3', unitType: 'su_kv1', cost: 240 },
          { id: 'r4', unitType: 'su_strelki', cost: 155, specialForce: 'sf_guards' },
          { id: 'r5', unitType: 'su_bm13', cost: 290, specialForce: 'sf_katyusha' },
          { id: 'r6', unitType: 'su_zis3', cost: 100 },
        ],
      },
    },
  },
  {
    seed: 1942,
    width: 40,
    height: 30,
    // The Volga along the eastern edge.
    sea: { edge: 'east', depth: 2.4, wobble: 0.8 },
    // Sarpa, Tsatsa and Barmantsak lakes south of Stalingrad.
    lakes: [
      [31, 21, 1],
      [32, 24, 2],
      [30, 27, 1],
    ],
    rivers: [
      // The Don: from Serafimovich east past Kletskaya, then south-east to
      // Kalach and south-west towards Nizhne-Chirskaya.
      [
        [0, 6],
        [7, 7],
        [14, 9],
        [18, 12],
        [21, 17],
        [18, 22],
        [12, 29],
      ],
      // The Chir, joining the Don from the north-west.
      [
        [3, 11],
        [8, 15],
        [12, 20],
        [17, 23],
      ],
    ],
    settlements: [
      { col: 6, row: 5, name: 'Serafimovich', kind: 'city', owner: 'l' },
      { col: 14, row: 7, name: 'Kletskaya', kind: 'city', owner: 'l' },
      { col: 12, row: 12, name: 'Raspopinskaya', kind: 'fortification', owner: 'a' },
      { col: 9, row: 13, name: 'Perelazovsky', kind: 'city', owner: 'a', objective: true },
      { col: 22, row: 17, name: 'Kalach-na-Donu', kind: 'city', owner: 'a', objective: true },
      { col: 25, row: 18, name: 'Sovetsky', kind: 'city', owner: 'a', objective: true },
      { col: 27, row: 25, name: 'Abganerovo', kind: 'city', owner: 'a', objective: true },
      { col: 8, row: 18, name: 'Surovikino', kind: 'city', owner: 'a' },
      { col: 21, row: 10, name: 'Vertyachy', kind: 'fortification', owner: 'a' },
      { col: 28, row: 14, name: 'Karpovka', kind: 'city', owner: 'a' },
      { col: 31, row: 12, name: 'Gumrak', kind: 'city', owner: 'a' },
      { col: 36, row: 8, name: 'Tractor Factory', kind: 'factory', owner: 'a' },
      { col: 36, row: 11, name: 'Krasny Oktyabr', kind: 'factory', owner: 'a' },
      { col: 36, row: 14, name: 'Stalingrad', kind: 'city', owner: 'a' },
      { col: 35, row: 19, name: 'Beketovka', kind: 'city', owner: 'l' },
      { col: 35, row: 24, name: 'Krasnoarmeysk', kind: 'factory', owner: 'l' },
      { col: 15, row: 24, name: 'Nizhne-Chirskaya', kind: 'city', owner: 'a' },
      { col: 21, row: 28, name: 'Kotelnikovo Road', kind: 'fortification', owner: 'a' },
    ],
    roads: [
      [0, 3],
      [3, 7],
      [3, 4],
      [1, 2],
      [2, 4],
      [1, 8],
      [8, 4],
      [4, 5],
      [5, 9],
      [9, 10],
      [10, 11],
      [11, 12],
      [12, 13],
      [10, 13],
      [13, 14],
      [14, 15],
      [5, 6],
      [6, 14],
      [4, 16],
      [16, 17],
      [6, 17],
      [7, 16],
    ],
    forest: 0.12,
    hills: 0.35,
    marsh: 0.15,
  },
  [
    // ---- Southwestern Front (Vatutin) — Serafimovich bridgehead, 5th Tank Army
    { type: 'su_t34', col: 6, row: 8, faction: 'allies', general: 'gen_romanenko' },
    { type: 'su_t34', col: 8, row: 8, faction: 'allies' },
    { type: 'su_t34', col: 4, row: 8, faction: 'allies', general: 'gen_vatutin' },
    { type: 'su_kv1', col: 10, row: 8, faction: 'allies' },
    { type: 'su_t70', col: 3, row: 7, faction: 'allies' },
    { type: 'su_strelki', col: 5, row: 9, faction: 'allies' },
    { type: 'su_strelki', col: 9, row: 9, faction: 'allies' },
    { type: 'su_strelki', col: 2, row: 9, faction: 'allies' },
    { type: 'su_sapery', col: 7, row: 9, faction: 'allies' },
    { type: 'su_bm13', col: 6, row: 5, faction: 'allies', specialForce: 'sf_katyusha' },
    { type: 'su_m30', col: 8, row: 5, faction: 'allies' },
    { type: 'su_m30', col: 4, row: 5, faction: 'allies' },
    { type: 'su_61k', col: 7, row: 4, faction: 'allies' },
    { type: 'su_ba10', col: 1, row: 8, faction: 'allies' },
    // ---- Don Front (Rokossovsky) — Kletskaya bridgehead
    { type: 'su_ml20', col: 14, row: 6, faction: 'allies', general: 'gen_rokossovsky' },
    { type: 'su_strelki', col: 14, row: 9, faction: 'allies' },
    { type: 'su_strelki', col: 16, row: 9, faction: 'allies' },
    { type: 'su_t34', col: 15, row: 8, faction: 'allies' },
    { type: 'su_t70', col: 17, row: 10, faction: 'allies' },
    { type: 'su_zis3', col: 13, row: 8, faction: 'allies' },
    // ---- Stalingrad Front (Yeryomenko) — between the lakes
    { type: 'su_t34', col: 33, row: 20, faction: 'allies', general: 'gen_yeryomenko' },
    { type: 'su_t34', col: 34, row: 22, faction: 'allies' },
    { type: 'su_t70', col: 33, row: 26, faction: 'allies' },
    { type: 'su_strelki', col: 33, row: 18, faction: 'allies' },
    { type: 'su_strelki', col: 32, row: 22, faction: 'allies' },
    { type: 'su_strelki', col: 34, row: 25, faction: 'allies' },
    { type: 'su_bm13', col: 36, row: 21, faction: 'allies' },
    { type: 'su_m30', col: 36, row: 18, faction: 'allies' },
    { type: 'su_ba10', col: 32, row: 27, faction: 'allies' },
    // ---- Romanian 3rd Army (Dumitrescu) on the Don
    { type: 'ro_infanterie', col: 9, row: 13, faction: 'axis', general: 'gen_dumitrescu' },
    { type: 'ro_infanterie', col: 4, row: 11, faction: 'axis' },
    { type: 'ro_infanterie', col: 7, row: 11, faction: 'axis' },
    { type: 'ro_infanterie', col: 10, row: 11, faction: 'axis' },
    { type: 'ro_infanterie', col: 12, row: 12, faction: 'axis' },
    { type: 'ro_infanterie', col: 15, row: 12, faction: 'axis' },
    { type: 'ro_schneider47', col: 6, row: 12, faction: 'axis' },
    { type: 'ro_schneider47', col: 13, row: 11, faction: 'axis' },
    { type: 'ro_skoda100', col: 8, row: 14, faction: 'axis' },
    { type: 'ro_skoda100', col: 13, row: 14, faction: 'axis' },
    { type: 'ro_r2', col: 10, row: 15, faction: 'axis' },
    { type: 'ro_r2', col: 11, row: 16, faction: 'axis' },
    // ---- XXXXVIII Panzer Corps (Heim) — 22nd Panzer Division in reserve
    { type: 'de_pz4f2', col: 12, row: 16, faction: 'axis', general: 'gen_heim' },
    { type: 'de_pz38t', col: 14, row: 15, faction: 'axis' },
    { type: 'de_pz38t', col: 9, row: 17, faction: 'axis' },
    // ---- German 6th Army (Paulus) — Stalingrad and the Don bridges
    { type: 'de_schuetzen', col: 36, row: 14, faction: 'axis', general: 'gen_paulus' },
    { type: 'de_schuetzen', col: 36, row: 11, faction: 'axis' },
    { type: 'de_pioniere', col: 36, row: 8, faction: 'axis' },
    { type: 'de_pioniere', col: 35, row: 12, faction: 'axis' },
    { type: 'de_schuetzen', col: 31, row: 12, faction: 'axis' },
    { type: 'de_schuetzen', col: 21, row: 10, faction: 'axis' },
    { type: 'de_stug3f', col: 33, row: 13, faction: 'axis' },
    { type: 'de_stug3f', col: 19, row: 11, faction: 'axis' },
    { type: 'de_pz3l', col: 28, row: 14, faction: 'axis' },
    { type: 'de_sfh18', col: 33, row: 10, faction: 'axis' },
    { type: 'de_lefh18', col: 32, row: 15, faction: 'axis' },
    { type: 'de_flak36', col: 30, row: 13, faction: 'axis' },
    { type: 'de_pak40', col: 22, row: 17, faction: 'axis' },
    { type: 'de_flak38', col: 25, row: 18, faction: 'axis' },
    // ---- 4th Panzer Army (Hoth) and Romanian 4th Army (Constantinescu) in the south
    { type: 'de_pz3l', col: 29, row: 19, faction: 'axis', general: 'gen_hoth' },
    { type: 'de_schuetzen', col: 29, row: 17, faction: 'axis' },
    { type: 'ro_infanterie', col: 30, row: 22, faction: 'axis', general: 'gen_constantinescu' },
    { type: 'ro_infanterie', col: 29, row: 24, faction: 'axis' },
    { type: 'ro_infanterie', col: 27, row: 25, faction: 'axis' },
    { type: 'ro_infanterie', col: 31, row: 18, faction: 'axis' },
    { type: 'ro_schneider47', col: 28, row: 22, faction: 'axis' },
    { type: 'ro_skoda100', col: 26, row: 23, faction: 'axis' },
    { type: 'de_pak40', col: 30, row: 16, faction: 'axis' },
  ],
);
