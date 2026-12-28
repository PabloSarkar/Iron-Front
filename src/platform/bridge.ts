/**
 * Typed contract between the renderer process and the desktop shell
 * (electron/preload.ts exposes `window.ironFront`). In a plain browser the
 * bridge is absent and every platform service falls back to web APIs.
 */
export interface DisplaySettings {
  fullscreen: boolean;
  width: number;
  height: number;
  vsync: boolean;
}

export interface SaveMeta {
  slot: string;
  name: string;
  scenarioId: string;
  turn: number;
  savedAt: number;
}

export interface IronFrontBridge {
  platform: 'electron';
  saves: {
    list(): Promise<SaveMeta[]>;
    read(slot: string): Promise<string | null>;
    write(slot: string, meta: SaveMeta, data: string): Promise<void>;
    remove(slot: string): Promise<void>;
  };
  settings: {
    read(): Promise<string | null>;
    write(json: string): Promise<void>;
  };
  display: {
    apply(s: DisplaySettings): Promise<void>;
    resolutions(): Promise<{ width: number; height: number }[]>;
  };
  steam: {
    available(): Promise<boolean>;
    playerName(): Promise<string | null>;
    activateAchievement(id: string): Promise<boolean>;
    setStat(name: string, value: number): Promise<boolean>;
    cloudEnabled(): Promise<boolean>;
  };
  quit(): void;
}

declare global {
  interface Window {
    ironFront?: IronFrontBridge;
  }
}

export const bridge = (): IronFrontBridge | undefined => (typeof window !== 'undefined' ? window.ironFront : undefined);
export const isDesktop = (): boolean => !!bridge();
