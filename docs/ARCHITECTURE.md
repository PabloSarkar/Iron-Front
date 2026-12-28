# Architecture

The codebase has three strict layers. Dependencies only point downward.

```
ui/ (React HUD, menus)  ──►  state/ (Zustand store + GameController)
                                   │
                   ┌───────────────┼────────────────┐
                   ▼               ▼                ▼
             render/ (Pixi)    audio/ (WebAudio)   platform/ (saves, settings, Steam)
                   │
                   ▼
             core/ (pure TypeScript rules engine — no DOM, no Pixi)
                   ▲
             data/ (JSON content: terrain, units, generals, skills, special forces, scenarios)
```

## core/ — simulation (deterministic, serializable)

| Module | Purpose |
| --- | --- |
| `hex/hex.ts` | Axial coordinates, distance, rings, lines, offset↔axial, pixel layout |
| `types.ts` | Every data type: tiles, units, generals, modifiers, scenarios, `GameState` |
| `rules.ts` | Typed registry over the JSON content + all balance knobs (`BALANCE`) |
| `modifiers/` | Unified modifier pipeline — skills, terrain affinities and special forces all emit `Modifier`s |
| `combat/` | Damage formula, counterattack rules, flanking, splash, `previewAttack` for UI/AI |
| `morale/` | Morale thresholds and multipliers |
| `supply/` | Supply network flood fill, encirclement, income, reinforcement cost |
| `units/movement.ts` | Dijkstra reach with terrain/weather costs and zones of control |
| `units/vision.ts` | Fog of war with vision-blocking terrain and elevation |
| `generals/` | XP, levelling, skill-tree validation |
| `game/engine.ts` | `createGame`, `applyCommand(state, Command) → GameEvent[]`, turn flow, victory |
| `ai/ai.ts` | Utility AI that emits ordinary `Command`s (it cannot break rules) |
| `map/generator.ts` | Procedural terrain generator used by `scripts/gen-maps.ts` |

`GameState` is plain JSON, and the RNG state lives inside it, so saves, replays
and AI simulation are reproducible.

## render/ — PixiJS v8 presentation

`GameRenderer` owns the Pixi `Application`, the camera and input. It **never mutates
state**: it renders snapshots and animates the `GameEvent`s returned by the
engine (movement interpolation, recoil, muzzle flashes, shell arcs, tracers,
explosions, floating numbers, screen shake, air raids, radar sweeps), then
re-syncs to the authoritative state.

- `layout.ts` — 2.5D projection (tilted plane + elevation offset) and elevation-aware picking.
- `art/terrainArt.ts` — procedural painted tiles cached by terrain/variant/neighbour mask (rivers, roads and coasts connect). Replace with painted PNGs via `TERRAIN_OVERRIDES`.
- `art/unitArt.ts` — multi-part unit sprites (hull, turret/gun pivot, muzzle point).
- `layers/` — Terrain (with animated water shader), Overlay (highlights, path, fog), Units, FX, Weather.
- `fx/` — tween engine, pooled particle system, water GLSL filter.

## state/

`GameController` routes input → `Command` → engine → renderer playback → store
`bump()`. It also runs the AI loop step by step, so every AI action is animated.

## platform/

`bridge.ts` defines the typed `window.ironFront` contract exposed by
`electron/preload.ts`. Saves, settings, display and Steam calls go through it
in the desktop build, and fall back to localStorage and browser APIs on the web.

## Content pipeline

All game content is data:

- Add units in `src/data/units.json`, generals in `generals.json`, skills in `skills.json`, special forces in `specialForces.json`.
- Scenarios: edit `scripts/gen-maps.ts` (designer-placed cities, rivers, forces + procedural terrain) and run `npm run gen:maps`; the JSON in `src/data/scenarios/` can then be hand-edited.
- Mods/DLC can call `registerContent()` at startup.

## Next steps

- Replace procedural art/audio with painted sprite sheets and recorded samples (`AudioManager.registerSample`).
- Campaign layer (persistent generals/army between scenarios).
- AI difficulty levels and fog-respecting AI.
- Balance pass driven by the headless AI-vs-AI simulation in `tests/`.
