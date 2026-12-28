/** Save-game service: Electron userData files when packaged, localStorage on the web. */
import type { GameState } from '../core/types';
import { bridge, type SaveMeta } from './bridge';

const LS_PREFIX = 'ironfront.save.';
const LS_INDEX = 'ironfront.saves';

export interface SaveFile {
  format: 'iron-front-save';
  version: number;
  meta: SaveMeta;
  state: GameState;
}

export async function listSaves(): Promise<SaveMeta[]> {
  const b = bridge();
  if (b) return b.saves.list();
  try {
    const idx = JSON.parse(localStorage.getItem(LS_INDEX) ?? '[]') as SaveMeta[];
    return idx.sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function saveGame(slot: string, name: string, state: GameState): Promise<SaveMeta> {
  const meta: SaveMeta = { slot, name, scenarioId: state.scenarioId, turn: state.turn, savedAt: Date.now() };
  const file: SaveFile = { format: 'iron-front-save', version: state.version, meta, state };
  const json = JSON.stringify(file);
  const b = bridge();
  if (b) {
    await b.saves.write(slot, meta, json);
    return meta;
  }
  localStorage.setItem(LS_PREFIX + slot, json);
  const idx = (await listSaves()).filter((m) => m.slot !== slot);
  idx.push(meta);
  localStorage.setItem(LS_INDEX, JSON.stringify(idx));
  return meta;
}

export async function loadGame(slot: string): Promise<SaveFile | null> {
  const b = bridge();
  const json = b ? await b.saves.read(slot) : localStorage.getItem(LS_PREFIX + slot);
  if (!json) return null;
  const file = JSON.parse(json) as SaveFile;
  if (file.format !== 'iron-front-save') throw new Error('Not an Iron Front save file');
  return migrate(file);
}

export async function deleteSave(slot: string): Promise<void> {
  const b = bridge();
  if (b) return b.saves.remove(slot);
  localStorage.removeItem(LS_PREFIX + slot);
  const idx = (await listSaves()).filter((m) => m.slot !== slot);
  localStorage.setItem(LS_INDEX, JSON.stringify(idx));
}

/** Forward-migrate older save versions here as the schema evolves. */
function migrate(file: SaveFile): SaveFile {
  return file;
}
