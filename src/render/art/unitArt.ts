/**
 * Multi-part procedural unit sprites. Each unit is a Container hierarchy:
 *   root -> body (flipped for facing) -> hull, gun (pivot for recoil/elevation)
 * `muzzle` is the local point (in `gun` space) where flashes/shells spawn.
 * Painted sprite sheets can later replace any recipe with the same part layout.
 */
import { Container, Graphics } from 'pixi.js';
import type { NationId, UnitTypeDef } from '../../core/types';

export interface NationPalette {
  hull: number;
  hullLight: number;
  hullDark: number;
  uniform: number;
  helmet: number;
  accent: number;
  plate: number;
}

export const NATION_PALETTE: Record<NationId, NationPalette> = {
  germany: { hull: 0x5f6560, hullLight: 0x7f8780, hullDark: 0x3d423e, uniform: 0x5c6257, helmet: 0x4b514a, accent: 0xd9d4c3, plate: 0x34404f },
  ussr: { hull: 0x55603a, hullLight: 0x748050, hullDark: 0x3a4227, uniform: 0x7c7348, helmet: 0x4f5a35, accent: 0xc8342b, plate: 0x6d2621 },
  usa: { hull: 0x5a5f3c, hullLight: 0x777d52, hullDark: 0x3b3f27, uniform: 0x6e6a48, helmet: 0x545a3a, accent: 0xf0f0f0, plate: 0x2d4a2a },
  uk: { hull: 0x77704f, hullLight: 0x958d68, hullDark: 0x514b33, uniform: 0x8a7d58, helmet: 0x5e5a40, accent: 0x2a4a8c, plate: 0x6b5a2f },
};

export interface UnitSprite {
  root: Container;
  body: Container;
  hull: Graphics;
  gun: Container;
  muzzle: { x: number; y: number };
  /** Gun elevation in radians (negative = up) for indirect weapons. */
  gunAngle: number;
  big: boolean;
}

const g = () => new Graphics();

function shadow(scale = 1): Graphics {
  return g().ellipse(0, 2, 22 * scale, 7 * scale).fill({ color: 0x000000, alpha: 0.32 });
}

function tracks(gr: Graphics, x: number, y: number, w: number, h: number, wheels: number, p: NationPalette): void {
  gr.roundRect(x, y, w, h, h / 2).fill(0x262522).stroke({ width: 1, color: 0x111110 });
  const step = (w - h) / Math.max(1, wheels - 1);
  for (let i = 0; i < wheels; i++) gr.circle(x + h / 2 + i * step, y + h / 2, h * 0.36).fill(p.hullDark).stroke({ width: 0.8, color: 0x1a1a18 });
}

function soldier(gr: Graphics, x: number, y: number, p: NationPalette, s = 1, kneel = false): void {
  const hgt = kneel ? 7 : 10;
  gr.ellipse(x, y + 0.5, 3.4 * s, 1.2 * s).fill({ color: 0, alpha: 0.3 });
  gr.rect(x - 1.6 * s, y - hgt * s, 3.2 * s, (hgt - 2) * s).fill(p.uniform); // torso
  gr.rect(x - 1.5 * s, y - 2.5 * s, 1.2 * s, 2.5 * s).fill(0x2b2a25); // legs
  gr.rect(x + 0.4 * s, y - 2.5 * s, 1.2 * s, 2.5 * s).fill(0x2b2a25);
  gr.circle(x, y - (hgt + 1.3) * s, 1.8 * s).fill(0xd2b090); // face
  gr.ellipse(x, y - (hgt + 2.2) * s, 2.6 * s, 1.5 * s).fill(p.helmet); // helmet
  gr.moveTo(x + 1 * s, y - (hgt - 2) * s).lineTo(x + 6.5 * s, y - (hgt + 0.5) * s).stroke({ width: 1 * s, color: 0x3b2c1c }); // rifle
}

