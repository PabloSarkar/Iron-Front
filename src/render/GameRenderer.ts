/**
 * GameRenderer: owns the Pixi Application, scene graph, camera and input.
 * It never mutates GameState — it renders snapshots and plays back GameEvents
 * produced by the engine as animations, then re-syncs to the authoritative state.
 */
import { Application, Container } from 'pixi.js';
import { hexDistance, type Hex } from '../core/hex/hex';
import { tileAt } from '../core/map/map';
import { unitType } from '../core/rules';
import type { GameEvent } from '../core/game/engine';
import type { GameState, Unit } from '../core/types';
import type { AudioManager } from '../audio/AudioManager';
import { Camera } from './Camera';
import { Ease, Tweener } from './fx/tween';
import { FxLayer } from './layers/FxLayer';
import { OverlayLayer, type Highlights } from './layers/OverlayLayer';
import { TerrainLayer } from './layers/TerrainLayer';
import { UnitLayer, type UnitView } from './layers/UnitLayer';
import { WeatherLayer } from './layers/WeatherLayer';
import { hexToWorldOnMap, mapWorldBounds, worldToHex, HEX_W } from './layout';
import { strSeed } from './art/noise';
import { SCENARIOS } from '../data/scenarios';

export interface RendererCallbacks {
  onHover(h: Hex | null): void;
  onClick(h: Hex): void;
  onRightClick(h: Hex | null): void;
}

export interface RenderSettings {
  animationSpeed: number;
  showGrid: boolean;
  edgeScroll: boolean;
  particleDensity: number;
}

export class GameRenderer {
  readonly app = new Application();
  readonly tw = new Tweener();
  private world = new Container();
  camera = new Camera(this.world);
  readonly terrain = new TerrainLayer();
  readonly overlay = new OverlayLayer();
  readonly units = new UnitLayer();
  readonly fx = new FxLayer(this.tw);
  readonly weather = new WeatherLayer();
  private state: GameState | null = null;
  private visible: Set<string> | null = null;
  private el: HTMLElement | null = null;
  private keys = new Set<string>();
  private pointer = { x: -1, y: -1, inside: false };
  private drag: { x: number; y: number; moved: boolean; button: number } | null = null;
  private lastHover = '';
  private disposers: (() => void)[] = [];
  settings: RenderSettings = { animationSpeed: 1, showGrid: false, edgeScroll: true, particleDensity: 1 };

  constructor(
    private cb: RendererCallbacks,
    private audio: AudioManager | null,
  ) {}

  private initialized = false;
  private destroyRequested = false;

  /** Resolves false if the renderer was destroyed while initializing. */
  async init(el: HTMLElement): Promise<boolean> {
    this.el = el;
    await this.app.init({
      resizeTo: el,
      background: '#14120d',
      antialias: true,
      autoDensity: true,
      resolution: Math.min(2, window.devicePixelRatio || 1),
      preference: 'webgl',
    });
    this.initialized = true;
    if (this.destroyRequested) {
      this.destroy();
      return false;
    }
    el.appendChild(this.app.canvas);
    this.app.canvas.style.display = 'block';
    this.world.addChild(this.terrain.container, this.overlay.under, this.units.container, this.fx.container, this.overlay.over, this.weather.world);
    this.app.stage.addChild(this.world, this.weather.screen);
    this.app.ticker.add((t) => this.tick(t.deltaMS));
    this.bindInput(this.app.canvas);
    const ro = new ResizeObserver(() => this.onResize());
    ro.observe(el);
    this.disposers.push(() => ro.disconnect());
    this.onResize();
    return true;
  }

  private onResize(): void {
    if (!this.el) return;
    const w = this.el.clientWidth;
    const h = this.el.clientHeight;
    this.camera.setView(w, h);
    this.weather.resize(w, h);
  }

  applySettings(s: Partial<RenderSettings>): void {
    this.settings = { ...this.settings, ...s };
    this.tw.speed = this.settings.animationSpeed;
    this.fx.particles.density = this.settings.particleDensity;
    this.weather.density = this.settings.particleDensity;
    if (this.overlay.showGrid !== this.settings.showGrid) {
      this.overlay.showGrid = this.settings.showGrid;
      this.overlay.drawGrid();
    }
  }

