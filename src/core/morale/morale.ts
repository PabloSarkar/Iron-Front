import { MORALE } from '../rules';
import type { MoraleState } from '../types';

export function moraleState(m: number): MoraleState {
  if (m >= MORALE.high) return 'high';
  if (m >= MORALE.normal) return 'normal';
  if (m >= MORALE.low) return 'low';
  return 'chaos';
}

/** Damage multiplier by morale state. */
export const MORALE_ATTACK_MUL: Record<MoraleState, number> = {
  high: 1.15,
  normal: 1.0,
  low: 0.8,
  chaos: 0.55,
};

/** Defense multiplier by morale state (panicked troops defend poorly). */
export const MORALE_DEFENSE_MUL: Record<MoraleState, number> = {
  high: 1.1,
  normal: 1.0,
  low: 0.85,
  chaos: 0.65,
};

export const MORALE_LABEL: Record<MoraleState, string> = {
  high: 'High',
  normal: 'Normal',
  low: 'Low',
  chaos: 'Chaos',
};

export function clampMorale(m: number): number {
  return Math.max(0, Math.min(MORALE.max, m));
}
