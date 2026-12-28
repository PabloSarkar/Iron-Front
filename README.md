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

## Historical content

Iron Front's armies, commanders and battles are historical:

- **Scenarios:** *The Dnieper Line* (Mogilev, July 1941: Panzergruppe 2 against the Soviet Western Front) and *Operation Uranus* (Don bend, November 1942: the Soviet encirclement of the German 6th Army through the Romanian 3rd and 4th Armies).
- **Units:** 66 nation-specific types (Germany, Romania, USSR, USA, UK), from the Panzer 38(t) and T-26 to the Tiger I, ML-20 and BM-13. Each type carries its real service dates, and the scenario generator rejects anything not yet in service on the battle's date.
- **Generals:** 15 real commanders at the rank and command they held at the time (Guderian, Model, Paulus, Hoth, Dumitrescu, Timoshenko, Vatutin, Rokossovsky, Yeryomenko and others). A general may only lead units of their own nation; Romania fights as a co-belligerent on the Axis side.
- **Special forces:** historical formations such as s.Pz.Abt. 502, the Brandenburgers and Filippov's forward detachment at Kalach.

Visuals are painted procedurally at load time: a single seamless terrain map with relief shading, meandering rivers, curved roads, field systems, forests and Eastern European villages with Orthodox churches, plus per-model vehicle and soldier art in period paint, national markings and winter whitewash.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the codebase layout.
