/**
 * UI store (Zustand). Holds presentation state and a reference to the
 * authoritative GameState owned by the GameController. React components
 * re-render on `rev` bumps after each command resolves.
 */
import { create } from 'zustand';
import type { AttackPreview } from '../core/combat/combat';
import type { Hex } from '../core/hex/hex';
import type { FactionId, GameState, ScenarioDef } from '../core/types';
import { DEFAULT_SETTINGS, type Settings } from '../platform/settings';

export type Screen = 'menu' | 'scenarios' | 'game' | 'settings' | 'load';

export type InputMode =
  | { kind: 'normal' }
  | { kind: 'airStrike' }
  | { kind: 'recon' }
  | { kind: 'deploy'; reserveId: string }
  | { kind: 'assignGeneral'; generalId: string };

export type Panel = null | 'generals' | 'reserves' | 'pause' | 'log' | 'specialForces' | 'saves';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success' | 'achievement';
}

export interface UiState {
  screen: Screen;
  settings: Settings;
  scenario: ScenarioDef | null;
  game: GameState | null;
  rev: number;
  selectedUnit: string | null;
  hoverHex: Hex | null;
  hoverUnit: string | null;
  preview: (AttackPreview & { targetId: string }) | null;
  mode: InputMode;
  busy: boolean;
  aiThinking: boolean;
  banner: { title: string; sub: string; faction: FactionId } | null;
  toasts: Toast[];
  panel: Panel;
  gameOver: { winner: FactionId; stars: number } | null;
  generalFocus: string | null;

  set: (p: Partial<UiState>) => void;
  bump: () => void;
  toast: (text: string, kind?: Toast['kind']) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 1;

export const useStore = create<UiState>((set, get) => ({
  screen: 'menu',
  settings: DEFAULT_SETTINGS,
  scenario: null,
  game: null,
  rev: 0,
  selectedUnit: null,
  hoverHex: null,
  hoverUnit: null,
  preview: null,
  mode: { kind: 'normal' },
  busy: false,
  aiThinking: false,
  banner: null,
  toasts: [],
  panel: null,
  gameOver: null,
  generalFocus: null,

  set: (p) => set(p),
  bump: () => set({ rev: get().rev + 1 }),
  toast: (text, kind = 'info') => {
    const id = toastSeq++;
    set({ toasts: [...get().toasts, { id, text, kind }].slice(-5) });
    setTimeout(() => get().dismissToast(id), kind === 'achievement' ? 5000 : 3200);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
