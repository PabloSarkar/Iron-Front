# Iron Front

An original WW2 tactical hex-strategy game for desktop (Steam target). Command
armies on a 2.5D painted hex map, lead generals with skill trees, attach
elite special-forces battalions, and manage a limited supply pool for
reinforcements, reserves, air strikes and reconnaissance.

**Stack:** React 18 · TypeScript · Vite · PixiJS v8 · Zustand · Electron + steamworks.js · Vitest

## Quick start

```bash
npm install
npm run dev          # browser build at http://localhost:5173
npm test             # rules engine + full AI-vs-AI scenario simulations
npm run build        # typecheck + production web build (dist/)
```

Desktop (Electron):

```bash
npm run electron:dev   # run `npm run dev` first in another terminal
npm run dist           # package with electron-builder -> release/
```

Set `IRONFRONT_STEAM_APP_ID` to your App ID (defaults to 480, Valve's test app).
The game runs fine without Steam; achievements are recorded locally and
synced when Steam becomes available.

## Controls

| Input | Action |
| --- | --- |
| Left click | Select unit / move / attack |
| Right click, Esc | Cancel / deselect / pause menu |
| Drag, WASD, arrows | Pan camera (edge scroll in fullscreen) |
| Mouse wheel | Zoom |
| Enter | End turn |
| G / R / L | Generals / Reserves / Battle log |

## Core systems

- **Axial hex grid** with elevation (0–3), 14 terrain types (rivers, bridges, roads, forests, hills, mountains, marsh, cities, factories, fortifications, coast, sea), maps up to 40×30+.
- **Combat:** HP-scaled damage, soft/hard attack vs armor, terrain/elevation/entrenchment defense, ranged fire that draws no counter, melee counterattacks, splash, ambush, fort-busting.
- **Morale:** High / Normal / Low / Chaos states driven by damage, flanking, encirclement and supply; Chaos units cannot attack.
- **Supply:** per-side pool with city/factory income; supply-line flood fill; encirclement detection.
- **Generals & special forces:** data-driven JSON; skill trees with prerequisites; XP and levels; a general retreats if their unit is destroyed.
- **Tactical AI:** utility scoring of every reachable hex × attack option (damage trade, cover, threat, flanking, objectives, supply, general preservation), stance-aware (attack/defend), plus strategic spending.
- **Fog of war**, recon flights, weather (clear/overcast/rain/snow/fog) affecting movement, vision, damage and air operations.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the codebase layout.
