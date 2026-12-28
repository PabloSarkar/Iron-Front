/**
 * Steam integration facade. Gameplay code only emits achievement ids; this
 * module forwards them to steamworks.js (via the Electron bridge) and keeps a
 * local record so achievements unlock retroactively once Steam is available.
 */
import { bridge } from './bridge';

export const ACHIEVEMENTS: Record<string, { name: string; description: string }> = {
  ACH_FIRST_VICTORY: { name: 'First Blood', description: 'Win your first battle.' },
  ACH_THREE_STARS: { name: 'Decisive Victory', description: 'Win a battle with a 3-star rating.' },
  ACH_FLAWLESS: { name: 'Not One Step Lost', description: 'Win without losing a single unit.' },
  ACH_VETERAN_GENERAL: { name: 'Veteran Commander', description: 'Raise a general to level 5.' },
  ACH_AIR_SUPERIORITY: { name: 'Masters of the Sky', description: 'Call in 10 air strikes in one battle.' },
};

const KEY = 'ironfront.achievements';

function localUnlocked(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export async function unlockAchievement(id: string): Promise<boolean> {
  const set = localUnlocked();
  const isNew = !set.has(id);
  set.add(id);
  localStorage.setItem(KEY, JSON.stringify([...set]));
  const b = bridge();
  if (b && (await b.steam.available())) await b.steam.activateAchievement(id);
  return isNew;
}

/** Re-send locally recorded unlocks (e.g. after first launch through Steam). */
export async function syncAchievements(): Promise<void> {
  const b = bridge();
  if (!b || !(await b.steam.available())) return;
  for (const id of localUnlocked()) await b.steam.activateAchievement(id);
}

export function unlockedAchievements(): string[] {
  return [...localUnlocked()];
}
