import { SPECIAL_FORCES, unitType } from '../../core/rules';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';

export function SpecialForcesPanel() {
  useStore((s) => s.rev);
  const set = useStore((s) => s.set);
  const selected = useStore((s) => s.selectedUnit);
  const st = controller.state;
  if (!st || !selected || !st.units[selected]) return null;
  const u = st.units[selected];
  const fac = st.factions[u.faction];
  const cat = unitType(u.type).category;
  const options = Object.values(SPECIAL_FORCES).filter((s) => (s.nation === 'any' || s.nation === fac.nation) && s.attachTo.includes(cat));
  return (
    <div className="modal-backdrop" onClick={() => set({ panel: null })}>
      <div className="panel list-panel" onClick={(e) => e.stopPropagation()}>
        <h2>Attach Special Forces</h2>
        <p className="hint">Elite battalions permanently upgrade a unit. The unit must be fresh this turn and in supply.</p>
        {options.length === 0 && <div className="empty">No special forces available for this unit type.</div>}
        {options.map((sf) => (
          <div className="list-item" key={sf.id}>
            <div>
              <div className="li-name">
                <span className="sf-badge">{sf.badge}</span> {sf.name}
              </div>
              <div className="li-meta">{sf.description}</div>
            </div>
            <Button
              disabled={fac.supply < sf.cost || !controller.isHumanTurn()}
              onClick={() => {
                set({ panel: null });
                void controller.exec({ type: 'attachSpecialForce', unitId: u.id, specialForceId: sf.id });
              }}
            >
              Attach ({sf.cost})
            </Button>
          </div>
        ))}
        <div className="scenario-actions">
          <Button variant="ghost" onClick={() => set({ panel: null })}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
