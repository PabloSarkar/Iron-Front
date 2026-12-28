/**
 * Electron main process: window management, display modes, filesystem saves
 * in userData, and Steamworks integration via steamworks.js (optional at
 * runtime so the game still launches outside Steam / in development).
 */
import { app, BrowserWindow, ipcMain, screen, shell } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';

// Set your real Steam App ID here (480 = Valve's "Spacewar" test app).
const STEAM_APP_ID = Number(process.env.IRONFRONT_STEAM_APP_ID ?? 480);
const DEV_URL = process.env.IRONFRONT_DEV_URL;

interface SteamClient {
  localplayer: { getName(): string };
  achievement: { activate(id: string): boolean; isActivated(id: string): boolean };
  stats?: { setInt(name: string, v: number): boolean; store(): boolean };
  cloud?: { isEnabledForApp(): boolean };
}

let steam: SteamClient | null = null;
function initSteam(): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sw = require('steamworks.js') as { init(appId: number): SteamClient; electronEnableSteamOverlay(): void };
    steam = sw.init(STEAM_APP_ID);
    sw.electronEnableSteamOverlay();
    console.log(`[steam] initialised as ${steam.localplayer.getName()}`);
  } catch (e) {
    steam = null;
    console.log('[steam] not available — running without Steam:', (e as Error).message);
  }
}

const savesDir = () => path.join(app.getPath('userData'), 'saves');
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const safeSlot = (slot: string) => slot.replace(/[^a-zA-Z0-9_-]/g, '_');

let win: BrowserWindow | null = null;

function createWindow(): void {
  win = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 1280,
    minHeight: 720,
    backgroundColor: '#14120d',
    title: 'Iron Front',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  if (DEV_URL) void win.loadURL(DEV_URL);
  else void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

function registerIpc(): void {
  ipcMain.handle('saves:list', async () => {
    await fs.mkdir(savesDir(), { recursive: true });
    const files = (await fs.readdir(savesDir())).filter((f) => f.endsWith('.meta.json'));
    const metas = await Promise.all(files.map(async (f) => JSON.parse(await fs.readFile(path.join(savesDir(), f), 'utf8'))));
    return metas.sort((a, b) => b.savedAt - a.savedAt);
  });
  ipcMain.handle('saves:read', async (_e, slot: string) => {
    try {
      return await fs.readFile(path.join(savesDir(), `${safeSlot(slot)}.sav.json`), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.handle('saves:write', async (_e, slot: string, meta: unknown, data: string) => {
    await fs.mkdir(savesDir(), { recursive: true });
    const base = path.join(savesDir(), safeSlot(slot));
    // Write-then-rename so a crash never leaves a half-written save.
    await fs.writeFile(`${base}.sav.json.tmp`, data, 'utf8');
    await fs.rename(`${base}.sav.json.tmp`, `${base}.sav.json`);
    await fs.writeFile(`${base}.meta.json`, JSON.stringify(meta), 'utf8');
  });
  ipcMain.handle('saves:remove', async (_e, slot: string) => {
    const base = path.join(savesDir(), safeSlot(slot));
    await fs.rm(`${base}.sav.json`, { force: true });
    await fs.rm(`${base}.meta.json`, { force: true });
  });
  ipcMain.handle('settings:read', async () => {
    try {
      return await fs.readFile(settingsFile(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.handle('settings:write', async (_e, json: string) => {
    await fs.writeFile(settingsFile(), json, 'utf8');
  });
  ipcMain.handle('display:apply', async (_e, s: { fullscreen: boolean; width: number; height: number }) => {
    if (!win) return;
    win.setFullScreen(s.fullscreen);
    if (!s.fullscreen) {
      win.setSize(s.width, s.height);
      win.center();
    }
  });
  ipcMain.handle('display:resolutions', async () => {
    const d = screen.getPrimaryDisplay();
    return [{ width: d.size.width, height: d.size.height }];
  });
  ipcMain.handle('steam:available', async () => !!steam);
  ipcMain.handle('steam:playerName', async () => steam?.localplayer.getName() ?? null);
  ipcMain.handle('steam:activate', async (_e, id: string) => {
    if (!steam) return false;
    return steam.achievement.isActivated(id) || steam.achievement.activate(id);
  });
  ipcMain.handle('steam:setStat', async (_e, name: string, value: number) => {
    if (!steam?.stats) return false;
    return steam.stats.setInt(name, value) && steam.stats.store();
  });
  ipcMain.handle('steam:cloud', async () => steam?.cloud?.isEnabledForApp() ?? false);
  ipcMain.on('app:quit', () => app.quit());
}

app.commandLine.appendSwitch('enable-gpu-rasterization');
app.whenReady().then(() => {
  initSteam();
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => app.quit());
