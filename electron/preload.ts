/** Preload: exposes the typed `window.ironFront` bridge (see src/platform/bridge.ts). */
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('ironFront', {
  platform: 'electron',
  saves: {
    list: () => ipcRenderer.invoke('saves:list'),
    read: (slot: string) => ipcRenderer.invoke('saves:read', slot),
    write: (slot: string, meta: unknown, data: string) => ipcRenderer.invoke('saves:write', slot, meta, data),
    remove: (slot: string) => ipcRenderer.invoke('saves:remove', slot),
  },
  settings: {
    read: () => ipcRenderer.invoke('settings:read'),
    write: (json: string) => ipcRenderer.invoke('settings:write', json),
  },
  display: {
    apply: (s: unknown) => ipcRenderer.invoke('display:apply', s),
    resolutions: () => ipcRenderer.invoke('display:resolutions'),
  },
  steam: {
    available: () => ipcRenderer.invoke('steam:available'),
    playerName: () => ipcRenderer.invoke('steam:playerName'),
    activateAchievement: (id: string) => ipcRenderer.invoke('steam:activate', id),
    setStat: (name: string, value: number) => ipcRenderer.invoke('steam:setStat', name, value),
    cloudEnabled: () => ipcRenderer.invoke('steam:cloud'),
  },
  quit: () => ipcRenderer.send('app:quit'),
});
