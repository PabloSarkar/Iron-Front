import type { ScenarioDef } from '../../core/types';
import dnieper from './dnieper_1941.json';
import uranus from './uranus_1942.json';

/** Registry of bundled scenarios. Order = campaign order (chronological). */
export const SCENARIOS: Record<string, ScenarioDef> = {
  dnieper_1941: dnieper as unknown as ScenarioDef,
  uranus_1942: uranus as unknown as ScenarioDef,
};

export const SCENARIO_ORDER = ['dnieper_1941', 'uranus_1942'];