  /** Full rebuild for a new mission. */
  load(state: GameState, visible: Set<string> | null): void {
    this.state = state;
    const scen = SCENARIOS[state.scenarioId];
    const season = scen?.season ?? 'summer';
    this.terrain.build(
      state.map,
      { season, seed: strSeed(state.scenarioId), ruins: scen?.ruins },
      { axis: state.factions.axis.nation, allies: state.factions.allies.nation },
    );
    this.overlay.setMap(state.map);
    const b = mapWorldBounds(state.map);
    this.camera.bounds = b;
    this.weather.setWorldSize(b.maxX, b.maxY);
    this.sync(state, visible);
    // Start centered on the player's forces.
    const mine = Object.values(state.units).filter((u) => state.factions[u.faction].controller === 'human');
    const focus = mine.length ? mine : Object.values(state.units);
    if (focus.length) {
      const cx = focus.reduce((s, u) => s + hexToWorldOnMap(state.map, u.pos).x, 0) / focus.length;
      const cy = focus.reduce((s, u) => s + hexToWorldOnMap(state.map, u.pos).y, 0) / focus.length;
      this.camera.centerOn(cx + HEX_W * 2, cy, true);
    }
  }

  sync(state: GameState, visible: Set<string> | null): void {
    this.state = state;
    this.visible = visible;
    this.units.sync(state, visible);
    this.overlay.drawFog(visible);
    this.terrain.drawOwnership(state.map);
    this.weather.set(state.weather);
  }

  setHighlights(h: Highlights): void {
    this.overlay.set(h);
  }

  focusHex(h: Hex): void {
    if (!this.state) return;
    const p = hexToWorldOnMap(this.state.map, h);
    this.camera.centerOn(p.x, p.y);
  }

  /** Is a world point roughly on screen (for auto-follow during AI turns)? */
  private onScreen(x: number, y: number, margin = 80): boolean {
    const s = this.camera.worldToScreen(x, y);
    return s.x > margin && s.y > margin && s.x < this.camera.viewW - margin && s.y < this.camera.viewH - margin;
  }

  // ---------------------------------------------------------------- event playback

  async play(events: GameEvent[], follow: boolean): Promise<void> {
    for (const ev of events) await this.playOne(ev, follow);
  }

  private view(id: string): UnitView | undefined {
    return this.units.views.get(id);
  }

  private isVisible(v: UnitView | undefined): boolean {
    return !!v && v.container.visible;
  }

  private async playOne(ev: GameEvent, follow: boolean): Promise<void> {
    const st = this.state;
    if (!st) return;
    switch (ev.type) {
      case 'moved': {
        const v = this.view(ev.unitId);
        if (!v) return;
        const u = st.units[ev.unitId];
        const t = u ? unitType(u.type) : null;
        const vehicle = t && t.movementClass !== 'foot';
        const pts = ev.path.map((h) => hexToWorldOnMap(st.map, h));
        const end = pts[pts.length - 1];
        const show = !this.visible || this.visible.has(`${ev.path[ev.path.length - 1].q},${ev.path[ev.path.length - 1].r}`) || v.container.visible;
        if (show) {
          v.container.visible = true;
          if (follow && !this.onScreen(end.x, end.y, 140)) {
            this.camera.centerOn(end.x, end.y);
            await this.tw.wait(250);
          }
          if (vehicle) this.audio?.play(t!.movementClass === 'naval' ? 'shipEngine' : t!.armored ? 'tankEngine' : 'truckEngine');
          else this.audio?.play('footsteps');
        }
        const per = show ? (vehicle ? 120 : 160) : 0;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          v.faceToward(b.x - a.x);
          await this.tw.run(per, (k) => {
            v.container.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k - Math.sin(k * Math.PI) * (vehicle ? 1 : 2.5));
            if (show && vehicle && Math.random() < 0.35) this.fx.particles.dust(v.container.x - (v.facingLeft ? -14 : 14), v.container.y + 4, 1);
          });
        }
        this.units.sortDepth();
        return;
      }

      case 'combat': {
        const a = this.view(ev.attackerId);
        const d = this.view(ev.defenderId);
        const au = st.units[ev.attackerId];
        const du = st.units[ev.defenderId];
        const atType = unitType(a?.unit.type ?? au?.type ?? 'de_schuetzen');
        const dfType = unitType(d?.unit.type ?? du?.type ?? 'de_schuetzen');
        const aPos = hexToWorldOnMap(st.map, ev.from);
        const dPos = hexToWorldOnMap(st.map, ev.to);
        const visible = this.isVisible(a) || this.isVisible(d);
        if (follow && visible && !this.onScreen((aPos.x + dPos.x) / 2, (aPos.y + dPos.y) / 2, 160)) {
          this.camera.centerOn((aPos.x + dPos.x) / 2, (aPos.y + dPos.y) / 2);
          await this.tw.wait(300);
        }
        if (a) a.faceToward(dPos.x - aPos.x);
        if (d) d.faceToward(aPos.x - dPos.x);
        await this.strike(a, atType, aPos, dPos, ev.damage, d, ev.ranged, visible);
        for (const s of ev.splash) {
          const sv = this.view(s.unitId);
          if (!sv) continue;
          this.fx.particles.explosion(sv.container.x, sv.container.y - 4, 0.7);
          this.hitUnit(sv, s.damage);
        }
        if (ev.counterDamage > 0 && d) {
          await this.tw.wait(180);
          await this.strike(d, dfType, dPos, aPos, ev.counterDamage, a, hexDistance(ev.from, ev.to) > 1, visible, true);
        }
        await this.tw.wait(220);
        return;
      }

