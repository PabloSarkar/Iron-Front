/** Persistent user settings (audio, display, gameplay). */
import { bridge } from './bridge';

export interface Settings {
  volumes: { master: number; music: number; sfx: number; ambient: number; ui: number };
  display: { fullscreen: boolean; width: number; height: number; vsync: boolean };
  gameplay: {
    animationSpeed: number;
    showGrid: boolean;
    edgeScroll: boolean;
    particleDensity: number;
    confirmEndTurn: boolean;
    fogOfWar: boolean;
  };
}

export const DEFAULT_SETTINGS: Settings = {
  volumes: { master: 0.8, music: 0.5, sfx: 0.8, ambient: 0.5, ui: 0.6 },
  display: { fullscreen: false, width: 1600, height: 900, vsync: true },
  gameplay: { animationSpeed: 1, showGrid: false, edgeScroll: true, particleDensity: 1, confirmEndTurn: false, fogOfWar: true },
};

const KEY = 'ironfront.settings';

function merge(raw: Partial<Settings> | null): Settings {
  return {
    volumes: { ...DEFAULT_SETTINGS.volumes, ...(raw?.volumes ?? {}) },
    display: { ...DEFAULT_SETTINGS.display, ...(raw?.display ?? {}) },
    gameplay: { ...DEFAULT_SETTINGS.gameplay, ...(raw?.gameplay ?? {}) },
  };
}

export async function loadSettings(): Promise<Settings> {
  try {
    const b = bridge();
    const json = b ? await b.settings.read() : localStorage.getItem(KEY);
    return merge(json ? (JSON.parse(json) as Partial<Settings>) : null);
  } catch {
    return merge(null);
  }
}

export async function persistSettings(s: Settings): Promise<void> {
  const json = JSON.stringify(s);
  const b = bridge();
  if (b) {
    await b.settings.write(json);
    await b.display.apply(s.display);
  } else {
    localStorage.setItem(KEY, json);
    if (s.display.fullscreen && !document.fullscreenElement) await document.documentElement.requestFullscreen?.().catch(() => {});
    if (!s.display.fullscreen && document.fullscreenElement) await document.exitFullscreen?.().catch(() => {});
  }
}
