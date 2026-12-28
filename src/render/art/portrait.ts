/**
 * Procedural officer portraits (Canvas 2D, no Pixi) used by the React HUD.
 * Deterministic per general seed; replace with painted portraits by setting
 * `portrait.key` in generals.json to an image under /public/portraits.
 */
import { mulberry } from '../../core/rng';
import type { GeneralDef, NationId } from '../../core/types';

const UNIFORM: Record<NationId, { coat: string; cap: string; band: string; badge: string; bg: [string, string] }> = {
  // General officers: field-grey with red/gold collar patches, dark-green cap band.
  germany: { coat: '#5d6358', cap: '#5a6055', band: '#2f3a2e', badge: '#d6b354', bg: ['#3b4450', '#1b2027'] },
  // Red Army generals (1940–43 pattern): khaki tunic, red cap band and collar tabs.
  ussr: { coat: '#7a7146', cap: '#6d6a40', band: '#a3271f', badge: '#d8b24a', bg: ['#5a2420', '#211110'] },
  romania: { coat: '#6f6446', cap: '#665c40', band: '#7b2a22', badge: '#d4b25a', bg: ['#2a3550', '#131826'] },
  usa: { coat: '#6a5e45', cap: '#5c5a3f', band: '#3a3628', badge: '#d9d4c3', bg: ['#2f4a35', '#141f16'] },
  uk: { coat: '#8a7a55', cap: '#77693f', band: '#7a2020', badge: '#cfc09a', bg: ['#5a4a2a', '#211b10'] },
};

const cache = new Map<string, string>();