      case 'destroyed': {
        const v = this.view(ev.unitId);
        if (!v) return;
        const { x, y } = v.container;
        this.fx.particles.explosion(x, y - 6, 1.6);
        this.audio?.play('bigExplosion');
        this.camera.shake(0.35);
        await this.tw.run(500, (k) => {
          v.container.alpha = 1 - k;
          v.sprite.root.rotation = (v.facingLeft ? -1 : 1) * k * 0.25;
          v.sprite.root.tint = 0x333333;
        });
        for (let i = 0; i < 6; i++) setTimeout(() => this.fx.particles.damageSmoke(x, y - 4, true), i * 180);
        return;
      }

      case 'airStrike': {
        const tp = hexToWorldOnMap(st.map, ev.target);
        if (follow) {
          this.camera.centerOn(tp.x, tp.y);
          await this.tw.wait(300);
        }
        this.audio?.play('planes');
        const left = this.camera.screenToWorld(0, 0).x;
        const right = this.camera.screenToWorld(this.camera.viewW, 0).x;
        const bombs: Promise<void>[] = [];
        await this.fx.airRaid(
          tp.x,
          tp.y,
          left,
          right,
          (i) => {
            bombs.push(
              (async () => {
                await this.tw.wait(200 + i * 120);
                const ox = (i - 1) * 26 + (Math.random() - 0.5) * 10;
                const oy = (Math.random() - 0.5) * 16;
                this.fx.particles.explosion(tp.x + ox, tp.y + oy, 1.3);
                this.audio?.play('bomb');
                this.camera.shake(0.45);
              })(),
            );
          },
          ev.intercepted,
        );
        await Promise.all(bombs);
        if (ev.intercepted) this.fx.floatText(tp.x, tp.y - 50, 'FLAK!', 0xffb070, 14);
        for (const h of ev.hits) {
          const v = this.view(h.unitId);
          if (v) this.hitUnit(v, h.damage);
        }
        await this.tw.wait(400);
        return;
      }

      case 'recon': {
        const tp = hexToWorldOnMap(st.map, ev.target);
        this.audio?.play('radio');
        await this.fx.radarSweep(tp.x, tp.y, ev.radius * HEX_W);
        return;
      }

      case 'captured': {
        const p = hexToWorldOnMap(st.map, ev.hex);
        this.fx.floatText(p.x, p.y - 34, ev.name ? `${ev.name.toUpperCase()} CAPTURED` : 'CAPTURED', ev.faction === 'axis' ? 0xbfd4ee : 0xff8a7a, 15);
        this.audio?.play('capture');
        this.terrain.drawOwnership(st.map);
        await this.tw.wait(500);
        return;
      }

      case 'reinforced': {
        const v = this.view(ev.unitId);
        if (!v) return;
        this.fx.particles.heal(v.container.x, v.container.y);
        this.fx.floatText(v.container.x, v.container.y - 30, `+${ev.hp - v.hpShown} HP`, 0x9cff8a);
        this.audio?.play('reinforce');
        const from = v.hpShown;
        await this.tw.run(500, (k) => v.drawBar(from + (ev.hp - from) * k, v.unit));
        v.hpShown = ev.hp;
        return;
      }

      case 'deployed': {
        this.sync(st, this.visible);
        const v = this.view(ev.unitId);
        if (!v) return;
        this.audio?.play('deploy');
        const y = v.container.y;
        v.container.alpha = 0;
        await this.tw.run(450, (k) => {
          v.container.alpha = k;
          v.container.y = y - 30 * (1 - k);
        }, Ease.outBack);
        this.fx.particles.dust(v.container.x, v.container.y + 4, 8);
        return;
      }

