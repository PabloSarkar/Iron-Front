import { deployHexes } from '../../core/game/engine';
import { SPECIAL_FORCES, unitType } from '../../core/rules';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';

export function ReservesPanel() {
  useStore((s) => s.rev);
  const set = useStore((s) => s.set);
  const st = controller.state;
  if (!st) return null;
  const fac = st.factions[st.activeFaction];
  return (
    <div className="modal-backdrop" onClick={() => set({ panel: null })}>
      <div className="panel list-panel" onClick={(e) => e.stopPropagation()}>
        <h2>Reserve Battalions</h2>
        <p className="hint">Deploy at any owned city or factory that is unoccupied. Deployed units act next turn.</p>
        {fac.reserves.length === 0 && <div className="empty">All reserves committed.</div>}
        {fac.reserves.map((r) => {
          const t = unitType(r.unitType);
          const sf = r.specialForce ? SPECIAL_FORCES[r.specialForce] : undefined;
          const spots = deployHexes(st, st.activeFaction, r.unitType).length;
          return (
            <div className="list-item" key={r.id}>
              <div>
                <div className="li-name">{sf ? sf.name : t.name}</div>
                <div className="li-meta">
                  {t.category} • HP {t.maxHp} • Atk {t.softAttack}/{t.hardAttack} • Def {t.defense} • Move {t.move}
                </div>
              </div>
              <Button disabled={fac.supply < r.cost || spots === 0 || !controller.isHumanTurn()} onClick={() => controller.setMode({ kind: 'deploy', reserveId: r.id })}>
                Deploy ({r.cost})
              </Button>
            </div>
          );
        })}
        <div className="scenario-actions">
          <Button variant="ghost" onClick={() => set({ panel: null })}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