export function portraitDataUrl(gen: GeneralDef, size = 128): string {
  const key = `${gen.id}:${size}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const rnd = mulberry(gen.portrait.seed * 9973);
  const u = UNIFORM[gen.nation];
  const s = size / 128;

  const bg = g.createRadialGradient(64 * s, 50 * s, 10 * s, 64 * s, 64 * s, 90 * s);
  bg.addColorStop(0, u.bg[0]);
  bg.addColorStop(1, u.bg[1]);
  g.fillStyle = bg;
  g.fillRect(0, 0, size, size);

  const skinTones = ['#d8b393', '#c99f7f', '#e2c0a2', '#b98e6c'];
  const skin = skinTones[Math.floor(rnd() * skinTones.length)];
  const jaw = 0.85 + rnd() * 0.25;
  const faceW = 17 + rnd() * 6;
  const age = rnd();
  const glasses = rnd() > 0.7;
  const scar = rnd() > 0.75;
  const hairCol = ['#2a2420', '#5a4030', '#8a7a6a', '#c8c0b0', '#6a4a2a'][Math.floor(rnd() * 5)];
  const capTilt = (rnd() - 0.5) * 0.08;
  const female = gen.portrait.palette.endsWith(':f');

  // Shoulders / coat
  g.fillStyle = u.coat;
  g.beginPath();
  g.moveTo(10 * s, 128 * s);
  g.quadraticCurveTo(14 * s, 92 * s, 44 * s, 86 * s);
  g.lineTo(84 * s, 86 * s);
  g.quadraticCurveTo(114 * s, 92 * s, 118 * s, 128 * s);
  g.fill();
  // collar tabs
  g.fillStyle = u.band;
  g.beginPath();
  g.moveTo(48 * s, 88 * s);
  g.lineTo(64 * s, 108 * s);
  g.lineTo(80 * s, 88 * s);
  g.lineTo(72 * s, 86 * s);
  g.lineTo(64 * s, 96 * s);
  g.lineTo(56 * s, 86 * s);
  g.fill();
  // rank pips
  g.fillStyle = u.badge;
  for (let i = 0; i < Math.min(5, gen.rank); i++) {
    g.beginPath();
    g.arc((24 + i * 6) * s, 104 * s, 2 * s, 0, Math.PI * 2);
    g.arc((104 - i * 6) * s, 104 * s, 2 * s, 0, Math.PI * 2);
    g.fill();
  }
  // medals
  for (let i = 0; i < 1 + Math.floor(rnd() * 3); i++) {
    g.fillStyle = ['#b9902f', '#a8a8a8', '#8c2a22'][i % 3];
    g.fillRect((36 + i * 7) * s, 112 * s, 5 * s, 3 * s);
  }
  // neck
  g.fillStyle = skin;
  g.fillRect(54 * s, 74 * s, 20 * s, 16 * s);
  // face
  const fg = g.createLinearGradient(40 * s, 40 * s, 90 * s, 90 * s);
  fg.addColorStop(0, skin);
  fg.addColorStop(1, '#8a6a52');
  g.fillStyle = fg;
  g.beginPath();
  g.ellipse(64 * s, 58 * s, faceW * s, 24 * s * jaw, 0, 0, Math.PI * 2);
  g.fill();
  // ears
  g.fillStyle = skin;
  g.beginPath();
  g.ellipse((64 - faceW) * s, 58 * s, 3 * s, 5 * s, 0, 0, Math.PI * 2);
  g.ellipse((64 + faceW) * s, 58 * s, 3 * s, 5 * s, 0, 0, Math.PI * 2);
  g.fill();
  // hair at the temples below the cap
  g.fillStyle = hairCol;
  g.fillRect((64 - faceW) * s, 44 * s, 5 * s, 9 * s);
  g.fillRect((64 + faceW - 5) * s, 44 * s, 5 * s, 9 * s);
  // hair
  if (female) {
    g.fillStyle = hairCol;
    g.beginPath();
    g.ellipse((64 - faceW - 1) * s, 64 * s, 6 * s, 16 * s, 0.15, 0, Math.PI * 2);
    g.ellipse((64 + faceW + 1) * s, 64 * s, 6 * s, 16 * s, -0.15, 0, Math.PI * 2);
    g.fill();
  }
  // eyes & brows
  g.fillStyle = '#1e1a16';
  g.fillRect(53 * s, 55 * s, 6 * s, 2.4 * s);
  g.fillRect(69 * s, 55 * s, 6 * s, 2.4 * s);
  g.fillStyle = '#3a2c20';
  g.fillRect(51 * s, 50.5 * s - rnd() * 1.5 * s, 9 * s, 2 * s);
  g.fillRect(68 * s, 50.5 * s - rnd() * 1.5 * s, 9 * s, 2 * s);
  // nose & mouth
  g.strokeStyle = 'rgba(70,45,30,0.7)';
  g.lineWidth = 1.5 * s;
  g.beginPath();
  g.moveTo(64 * s, 58 * s);
  g.lineTo(62 * s, 67 * s);
  g.lineTo(65 * s, 68 * s);
  g.stroke();
  g.beginPath();
  g.moveTo(57 * s, 75 * s);
  g.quadraticCurveTo(64 * s, 76 * s + (rnd() - 0.6) * 3 * s, 71 * s, 75 * s);
  g.stroke();
  if (age > 0.5) {
    g.strokeStyle = 'rgba(90,60,40,0.45)';
    g.lineWidth = 1 * s;
    g.beginPath();
    g.moveTo(52 * s, 64 * s);
    g.quadraticCurveTo(55 * s, 70 * s, 56 * s, 74 * s);
    g.moveTo(76 * s, 64 * s);
    g.quadraticCurveTo(73 * s, 70 * s, 72 * s, 74 * s);
    g.stroke();
  }
  if (glasses) {
    g.strokeStyle = '#1a1814';
    g.lineWidth = 1.4 * s;
    g.beginPath();
    g.arc(56 * s, 56 * s, 5 * s, 0, Math.PI * 2);
    g.moveTo(77 * s, 56 * s);
    g.arc(72 * s, 56 * s, 5 * s, 0, Math.PI * 2);
    g.moveTo(61 * s, 56 * s);
    g.lineTo(67 * s, 56 * s);
    g.stroke();
  }
  if (scar) {
    g.strokeStyle = 'rgba(150,80,70,0.7)';
    g.lineWidth = 1.2 * s;
    g.beginPath();
    g.moveTo(72 * s, 60 * s);
    g.lineTo(78 * s, 70 * s);
    g.stroke();
  }
  if (!female && rnd() > 0.55) {
    g.fillStyle = '#4a3a2a';
    g.fillRect(57 * s, 70 * s, 14 * s, 3 * s); // moustache
  }
  // peaked cap
  g.save();
  g.translate(64 * s, 40 * s);
  g.rotate(capTilt);
  g.translate(-64 * s, -40 * s);
  g.fillStyle = u.cap;
  g.beginPath();
  g.moveTo(38 * s, 44 * s);
  g.quadraticCurveTo(64 * s, 10 * s, 92 * s, 40 * s);
  g.lineTo(90 * s, 46 * s);
  g.lineTo(38 * s, 46 * s);
  g.fill();
  g.fillStyle = u.band;
  g.fillRect(40 * s, 40 * s, 50 * s, 6 * s);
  g.fillStyle = '#1a1a18';
  g.beginPath();
  g.ellipse(64 * s, 47 * s, 25 * s, 4 * s, 0, 0, Math.PI);
  g.fill();
  g.fillStyle = u.badge;
  g.beginPath();
  g.arc(64 * s, 34 * s, 3.5 * s, 0, Math.PI * 2);
  g.fill();
  g.restore();
  // vignette / painterly grain
  const vg = g.createRadialGradient(64 * s, 64 * s, 40 * s, 64 * s, 64 * s, 92 * s);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.55)');
  g.fillStyle = vg;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 400; i++) {
    g.fillStyle = `rgba(255,240,210,${rnd() * 0.05})`;
    g.fillRect(rnd() * size, rnd() * size, 1, 1);
  }
  const url = c.toDataURL();
  cache.set(key, url);
  return url;
}