      case 'generalLevelUp':
      case 'specialForceAttached':
      case 'generalAssigned': {
        const unitId = ev.type === 'generalLevelUp' ? st.generals[ev.generalId]?.assignedUnit : ev.unitId;
        const v = unitId ? this.view(unitId) : undefined;
        if (v) {
          const text = ev.type === 'generalLevelUp' ? `LEVEL ${ev.level}!` : ev.type === 'generalAssigned' ? 'COMMANDER' : 'SPECIAL FORCES';
          this.fx.floatText(v.container.x, v.container.y - 40, text, 0xf2c14e, 14);
          this.audio?.play('promote');
        }
        return;
      }

      default:
        return;
    }
  }

  private async strike(
    a: UnitView | undefined,
    at: ReturnType<typeof unitType>,
    from: { x: number; y: number },
    to: { x: number; y: number },
    damage: number,
    target: UnitView | undefined,
    ranged: boolean,
    visible: boolean,
    _counter = false,
  ): Promise<void> {
    const indirect = at.traits.includes('indirect');
    const rocket = at.sprite === 'rocketTruck';
    const naval = at.movementClass === 'naval';
    const infantry = at.sprite === 'infantry' || at.sprite === 'engineer';
    const m = a?.muzzleWorld() ?? { x: from.x, y: from.y - 10, dir: 0 };

    if (a) {
      // Recoil: kick the gun back along its axis, then settle.
      const g = a.sprite.gun;
      const gx = g.x;
      const kick = infantry ? 0 : a.sprite.big || indirect ? 5 : 3;
      void this.tw.run(260, (k) => {
        const off = Math.sin(Math.min(1, k * 4) * Math.PI * 0.5) * (1 - k) * kick;
        g.x = gx - Math.cos(a.sprite.gunAngle) * off;
        a.sprite.body.x = -off * 0.25 * (a.facingLeft ? -1 : 1);
      });
    }

    if (visible) {
      this.fx.particles.muzzleFlash(m.x, m.y, m.dir, indirect || at.sprite === 'heavyTank' || naval);
      this.audio?.play(infantry ? 'rifles' : rocket ? 'rockets' : indirect || naval ? 'artillery' : at.sprite === 'aaGun' ? 'autocannon' : 'cannon');
    }

    if (rocket) {
      const salvo: Promise<void>[] = [];
      for (let i = 0; i < 5; i++) {
        salvo.push(
          (async () => {
            await this.tw.wait(i * 90);
            await this.fx.shell(m.x, m.y, to.x + (Math.random() - 0.5) * 30, to.y + (Math.random() - 0.5) * 16, { rocket: true, arc: 90 });
            this.fx.particles.explosion(to.x + (Math.random() - 0.5) * 24, to.y + (Math.random() - 0.5) * 10, 0.7);
          })(),
        );
      }
      await Promise.all(salvo);
      this.camera.shake(0.4);
    } else if (indirect || (naval && ranged)) {
      this.audio?.play('whistle');
      await this.fx.shell(m.x, m.y, to.x, to.y - 6);
      this.fx.particles.explosion(to.x, to.y - 6, 1.2);
      this.audio?.play('explosion');
      this.camera.shake(0.3);
    } else {
      await this.fx.tracer(m.x, m.y, to.x, to.y - 10, infantry ? 5 : at.sprite === 'aaGun' ? 6 : 1, infantry ? 0xfff0b0 : 0xffd27a);
      this.fx.particles.explosion(to.x, to.y - 8, infantry ? 0.45 : 0.9);
      this.audio?.play(infantry ? 'impactSmall' : 'explosion');
      if (!infantry) this.camera.shake(0.15);
    }
    if (target) this.hitUnit(target, damage);
  }

  private hitUnit(v: UnitView, damage: number): void {
    const from = v.hpShown;
    const to = Math.max(0, from - damage);
    v.hpShown = to;
    this.fx.floatText(v.container.x, v.container.y - 30, `-${damage}`, damage >= 30 ? 0xff5a3a : 0xffd0a0, damage >= 30 ? 22 : 18);
    const root = v.sprite.root;
    const x0 = root.x;
    void this.tw.run(300, (k) => {
      root.x = x0 + Math.sin(k * Math.PI * 6) * (1 - k) * 3;
      root.tint = k < 0.5 ? 0xff9a8a : 0xffffff;
      v.drawBar(from + (to - from) * Math.min(1, k * 1.5), v.unit);
    });
  }

  // ---------------------------------------------------------------- frame update

  private tick(dtMs: number): void {
    const dt = Math.min(50, dtMs);
    this.tw.update(dt);
    this.handleKeysAndEdges(dt);
    this.camera.update(dt);
    this.terrain.update(dt);
    this.overlay.update(dt);
    this.fx.update(dt);
    this.weather.update(dt);
    // Ambient emitters: chimney smoke, damaged-unit smoke trails.
    if (Math.random() < 0.25 * this.settings.particleDensity) {
      for (const c of this.terrain.chimneys) if (Math.random() < 0.3 && this.onScreen(c.x, c.y, -40)) this.fx.particles.chimneySmoke(c.x, c.y);
      // Burning ruins: thick black smoke columns.
      for (const f of this.terrain.fires) if (Math.random() < 0.35 && this.onScreen(f.x, f.y, -60)) this.fx.particles.damageSmoke(f.x, f.y, true);
    }
    for (const v of this.units.views.values()) {
      if (!v.container.visible) continue;
      const frac = v.hpShown / v.maxHp;
      if (frac >= 0.5) continue;
      v.smokeTimer -= dt;
      if (v.smokeTimer <= 0) {
        v.smokeTimer = frac < 0.25 ? 90 : 170;
        this.fx.particles.damageSmoke(v.container.x + (Math.random() - 0.5) * 10, v.container.y - 12, frac < 0.25);
      }
    }
  }

  private handleKeysAndEdges(dt: number): void {
    const speed = 0.9 * dt;
    let dx = 0;
    let dy = 0;
    if (this.keys.has('a') || this.keys.has('arrowleft')) dx -= speed;
    if (this.keys.has('d') || this.keys.has('arrowright')) dx += speed;
    if (this.keys.has('w') || this.keys.has('arrowup')) dy -= speed;
    if (this.keys.has('s') || this.keys.has('arrowdown')) dy += speed;
    if (this.settings.edgeScroll && this.pointer.inside && !this.drag && document.fullscreenElement) {
      const m = 14;
      if (this.pointer.x < m) dx -= speed;
      if (this.pointer.y < m) dy -= speed;
      if (this.pointer.x > this.camera.viewW - m) dx += speed;
      if (this.pointer.y > this.camera.viewH - m) dy += speed;
    }
    if (dx || dy) this.camera.panSmooth(dx, dy);
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    const local = (e: PointerEvent | WheelEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const hexAt = (sx: number, sy: number): Hex | null => {
      if (!this.state) return null;
      const w = this.camera.screenToWorld(sx, sy);
      return worldToHex(this.state.map, w.x, w.y);
    };
    const onDown = (e: PointerEvent) => {
      const p = local(e);
      this.drag = { x: p.x, y: p.y, moved: false, button: e.button };
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      const p = local(e);
      this.pointer = { x: p.x, y: p.y, inside: true };
      if (this.drag) {
        const ddx = p.x - this.drag.x;
        const ddy = p.y - this.drag.y;
        if (this.drag.moved || Math.hypot(ddx, ddy) > 6) {
          this.drag.moved = true;
          this.camera.panBy(-ddx, -ddy);
          this.drag.x = p.x;
          this.drag.y = p.y;
        }
      }
      const h = hexAt(p.x, p.y);
      const key = h ? `${h.q},${h.r}` : '';
      if (key !== this.lastHover) {
        this.lastHover = key;
        this.cb.onHover(h);
      }
    };
    const onUp = (e: PointerEvent) => {
      const d = this.drag;
      this.drag = null;
      if (!d || d.moved) return;
      const p = local(e);
      const h = hexAt(p.x, p.y);
      if (e.button === 2) this.cb.onRightClick(h);
      else if (e.button === 0 && h) {
        this.audio?.play('click');
        this.cb.onClick(h);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      this.camera.zoomAt(p.x, p.y, e.deltaY < 0 ? 1.12 : 1 / 1.12);
    };
    const onLeave = () => {
      this.pointer.inside = false;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keys.add(e.key.toLowerCase());
    };
    const onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());
    const noMenu = (e: Event) => e.preventDefault();
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', noMenu);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
    this.disposers.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    });
  }

  /** Tile under a hex for UI tooltips. */
  tileInfo(h: Hex) {
    return this.state ? tileAt(this.state.map, h) : undefined;
  }

  unitViewVisible(u: Unit): boolean {
    return this.view(u.id)?.container.visible ?? false;
  }

  private destroyed = false;

  destroy(): void {
    if (this.destroyed) return;
    if (!this.initialized) {
      // Pixi can't be torn down mid-init; finish init, then destroy.
      this.destroyRequested = true;
      return;
    }
    this.destroyed = true;
    this.tw.clear();
    for (const d of this.disposers) d();
    this.app.destroy(true, { children: true });
  }
}
