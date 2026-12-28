import type { ScenarioDef } from '../../core/types';
import ironbridge from './ironbridge.json';
import steppe from './steppe_cauldron.json';

/** Registry of bundled scenarios. Order = campaign order. */
export const SCENARIOS: Record<string, ScenarioDef> = {
  ironbridge: ironbridge as unknown as ScenarioDef,
  steppe_cauldron: steppe as unknown as ScenarioDef,
};

export const SCENARIO_ORDER = ['ironbridge', 'steppe_cauldron'];
