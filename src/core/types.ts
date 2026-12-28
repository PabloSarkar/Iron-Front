/**
 * Core data model. Everything here is plain, serializable data so game state
 * can be saved, replayed, diffed and simulated by the AI without the renderer.
 */
import type { Hex } from './hex/hex';

// ---------------------------------------------------------------- terrain

export type TerrainId =
  | 'plains'
  | 'grassland'
  | 'forest'
  | 'hills'
  | 'mountains'
  | 'marsh'
  | 'river'
  | 'bridge'
  | 'road'
  | 'city'
  | 'factory'
  | 'fortification'
  | 'coast'
  | 'sea';

export type MovementClass = 'foot' | 'wheeled' | 'tracked' | 'naval';

export interface TerrainDef {
  id: TerrainId;
  name: string;
  /** Move point cost per movement class. `null` = impassable. */
  moveCost: Record<MovementClass, number | null>;
  /** Fractional bonus to defender's defense (0.25 = +25%). */
  defenseBonus: number;
  /** Bonus vision range granted to a unit standing here. */
  visionBonus: number;
  /** Blocks line-of-sight-style vision past this tile at range > 1. */
  blocksVision: boolean;
  /** Supply generated per turn when owned (cities/factories). */
  supplyIncome: number;
  /** Acts as a supply source for the supply-line flood fill. */
  supplySource: boolean;
  /** Can this tile be captured (ownership flips when a land unit enters)? */
  capturable: boolean;
  /** Default elevation when a map doesn't specify one. */
  baseElevation: number;
  /** ASCII char used in authored map grids. */
  glyph: string;
}

export interface Tile {
  terrain: TerrainId;
  elevation: number; // 0..3
  owner: FactionId | null;
  /** Victory point objective? */
  objective: boolean;
  /** Optional place name shown on the map (cities). */
  name?: string;
}

export interface GameMap {
  width: number;
  height: number;
  /** Indexed by offset row-major: row * width + col. */
  tiles: Tile[];
}

// ---------------------------------------------------------------- factions

export type FactionId = 'axis' | 'allies';
export type NationId = 'germany' | 'ussr' | 'usa' | 'uk' | 'romania';

export interface FactionState {
  id: FactionId;
  nation: NationId;
  supply: number;
  controller: 'human' | 'ai';
  /** Air strikes used this turn (limits spam). */
  airStrikesThisTurn: number;
  reconThisTurn: number;
  /** Hex keys temporarily revealed by recon until the faction's next turn. */
  reconRevealed: string[];
  reserves: ReserveEntry[];
  /** Co-belligerent nations fighting in this faction (e.g. Romania alongside Germany). */
  coNations?: NationId[];
}

export interface ReserveEntry {
  id: string;
  unitType: string;
  cost: number;
  specialForce?: string;
}

// ---------------------------------------------------------------- units

export type UnitCategory =
  | 'infantry'
  | 'engineer'
  | 'recon'
  | 'armor'
  | 'heavyArmor'
  | 'tankDestroyer'
  | 'antiTank'
  | 'artillery'
  | 'rocket'
  | 'antiAir'
  | 'naval';

export interface UnitTypeDef {
  id: string;
  /** Historical designation, e.g. "Panzer IV Ausf. F2". */
  name: string;
  /** Nation that fielded this equipment. */
  nation: NationId;
  /** Short role description, e.g. "Medium tank". */
  role: string;
  /** Main armament / historical note shown in the unit panel. */
  note: string;
  /** Years in front-line service [from, to]. */
  service: [number, number];
  /** Art key for the vehicle/figure painter (see render/art/unitArt.ts). */
  model: string;
  category: UnitCategory;
  movementClass: MovementClass;
  maxHp: number;
  /** Attack vs soft (unarmored) targets. */
  softAttack: number;
  /** Attack vs armored targets. */
  hardAttack: number;
  defense: number;
  armored: boolean;
  minRange: number;
  maxRange: number;
  move: number;
  vision: number;
  /** Supply cost to deploy from reserve; reinforce cost scales off this. */
  cost: number;
  /** Can this unit counterattack when attacked within its range? */
  canCounter: boolean;
  /** Free-form traits, e.g. "splash", "ignoreZoc", "aaCover". */
  traits: string[];
  /** Visual recipe for the procedural sprite builder. */
  sprite: 'infantry' | 'engineer' | 'armoredCar' | 'lightTank' | 'mediumTank' | 'heavyTank' | 'tankDestroyer' | 'atGun' | 'howitzer' | 'rocketTruck' | 'aaGun' | 'destroyer' | 'battleship';
}

export type MoraleState = 'high' | 'normal' | 'low' | 'chaos';

export interface Unit {
  id: string;
  type: string;
  faction: FactionId;
  pos: Hex;
  hp: number;
  /** 0..100, mapped to MoraleState by thresholds. */
  morale: number;
  /** Turns spent without moving; grants entrenchment defense. */
  entrenchment: number;
  xp: number;
  moved: boolean;
  attacked: boolean;
  /** Move points left this turn (units may move, attack, but not move after attacking). */
  movePointsLeft: number;
  generalId?: string;
  specialForceId?: string;
  /** Hex the unit last faced toward (for rendering). */
  facing: number;
  inSupply: boolean;
  encircled: boolean;
}

// ---------------------------------------------------------------- modifiers

export type ModStat =
  | 'softAttack'
  | 'hardAttack'
  | 'attack' // both soft & hard
  | 'defense'
  | 'move'
  | 'maxRange'
  | 'vision'
  | 'damageDealt'
  | 'damageTaken'
  | 'counterDamageTaken'
  | 'counterDamageDealt'
  | 'moraleLossTaken'
  | 'reinforceCost'
  | 'maxHp';

