import { tileAt } from '../../core/map/map';
import { TERRAIN } from '../../core/rules';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';

export function TileTooltip() {
  const h = useStore((s) => s.hoverHex);
  const preview = useStore((s) => s.preview);
  const st = controller.state;
  if (!h || !st || preview) return null;
  const t = tileAt(st.map, h);
  if (!t) return null;
  const def = TERRAIN[t.terrain];
  return (
    <div className="tile-tooltip">
      <div className="tt-name">
        {t.name ? `${t.name} — ` : ''}
        {def.name}
        {t.objective && <span className="obj"> ★ Objective</span>}
      </div>
      <div className="tt-meta">
        Defense {def.defenseBonus >= 0 ? '+' : ''}
        {Math.round(def.defenseBonus * 100)}% • Elevation {t.elevation}
        {def.supplyIncome ? ` • +${def.supplyIncome} supply` : ''}
        {t.owner ? ` • ${t.owner === 'axis' ? 'Axis' : 'Allied'}` : ''}
      </div>
    </div>
  );
}
