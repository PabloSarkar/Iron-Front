import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { unitType } from '../../core/rules';

export function CombatPreview() {
  const preview = useStore((s) => s.preview);
  const selected = useStore((s) => s.selectedUnit);
  const st = controller.state;
  if (!preview || !st || !selected) return null;
  const a = st.units[selected];
  const d = st.units[preview.targetId];
  if (!a || !d) return null;
  return (
    <div className="panel combat-preview">
      <div className="cp-title">Combat Forecast</div>
      <div className="cp-row">
        <div className="cp-side">
          <div className="cp-name">{unitType(a.type).name}</div>
          <div className="cp-dmg out">−{Math.round(preview.damage)}</div>
          <div className="cp-note">damage dealt</div>
        </div>
        <div className="cp-vs">⚔</div>
        <div className="cp-side">
          <div className="cp-name">{unitType(d.type).name}</div>
          <div className="cp-dmg in">{preview.canCounter ? `−${Math.round(preview.counterDamage)}` : '—'}</div>
          <div className="cp-note">{preview.canCounter ? 'counterattack' : 'no counter'}</div>
        </div>
      </div>
      <div className="cp-tags">
        {preview.willKill && <span className="flag good">Destroys target</span>}
        {preview.willBeKilled && <span className="flag bad">Attacker lost!</span>}
        {preview.flankers > 0 && <span className="flag good">Flanking ×{preview.flankers}</span>}
        {d.encircled && <span className="flag good">Target encircled</span>}
      </div>
    </div>
  );
}