export interface ModifierCondition {
  /** Unit must be standing on one of these terrains. */
  terrain?: TerrainId[];
  /** Applies only to units of these categories. */
  categories?: UnitCategory[];
  /** Applies only when the opposing unit is of these categories. */
  vsCategories?: UnitCategory[];
  vsArmored?: boolean;
  /** Only when this unit initiates the attack / is defending. */
  role?: 'attacker' | 'defender';
  weather?: WeatherId[];
}

export interface Modifier {
  stat: ModStat;
  op: 'add' | 'mul';
  value: number;
  when?: ModifierCondition;
  source?: string;
}

// ---------------------------------------------------------------- generals

export interface GeneralSkillDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  maxLevel: number;
  /** Modifiers per level (multiplied by level for 'add', compounded for 'mul' as 1+(v-1)*lvl). */
  modifiers: Modifier[];
  traits?: string[];
  requires?: { skill: string; level: number }[];
  /** Tier in the skill tree (column). */
  tier: number;
}

export interface GeneralDef {
  id: string;
  name: string;
  nation: NationId;
  /** 1..5 stars. */
  rank: number;
  title: string;
  bio: string;
  portrait: { seed: number; palette: string; key?: string };
  /** Innate terrain affinity bonuses. */
  terrainBonuses: Partial<Record<TerrainId, number>>;
  /** Unit categories this general excels with. */
  specialties: UnitCategory[];
  startingSkills: Record<string, number>;
  /** Branch of the skill tree this general can learn from. */
  skillTree: string[];
}

export interface GeneralState {
  id: string;
  level: number;
  xp: number;
  skillPoints: number;
  skills: Record<string, number>;
  /** Unit currently commanded (if any). */
  assignedUnit?: string;
  /** Lost for this mission because their unit was destroyed. */
  retreated: boolean;
  /** Faction this general serves in the current scenario. */
  faction?: FactionId;
}

// ---------------------------------------------------------------- special forces

export interface SpecialForceDef {
  id: string;
  name: string;
  nation: NationId | 'any';
  /** Categories this battalion can be attached to. */
  attachTo: UnitCategory[];
  description: string;
  modifiers: Modifier[];
  traits: string[];
  cost: number;
  /** Optional sprite override (e.g. a distinct heavy-tank silhouette). */
  sprite?: UnitTypeDef['sprite'];
  /** Optional art model override (e.g. 'tiger1'). */
  model?: string;
  badge: string;
}

// ---------------------------------------------------------------- weather

export type WeatherId = 'clear' | 'overcast' | 'rain' | 'snow' | 'fog';

export interface WeatherDef {
  id: WeatherId;
  name: string;
  /** Extra move cost on all non-road land tiles for wheeled units. */
  wheeledPenalty: number;
  /** Global move cost add for all land units off-road. */
  landPenalty: number;
  visionMod: number;
  airStrikesAllowed: boolean;
  /** Multiplier to all damage (mud & snow sap offensives). */
  damageMul: number;
}

// ---------------------------------------------------------------- scenario

export interface ScenarioUnitSpawn {
  type: string;
  col: number;
  row: number;
  faction: FactionId;
  hp?: number;
  general?: string;
  specialForce?: string;
}

export interface ScenarioDef {
  id: string;
  name: string;
  subtitle: string;
  briefing: string;
  year: number;
  /** Historical dates covered, shown in the briefing. */
  date: string;
  /** Ground cover used by the map painter. */
  season: 'summer' | 'autumn' | 'winter';
  /** Short historical note shown after the briefing. */
  history?: string;
  /** Settlement names painted as ruins (e.g. Stalingrad in late 1942). */
  ruins?: string[];
  turnLimit: number;
  /** Turn thresholds for 3/2/1 star ratings. */
  starTurns: [number, number, number];
  playerFaction: FactionId;
  factions: Record<FactionId, { nation: NationId; coNations?: NationId[]; supply: number; reserves: ReserveEntry[]; generals: string[] }>;
  weather: WeatherId[];
  map: {
    width: number;
    height: number;
    rows: string[];
    elevation: string[];
    owners: string[];
    names?: { col: number; row: number; name: string }[];
    objectives: { col: number; row: number }[];
  };
  units: ScenarioUnitSpawn[];
  victory: {
    /** Faction that must capture all objectives. */
    attacker: FactionId;
  };
}

// ---------------------------------------------------------------- game state

export type GamePhase = 'playing' | 'victory' | 'defeat';

export interface MissionStats {
  unitsLost: Record<FactionId, number>;
  unitsKilled: Record<FactionId, number>;
  airStrikes: Record<FactionId, number>;
  damageDealt: Record<FactionId, number>;
}

export interface GameState {
  version: number;
  scenarioId: string;
  /** Faction that must take the objectives (the other one defends them). */
  attacker: FactionId;
  turnLimit: number;
  turn: number;
  activeFaction: FactionId;
  phase: GamePhase;
  winner: FactionId | null;
  map: GameMap;
  units: Record<string, Unit>;
  factions: Record<FactionId, FactionState>;
  generals: Record<string, GeneralState>;
  weather: WeatherId;
  rngState: number;
  nextUnitSeq: number;
  stats: MissionStats;
  log: LogEntry[];
}

export interface LogEntry {
  turn: number;
  faction: FactionId;
  text: string;
  kind: 'info' | 'combat' | 'capture' | 'supply' | 'general' | 'system';
}