export function buildUnitSprite(type: UnitTypeDef, nation: NationId, spriteOverride?: UnitTypeDef['sprite']): UnitSprite {
  const p = NATION_PALETTE[nation];
  const root = new Container();
  const body = new Container();
  const hull = g();
  const gun = new Container();
  const gunG = g();
  gun.addChild(gunG);
  let muzzle = { x: 20, y: 0 };
  let gunAngle = 0;
  let big = false;
  const recipe = spriteOverride ?? type.sprite;

  switch (recipe) {
    case 'infantry':
    case 'engineer': {
      root.addChild(shadow(0.8));
      const pos: [number, number, boolean][] = [
        [-9, -1, false],
        [3, 3, true],
        [10, -3, false],
        [-2, -5, false],
      ];
      for (const [x, y, kneel] of pos) soldier(hull, x, y, p, 1, kneel);
      if (recipe === 'engineer') {
        // flamethrower tank & sandbags
        hull.roundRect(-14, -9, 3, 6, 1.5).fill(0x4a4a40);
        hull.ellipse(-4, 4, 5, 2).fill(0xa99a6e);
        hull.ellipse(2, 5, 5, 2).fill(0xb7a87a);
      }
      muzzle = { x: 16, y: -10 };
      break;
    }
    case 'armoredCar': {
      root.addChild(shadow(0.85));
      for (const wx of [-11, -3, 7, 13]) hull.circle(wx, 2, 3.6).fill(0x1f1f1c).circle(wx, 2, 1.4).fill(0x5a5a55);
      hull.poly([-16, -1, -13, -9, 12, -9, 18, -3, 18, 1, -16, 1]).fill(p.hull).stroke({ width: 1, color: p.hullDark });
      hull.poly([-13, -9, 12, -9, 10, -11, -11, -11]).fill(p.hullLight);
      gunG.roundRect(-5, -6, 10, 5, 2).fill(p.hullLight).stroke({ width: 1, color: p.hullDark });
      gunG.rect(4, -4.5, 10, 1.6).fill(0x2a2a26);
      gun.position.set(0, -10);
      muzzle = { x: 14, y: -4 };
      break;
    }
    case 'lightTank':
    case 'mediumTank':
    case 'heavyTank': {
      const s = recipe === 'lightTank' ? 0.85 : recipe === 'mediumTank' ? 1 : 1.18;
      big = recipe === 'heavyTank';
      root.addChild(shadow(s));
      tracks(hull, -20 * s, -3 * s, 40 * s, 8 * s, recipe === 'heavyTank' ? 6 : 5, p);
      hull.poly([-20 * s, -3 * s, -17 * s, -11 * s, 15 * s, -11 * s, 22 * s, -4 * s, 20 * s, -3 * s]).fill(p.hull).stroke({ width: 1, color: p.hullDark });
      hull.rect(-17 * s, -12 * s, 32 * s, 1.6 * s).fill(p.hullLight);
      // Turret
      if (recipe === 'heavyTank') {
        gunG.roundRect(-11 * s, -9 * s, 21 * s, 9 * s, 2).fill(p.hull).stroke({ width: 1, color: p.hullDark });
        gunG.rect(-11 * s, -9 * s, 21 * s, 2 * s).fill(p.hullLight);
        gunG.rect(9 * s, -6 * s, 22 * s, 2.6 * s).fill(0x2f302c);
        gunG.rect(29 * s, -6.8 * s, 4 * s, 4.2 * s).fill(0x252622); // muzzle brake
      } else {
        gunG.ellipse(0, -4.5 * s, 10 * s, 5 * s).fill(p.hull).stroke({ width: 1, color: p.hullDark });
        gunG.ellipse(-1 * s, -6 * s, 8 * s, 2.5 * s).fill({ color: p.hullLight, alpha: 0.8 });
        const len = recipe === 'lightTank' ? 13 : 19;
        gunG.rect(8 * s, -5.6 * s, len * s, 2 * s).fill(0x2f302c);
      }
      gunG.circle(-4 * s, -10 * s, 2 * s).fill(p.hullDark); // cupola
      gun.position.set(-1 * s, -11 * s);
      muzzle = { x: (recipe === 'heavyTank' ? 33 : recipe === 'lightTank' ? 21 : 27) * s, y: -4.6 * s };
      break;
    }
    case 'tankDestroyer': {
      root.addChild(shadow(1));
      tracks(hull, -20, -3, 40, 8, 5, p);
      hull.poly([-20, -3, -18, -9, -6, -15, 12, -15, 22, -5, 20, -3]).fill(p.hull).stroke({ width: 1, color: p.hullDark });
      hull.poly([-6, -15, 12, -15, 10, -16.5, -5, -16.5]).fill(p.hullLight);
      gunG.rect(0, -1.2, 26, 2.4).fill(0x2f302c);
      gunG.rect(24, -1.8, 4, 3.6).fill(0x262622);
      gun.position.set(10, -10);
      muzzle = { x: 28, y: 0 };
      break;
    }
    case 'atGun': {
      root.addChild(shadow(0.8));
      hull.moveTo(-2, 0).lineTo(-18, 4).stroke({ width: 2, color: 0x3a3a34 });
      hull.moveTo(-2, 0).lineTo(-15, -1).stroke({ width: 2, color: 0x3a3a34 });
      hull.circle(0, 1, 4.5).fill(0x1e1e1b).circle(0, 1, 1.8).fill(0x55554d);
      gunG.poly([-3, -12, 4, -13, 5, -1, -3, 0]).fill(p.hull).stroke({ width: 1, color: p.hullDark }); // shield
      gunG.rect(2, -8, 22, 1.8).fill(0x2f302c);
      gun.position.set(0, -2);
      soldier(hull, -12, 3, p, 0.85, true);
      soldier(hull, -6, 6, p, 0.85, true);
      muzzle = { x: 24, y: -7.2 };
      break;
    }
    case 'howitzer': {
      root.addChild(shadow(0.95));
      hull.moveTo(0, 0).lineTo(-22, 5).stroke({ width: 2.6, color: 0x3a3a34 });
      hull.circle(-2, 0, 6.5).fill(0x1e1e1b).circle(-2, 0, 2.4).fill(0x5a5a52);
      hull.rect(-8, -7, 12, 6).fill(p.hull).stroke({ width: 1, color: p.hullDark });
      gunG.rect(-6, -2, 30, 3.4).fill(0x33342f);
      gunG.rect(-6, -3.5, 12, 6).fill(p.hullDark);
      gunAngle = -0.42;
      gun.rotation = gunAngle;
      gun.position.set(-1, -6);
      soldier(hull, -16, 4, p, 0.85, true);
      soldier(hull, 10, 4, p, 0.85);
      muzzle = { x: 24, y: 0 };
      break;
    }
    case 'rocketTruck': {
      root.addChild(shadow(0.95));
      for (const wx of [-12, -4, 12]) hull.circle(wx, 2, 3.8).fill(0x1f1f1c).circle(wx, 2, 1.4).fill(0x5a5a55);
      hull.rect(-18, -5, 26, 5).fill(p.hullDark);
      hull.poly([8, 0, 8, -12, 15, -12, 19, -6, 19, 0]).fill(p.hull).stroke({ width: 1, color: p.hullDark }); // cab
      hull.rect(10, -10.5, 4, 3).fill(0x9fb7c2);
      gunG.rect(-16, -4, 26, 6).fill(p.hullLight).stroke({ width: 1, color: p.hullDark });
      for (let i = 0; i < 4; i++) gunG.rect(-15, -3 + i * 1.4, 25, 0.7).fill(0x2a2a26);
      gunAngle = -0.38;
      gun.rotation = gunAngle;
      gun.position.set(-4, -7);
      muzzle = { x: 10, y: -1 };
      break;
    }
    case 'aaGun': {
      root.addChild(shadow(0.85));
      for (const wx of [-10, 10]) hull.circle(wx, 2, 3.5).fill(0x1f1f1c);
      hull.rect(-15, -3, 30, 4).fill(p.hullDark).stroke({ width: 1, color: 0x22221f });
      hull.rect(-5, -9, 10, 6).fill(p.hull);
      gunG.rect(0, -2.2, 20, 1.5).fill(0x2f302c);
      gunG.rect(0, 0.6, 20, 1.5).fill(0x2f302c);
      gunG.rect(-4, -3, 8, 6).fill(p.hullLight);
      gunAngle = -0.85;
      gun.rotation = gunAngle;
      gun.position.set(0, -9);
      soldier(hull, -12, 5, p, 0.8, true);
      muzzle = { x: 20, y: 0 };
      break;
    }
    case 'destroyer':
    case 'battleship': {
      const s = recipe === 'battleship' ? 1.35 : 1;
      big = recipe === 'battleship';
      root.addChild(g().ellipse(0, 3, 30 * s, 6 * s).fill({ color: 0xffffff, alpha: 0.18 })); // wake
      hull.poly([-28 * s, -4 * s, 30 * s, -4 * s, 24 * s, 3 * s, -24 * s, 3 * s]).fill(0x5d6770).stroke({ width: 1, color: 0x2e353b });
      hull.rect(-26 * s, -6 * s, 52 * s, 2.5 * s).fill(0x8a949c);
      hull.poly([-8 * s, -6 * s, 8 * s, -6 * s, 6 * s, -16 * s, -5 * s, -16 * s]).fill(0x707b84).stroke({ width: 1, color: 0x2e353b }); // bridge
      hull.rect(-2 * s, -24 * s, 1.5 * s, 9 * s).fill(0x3a3f44); // mast
      hull.rect(-14 * s, -13 * s, 5 * s, 8 * s).fill(0x4a5258); // funnel
      // aft turret on hull
      hull.roundRect(-22 * s, -10 * s, 8 * s, 4 * s, 1.5).fill(0x6a757e);
      hull.rect(-30 * s, -8.6 * s, 9 * s, 1.4 * s).fill(0x2f3236);
      gunG.roundRect(-4 * s, -3 * s, 9 * s, 5 * s, 1.5).fill(0x6a757e).stroke({ width: 1, color: 0x2e353b });
      gunG.rect(4 * s, -1.6 * s, 12 * s, 1.4 * s).fill(0x2f3236);
      if (big) gunG.rect(4 * s, 0.4 * s, 12 * s, 1.4 * s).fill(0x2f3236);
      gun.position.set(16 * s, -8 * s);
      gunAngle = big ? -0.15 : 0;
      gun.rotation = gunAngle;
      muzzle = { x: 16 * s, y: -1 * s };
      break;
    }
  }

  body.addChild(hull);
  body.addChild(gun);
  root.addChild(body);
  return { root, body, hull, gun, muzzle, gunAngle, big };
}
