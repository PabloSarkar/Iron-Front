/**
 * Unit views: sprite + HP bar + morale/general/special-force badges.
 * Views are reconciled against GameState via `sync`, and animated by the
 * renderer's event player through the helpers below.
 */
import { Container, Graphics, Text } from 'pixi.js';
import { hexKey } from '../../core/hex/hex';
import { maxHpOf } from '../../core/combat/combat';
import { moraleState } from '../../core/morale/morale';
import { SPECIAL_FORCES, unitType } from '../../core/rules';
import type { GameState, MoraleState, Unit } from '../../core/types';
import { SCENARIOS } from '../../data/scenarios';
import { buildUnitSprite, unitBasePlate, type UnitSprite } from '../art/unitArt';
import { hexToWorldOnMap } from '../layout';

const MORALE_COLOR: Record<MoraleState, number> = { high: 0x63d46b, normal: 0xe8d36a, low: 0xe58a3a, chaos: 0xd8332a };

export class UnitView {
  readonly container = new Container();
  readonly sprite: UnitSprite;
  private bar = new Graphics();
  private badges = new Container();
  hpShown: number;
  maxHp: number;
  facingLeft = false;
  smokeTimer = Math.random() * 300;

  constructor(
    readonly id: string,
    readonly unit: Unit,
    readonly faction: Unit['faction'],
    state: GameState,
  ) {
    const t = unitType(unit.type);
    const sf = unit.specialForceId ? SPECIAL_FORCES[unit.specialForceId] : undefined;
    const season = SCENARIOS[state.scenarioId]?.season ?? 'summer';
    this.sprite = buildUnitSprite(t, { season, model: sf?.model });
    const plate = unitBasePlate(t.nation, faction);
    this.container.addChild(plate, this.sprite.root, this.bar, this.badges);
    this.maxHp = maxHpOf(state, unit);
    this.hpShown = unit.hp;
    this.setFacing(unit.facing);
    this.refresh(unit, state);
  }

  setFacing(dir: number): void {
    // Directions 2,3,4 (NW, W, SW) face left.
    this.facingLeft = dir === 2 || dir === 3 || dir === 4;
    this.sprite.body.scale.x = this.facingLeft ? -1 : 1;
  }

  faceToward(dx: number): void {
    if (Math.abs(dx) < 1) return;
    this.facingLeft = dx < 0;
    this.sprite.body.scale.x = this.facingLeft ? -1 : 1;
  }

  /** Muzzle position in layer-space. */
  muzzleWorld(): { x: number; y: number; dir: number } {
    const s = this.sprite;
    const ang = s.gun.rotation;
    const mx = s.gun.x + Math.cos(ang) * s.muzzle.x - Math.sin(ang) * s.muzzle.y;
    const my = s.gun.y + Math.sin(ang) * s.muzzle.x + Math.cos(ang) * s.muzzle.y;
    const flip = this.facingLeft ? -1 : 1;
    const k = s.root.scale.y;
    return {
      x: this.container.x + (s.body.x + mx * flip) * k,
      y: this.container.y + (s.body.y + my) * k,
      dir: this.facingLeft ? Math.PI - ang : ang,
    };
  }

  refresh(unit: Unit, state: GameState): void {
    this.maxHp = maxHpOf(state, unit);
    this.drawBar(this.hpShown, unit);
    this.badges.removeChildren().forEach((c) => c.destroy());
    let bx = -22;
    if (unit.generalId) {
      const star = new Graphics().circle(0, 0, 6.5).fill(0x2a2216).stroke({ width: 1.2, color: 0xf2c14e }).star(0, 0, 5, 4.6, 2).fill(0xf2c14e);
      star.position.set(bx, -30);
      this.badges.addChild(star);
      bx += 14;
    }
    if (unit.specialForceId) {
      const sf = SPECIAL_FORCES[unit.specialForceId];
      const b = new Container();
      b.addChild(new Graphics().roundRect(-6, -6, 12, 12, 2).fill(0x7a1d18).stroke({ width: 1, color: 0xf0d8a0 }));
      b.position.set(bx, -30);
      const tx = new Text({ text: sf?.badge ?? '?', style: { fontFamily: 'Arial', fontSize: 9, fontWeight: '900', fill: 0xf8ecd0 } });
      tx.anchor.set(0.5);
      tx.resolution = 2;
      b.addChild(tx);
      this.badges.addChild(b);
      bx += 14;
    }
    if (unit.encircled) {
      const e = new Graphics().circle(0, 0, 6).fill(0x5a0f0b).stroke({ width: 1.2, color: 0xff6a5a });
      e.moveTo(-3, -3).lineTo(3, 3).moveTo(3, -3).lineTo(-3, 3).stroke({ width: 1.5, color: 0xffb0a8 });
      e.position.set(bx, -30);
      this.badges.addChild(e);
    }
    this.container.alpha = unit.moved && unit.attacked && state.activeFaction === unit.faction ? 0.82 : 1;
  }

  drawBar(hp: number, unit: Unit): void {
    const frac = Math.max(0, Math.min(1, hp / this.maxHp));
    const w = 34;
    const col = frac > 0.6 ? 0x6fd36a : frac > 0.3 ? 0xe8c14a : 0xe0493a;
    this.bar.clear();
    this.bar.roundRect(-w / 2 - 1, 11, w + 2, 6, 2).fill({ color: 0x0d0c0a, alpha: 0.85 });
    this.bar.rect(-w / 2, 12, w * frac, 4).fill(col);
    // Segment ticks
    for (let i = 1; i < 5; i++) this.bar.rect(-w / 2 + (w / 5) * i, 12, 0.8, 4).fill({ color: 0x000000, alpha: 0.4 });
    // Morale pip
    this.bar.circle(w / 2 + 6, 14, 3.6).fill(MORALE_COLOR[moraleState(unit.morale)]).stroke({ width: 1, color: 0x0d0c0a });
  }
}

export class UnitLayer {
  readonly container = new Container();
  readonly views = new Map<string, UnitView>();

  sync(state: GameState, visible: Set<string> | null): void {
    const seen = new Set<string>();
    for (const u of Object.values(state.units)) {
      seen.add(u.id);
      let v = this.views.get(u.id);
      if (v && v.unit.specialForceId !== u.specialForceId) {
        // A special force can re-equip the unit (e.g. Tigers): rebuild its art.
        v.container.destroy({ children: true });
        this.views.delete(u.id);
        v = undefined;
      }
      if (!v) {
        v = new UnitView(u.id, u, u.faction, state);
        this.views.set(u.id, v);
        this.container.addChild(v.container);
      }
      const p = hexToWorldOnMap(state.map, u.pos);
      v.container.position.set(p.x, p.y);
      v.hpShown = u.hp;
      v.refresh(u, state);
      v.container.visible = !visible || isHumanUnit(state, u) || visible.has(hexKey(u.pos));
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        v.container.destroy({ children: true });
        this.views.delete(id);
      }
    }
    this.sortDepth();
  }

  sortDepth(): void {
    this.container.children.sort((a, b) => a.y - b.y);
  }
}

function isHumanUnit(state: GameState, u: Unit): boolean {
  return state.factions[u.faction].controller === 'human';
}
