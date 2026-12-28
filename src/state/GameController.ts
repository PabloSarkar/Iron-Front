/**
 * GameController: the bridge between player input, the rules engine, the AI,
 * the renderer and audio. Owns the authoritative GameState for the session.
 */
import { nextAiCommand } from '../core/ai/ai';
import { canAttackFrom, previewAttack } from '../core/combat/combat';
import { applyCommand, deployHexes, scenarioRef, createGame, type Command, type GameEvent, type ScenarioRuntime } from '../core/game/engine';
import { hexEquals, hexKey, hexRange, type Hex } from '../core/hex/hex';
import { inBounds } from '../core/map/map';
import { BALANCE, GENERALS, WEATHER } from '../core/rules';
import { computeReach, pathTo, unitAt } from '../core/units/movement';
import { computeVisibility } from '../core/units/vision';
import type { FactionId, GameState, ScenarioDef } from '../core/types';
import { audio } from '../audio/AudioManager';
import { GameRenderer } from '../render/GameRenderer';
import { SCENARIOS } from '../data/scenarios';
import { loadGame, saveGame } from '../platform/saves';
import { ACHIEVEMENTS, unlockAchievement } from '../platform/steam';
import { useStore, type InputMode } from './store';

const store = () => useStore.getState();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class GameController {
  state: GameState | null = null;
  scenario: ScenarioDef | null = null;
  private rt: ScenarioRuntime | null = null;
  renderer: GameRenderer | null = null;
  private aiActed = new Set<string>();
  private aiTurnKey = '';
  private aiRunning = false;

  // ---------------------------------------------------------------- lifecycle

  newGame(scenarioId: string, playerFaction?: FactionId): void {
    const scen = SCENARIOS[scenarioId];
    this.scenario = scen;
    this.rt = scenarioRef(scen);
    this.state = createGame(scen, { playerFaction, seed: (Date.now() & 0x7fffffff) | 1 });
    store().set({ scenario: scen, game: this.state, screen: 'game', gameOver: null, selectedUnit: null, mode: { kind: 'normal' }, panel: null });
    store().bump();
  }

  async loadSlot(slot: string): Promise<boolean> {
    const file = await loadGame(slot);
    if (!file) return false;
    const scen = SCENARIOS[file.state.scenarioId];
    if (!scen) throw new Error(`Save references unknown scenario ${file.state.scenarioId}`);
    this.scenario = scen;
    this.rt = scenarioRef(scen);
    this.state = file.state;
    store().set({ scenario: scen, game: this.state, screen: 'game', gameOver: null, selectedUnit: null, mode: { kind: 'normal' }, panel: null });
    if (this.renderer) this.renderer.load(this.state, this.visibility());
    store().bump();
    return true;
  }

  async save(slot: string, name: string): Promise<void> {
    if (!this.state) return;
    await saveGame(slot, name, this.state);
    store().toast('Game saved.', 'success');
  }

  async attachRenderer(el: HTMLElement): Promise<void> {
    const r = new GameRenderer(
      {
        onHover: (h) => this.hover(h),
        onClick: (h) => void this.click(h),
        onRightClick: () => this.cancel(),
      },
      audio,
    );
    this.renderer = r;
    const ok = await r.init(el);
    if (!ok || this.renderer !== r) {
      r.destroy();
      return;
    }
    this.applySettings();
    if (this.state) {
      r.load(this.state, this.visibility());
      audio.startAmbient(this.state.weather);
      this.announceTurn();
      if (this.isAiTurn()) void this.runAi();
    }
  }

  detachRenderer(): void {
    audio.stopAmbient();
    const r = this.renderer;
    this.renderer = null;
    r?.destroy();
  }

  quitToMenu(): void {
    this.detachRenderer();
    this.state = null;
    store().set({ screen: 'menu', game: null, panel: null, gameOver: null, banner: null });
  }

  applySettings(): void {
    const s = store().settings;
    audio.setVolumes(s.volumes);
    this.renderer?.applySettings({
      animationSpeed: s.gameplay.animationSpeed,
      showGrid: s.gameplay.showGrid,
      edgeScroll: s.gameplay.edgeScroll,
      particleDensity: s.gameplay.particleDensity,
    });
    if (this.renderer && this.state) this.renderer.sync(this.state, this.visibility());
  }

  // ---------------------------------------------------------------- helpers

  humanFaction(): FactionId | null {
    if (!this.state) return null;
    const hs = (['axis', 'allies'] as FactionId[]).filter((f) => this.state!.factions[f].controller === 'human');
    return hs.length === 1 ? hs[0] : null;
  }

  isHumanTurn(): boolean {
    return !!this.state && this.state.factions[this.state.activeFaction].controller === 'human' && this.state.phase === 'playing';
  }

  isAiTurn(): boolean {
    return !!this.state && this.state.factions[this.state.activeFaction].controller === 'ai' && this.state.phase === 'playing';
  }

  visibility(): Set<string> | null {
    const h = this.humanFaction();
    if (!this.state || !h || !store().settings.gameplay.fogOfWar) return null;
    return computeVisibility(this.state, h);
  }

  private refreshHighlights(): void {
    const r = this.renderer;
    const st = this.state;
    if (!r || !st) return;
    const s = store();
    const mode = s.mode;
    const hl: Parameters<GameRenderer['setHighlights']>[0] = { hover: s.hoverHex };
    const vis = this.visibility();
    if (mode.kind === 'deploy') {
      const res = st.factions[st.activeFaction].reserves.find((x) => x.id === mode.reserveId);
      if (res) hl.deploy = deployHexes(st, st.activeFaction, res.unitType);
    } else if ((mode.kind === 'airStrike' || mode.kind === 'recon') && s.hoverHex) {
      hl.target = hexRange(s.hoverHex, mode.kind === 'airStrike' ? 1 : BALANCE.reconRadius).filter((h) => inBounds(st.map, h));
    } else if (s.selectedUnit) {
      const u = st.units[s.selectedUnit];
      if (u) {
        hl.selected = u.pos;
        if (u.faction === st.activeFaction && this.isHumanTurn()) {
          if (!u.attacked) {
            const reach = computeReach(st, u);
            hl.move = [...reach.values()].filter((n) => n.canStop && !hexEquals(n.hex, u.pos)).map((n) => n.hex);
            if (s.hoverHex && reach.get(hexKey(s.hoverHex))?.canStop) hl.path = pathTo(reach, s.hoverHex) ?? undefined;
          }
          hl.attack = Object.values(st.units)
            .filter((e) => e.faction !== u.faction && (!vis || vis.has(hexKey(e.pos))) && canAttackFrom(st, u, e))
            .map((e) => e.pos);
        }
      }
    }
    r.setHighlights(hl);
  }

  // ---------------------------------------------------------------- input

  hover(h: Hex | null): void {
    const st = this.state;
    if (!st) return;
    const s = store();
    const vis = this.visibility();
    const u = h ? unitAt(st, h) : undefined;
    const hoverUnit = u && (!vis || u.faction === this.humanFaction() || vis.has(hexKey(u.pos))) ? u.id : null;
    let preview: typeof s.preview = null;
    if (s.selectedUnit && u && hoverUnit) {
      const a = st.units[s.selectedUnit];
      if (a && a.faction !== u.faction && canAttackFrom(st, a, u)) preview = { ...previewAttack(st, a, u), targetId: u.id };
    }
    s.set({ hoverHex: h, hoverUnit, preview });
    this.refreshHighlights();
  }

  cancel(): void {
    const s = store();
    if (s.mode.kind !== 'normal') s.set({ mode: { kind: 'normal' } });
    else s.set({ selectedUnit: null, preview: null });
    this.refreshHighlights();
  }

  setMode(mode: InputMode): void {
    store().set({ mode, panel: null });
    this.refreshHighlights();
  }

  selectUnit(id: string | null): void {
    store().set({ selectedUnit: id, mode: { kind: 'normal' } });
    if (id && this.state?.units[id]) {
      audio.play('select');
      this.renderer?.focusHex(this.state.units[id].pos);
    }
    this.refreshHighlights();
  }

  async click(h: Hex): Promise<unknown> {
    const st = this.state;
    const s = store();
    if (!st || s.busy) return;
    const mode = s.mode;
    const human = this.isHumanTurn();
    const clicked = unitAt(st, h);
    const vis = this.visibility();

    if (mode.kind === 'airStrike' && human) {
      s.set({ mode: { kind: 'normal' } });
      return this.exec({ type: 'airStrike', target: h });
    }
    if (mode.kind === 'recon' && human) {
      s.set({ mode: { kind: 'normal' } });
      return this.exec({ type: 'recon', target: h });
    }
    if (mode.kind === 'deploy' && human) {
      s.set({ mode: { kind: 'normal' } });
      return this.exec({ type: 'deploy', reserveId: mode.reserveId, at: h });
    }
    if (mode.kind === 'assignGeneral' && human) {
      s.set({ mode: { kind: 'normal' } });
      if (clicked) return this.exec({ type: 'assignGeneral', generalId: mode.generalId, unitId: clicked.id });
      return;
    }

    const sel = s.selectedUnit ? st.units[s.selectedUnit] : undefined;
    if (clicked && (!vis || clicked.faction === this.humanFaction() || vis.has(hexKey(clicked.pos)))) {
      if (sel && human && sel.faction === st.activeFaction && clicked.faction !== sel.faction) {
        if (canAttackFrom(st, sel, clicked)) return this.exec({ type: 'attack', unitId: sel.id, targetId: clicked.id });
        s.toast('Target out of range.', 'error');
        audio.play('error');
        return;
      }
      this.selectUnit(clicked.id);
      return;
    }
    if (sel && human && sel.faction === st.activeFaction && !sel.attacked) {
      const node = computeReach(st, sel).get(hexKey(h));
      if (node?.canStop && !hexEquals(h, sel.pos)) return this.exec({ type: 'move', unitId: sel.id, to: h });
    }
    s.set({ selectedUnit: null, preview: null });
    this.refreshHighlights();
  }

  // ---------------------------------------------------------------- command execution

  async exec(cmd: Command): Promise<boolean> {
    const st = this.state;
    if (!st || !this.rt) return false;
    const s = store();
    if (s.busy && !this.aiRunning) return false;
    const r = applyCommand(st, cmd, this.rt);
    if (!r.ok) {
      if (this.isHumanTurn()) {
        s.toast(r.error, 'error');
        audio.play('error');
      }
      return false;
    }
    s.set({ busy: true, preview: null });
    this.renderer?.setHighlights({});
    const humanActing = st.factions[st.activeFaction].controller === 'human' || cmd.type === 'endTurn';
    try {
      if (this.renderer) await this.renderer.play(r.events, !humanActing || cmd.type === 'airStrike');
    } catch (e) {
      console.error('Animation error', e);
    }
    this.handleEvents(r.events);
    this.renderer?.sync(st, this.visibility());
    // Keep selection if the unit still has things to do.
    const sel = store().selectedUnit ? st.units[store().selectedUnit!] : undefined;
    if (!sel) store().set({ selectedUnit: null });
    store().set({ busy: false });
    store().bump();
    this.refreshHighlights();
    return true;
  }

  private handleEvents(events: GameEvent[]): void {
    const s = store();
    for (const ev of events) {
      switch (ev.type) {
        case 'turnStart':
          this.announceTurn();
          if (this.renderer && this.state) audio.startAmbient(this.state.weather);
          break;
        case 'gameOver':
          s.set({ gameOver: { winner: ev.winner, stars: ev.stars } });
          audio.play(this.state?.phase === 'victory' ? 'victory' : 'defeat');
          break;
        case 'achievement':
          void unlockAchievement(ev.id).then((isNew) => {
            if (isNew) s.toast(`Achievement unlocked: ${ACHIEVEMENTS[ev.id]?.name ?? ev.id}`, 'achievement');
          });
          break;
        case 'generalLevelUp':
          if (this.state && this.state.factions[this.state.activeFaction].controller === 'human')
            s.toast(`${GENERALS[ev.generalId]?.name} reached level ${ev.level} — skill point available!`, 'success');
          break;
        case 'generalRetreated':
          s.toast(`${GENERALS[ev.generalId]?.name} has retreated from the front!`, 'error');
          break;
      }
    }
  }

  private announceTurn(): void {
    const st = this.state;
    if (!st) return;
    const f = st.factions[st.activeFaction];
    const mine = f.controller === 'human';
    audio.play('turn');
    store().set({
      banner: {
        title: mine ? `Turn ${st.turn} — Your Command` : `Turn ${st.turn} — Enemy Operations`,
        sub: `${WEATHER[st.weather].name} • ${st.turnLimit - st.turn + 1} turns remaining`,
        faction: st.activeFaction,
      },
    });
    setTimeout(() => store().set({ banner: null }), 1900);
  }

  async endTurn(): Promise<void> {
    if (!this.isHumanTurn() || store().busy) return;
    store().set({ selectedUnit: null, mode: { kind: 'normal' } });
    await this.exec({ type: 'endTurn' });
    if (this.isAiTurn()) await this.runAi();
  }

  private async runAi(): Promise<void> {
    if (this.aiRunning) return;
    this.aiRunning = true;
    store().set({ aiThinking: true });
    await sleep(900);
    try {
      let guard = 0;
      while (this.state && this.isAiTurn() && this.renderer && guard++ < 400) {
        const st = this.state;
        const key = `${st.turn}:${st.activeFaction}`;
        if (key !== this.aiTurnKey) {
          this.aiTurnKey = key;
          this.aiActed = new Set();
        }
        const cmd = nextAiCommand(st, st.activeFaction, undefined, this.aiActed);
        const ok = await this.exec(cmd);
        if (!ok && 'unitId' in cmd) this.aiActed.add(cmd.unitId);
        if (!ok && cmd.type === 'endTurn') break;
        await sleep(cmd.type === 'move' ? 60 : 120);
      }
    } finally {
      this.aiRunning = false;
      store().set({ aiThinking: false });
    }
  }
}

export const controller = new GameController();
