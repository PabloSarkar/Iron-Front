import { attackRange, maxHpOf } from '../../core/combat/combat';
import { applyStat, collectModifiers, unitTraits } from '../../core/modifiers/modifiers';
import { MORALE_LABEL, moraleState } from '../../core/morale/morale';
import { GENERALS, SKILLS, SPECIAL_FORCES, TERRAIN, unitType } from '../../core/rules';
import { reinforceCost } from '../../core/supply/supply';
import { effectiveMove } from '../../core/units/movement';
import { tileAt } from '../../core/map/map';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';
import { Portrait, Stars } from '../components/Portrait';

const NATION_ADJ = { germany: 'German', ussr: 'Soviet', usa: 'American', uk: 'British', romania: 'Romanian' } as const;

export function UnitPanel() {
  useStore((s) => s.rev);
  const selected = useStore((s) => s.selectedUnit);
  const hover = useStore((s) => s.hoverUnit);
  const busy = useStore((s) => s.busy);
  const set = useStore((s) => s.set);
  const st = controller.state;
  if (!st) return null;
  const id = selected ?? hover;
  const u = id ? st.units[id] : undefined;
  if (!u) return null;
  const t = unitType(u.type);
  const tile = tileAt(st.map, u.pos)!;
  const mods = collectModifiers(st, u);
  const ctx = { terrain: tile.terrain, weather: st.weather };
  const max = maxHpOf(st, u);
  const ms = moraleState(u.morale);
  const sf = u.specialForceId ? SPECIAL_FORCES[u.specialForceId] : undefined;
  const g = u.generalId ? GENERALS[u.generalId] : undefined;
  const gs = u.generalId ? st.generals[u.generalId] : undefined;
  const range = attackRange(st, u);
  const mine = u.faction === st.activeFaction && controller.isHumanTurn();
  const rCost = reinforceCost(st, u);
  const traits = [...unitTraits(st, u)];
  const stat = (label: string, base: number, s: Parameters<typeof applyStat>[1]) => {
    const v = Math.round(applyStat(base, s, mods, t, ctx));
    return (
      <div className="ustat">
        <span className="label">{label}</span>
        <span className={`value ${v > base ? 'buff' : v < base ? 'debuff' : ''}`}>{v}</span>
      </div>
    );
  };
  return (
    <div className={`panel unit-panel ${u.faction}`}>
      <div className="up-head">
        <div>
          <div className="up-name">{sf ? sf.name : t.name}</div>
          <div className="up-type">
            {sf ? `${t.name} • ` : ''}
            {NATION_ADJ[t.nation]} {t.role.toLowerCase()}
          </div>
        </div>
        {selected === u.id && (
          <button className="close-x" onClick={() => controller.selectUnit(null)}>
            ✕
          </button>
        )}
      </div>
      <div className="up-note">{t.note}</div>
      <div className="up-bars">
        <div className="hp-bar">
          <div className="hp-fill" style={{ width: `${(u.hp / max) * 100}%` }} />
          <span>
            {u.hp} / {max} HP
          </span>
        </div>
        <div className={`morale-tag ${ms}`}>Morale: {MORALE_LABEL[ms]} ({Math.round(u.morale)})</div>
      </div>
      <div className="up-stats">
        {stat('Soft Atk', t.softAttack, 'softAttack')}
        {stat('Hard Atk', t.hardAttack, 'hardAttack')}
        {stat('Defense', t.defense, 'defense')}
        <div className="ustat">
          <span className="label">Range</span>
          <span className="value">{range.min === range.max ? range.max : `${range.min}-${range.max}`}</span>
        </div>
        <div className="ustat">
          <span className="label">Move</span>
          <span className="value">{effectiveMove(st, u)}</span>
        </div>
        <div className="ustat">
          <span className="label">Terrain</span>
          <span className="value small">
            {TERRAIN[tile.terrain].name} {TERRAIN[tile.terrain].defenseBonus ? `(${TERRAIN[tile.terrain].defenseBonus > 0 ? '+' : ''}${Math.round(TERRAIN[tile.terrain].defenseBonus * 100)}%)` : ''}
          </span>
        </div>
      </div>
      <div className="up-flags">
        {u.entrenchment > 0 && <span className="flag good">Entrenched ×{u.entrenchment}</span>}
        {!u.inSupply && <span className="flag bad">Out of supply</span>}
        {u.encircled && <span className="flag bad">Encircled!</span>}
        {u.moved && <span className="flag">Moved</span>}
        {u.attacked && <span className="flag">Attacked</span>}
        {traits.map((tr) => (
          <span key={tr} className="flag trait">
            {tr}
          </span>
        ))}
      </div>
      {g && gs && (
        <div className="up-general">
          <Portrait generalId={g.id} size={52} />
          <div className="ug-info">
            <div className="ug-name">
              {g.title} {g.name}
            </div>
            <div className="ug-meta">
              <Stars n={g.rank} /> Lv {gs.level}
              {gs.skillPoints > 0 && <span className="sp-badge">+{gs.skillPoints} SP</span>}
            </div>
            <div className="ug-skills">
              {Object.entries(gs.skills).map(([sk, lvl]) => (
                <span key={sk} className="skill-pip" title={`${SKILLS[sk]?.name} ${lvl}: ${SKILLS[sk]?.description}`}>
                  {SKILLS[sk]?.icon} {lvl}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
      {mine && (
        <div className="up-actions">
          <Button
            variant="ghost"
            disabled={busy || rCost === 0 || u.moved || u.attacked || !u.inSupply || st.factions[u.faction].supply < rCost}
            onClick={() => void controller.exec({ type: 'reinforce', unitId: u.id })}
            title="Restore to full strength. Unit must not have acted this turn and must be in supply."
          >
            Reinforce {rCost > 0 ? `(${rCost})` : ''}
          </Button>
          <Button variant="ghost" disabled={busy || !!u.specialForceId || u.moved || u.attacked} onClick={() => set({ panel: 'specialForces' })}>
            Special Forces
          </Button>
          {g && gs && (
            <Button variant="ghost" onClick={() => set({ panel: 'generals', generalFocus: g.id })}>
              Skills
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
