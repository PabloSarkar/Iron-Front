import { canLearnSkill } from '../../core/generals/generals';
import { BALANCE, GENERALS, SKILLS, unitType } from '../../core/rules';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';
import { Portrait, Stars } from '../components/Portrait';

export function GeneralsPanel() {
  useStore((s) => s.rev);
  const focus = useStore((s) => s.generalFocus);
  const set = useStore((s) => s.set);
  const busy = useStore((s) => s.busy);
  const st = controller.state;
  if (!st) return null;
  const me = controller.humanFaction() ?? st.activeFaction;
  const nation = st.factions[me].nation;
  const roster = Object.values(st.generals).filter((g) => GENERALS[g.id]?.nation === nation);
  const cur = roster.find((g) => g.id === focus) ?? roster[0];
  const def = cur ? GENERALS[cur.id] : undefined;
  const myTurn = controller.isHumanTurn() && st.activeFaction === me;
  const tiers = [1, 2, 3];
  const branches = def ? [def.skillTree.slice(0, 3), def.skillTree.slice(3, 6)] : [];
  return (
    <div className="modal-backdrop" onClick={() => set({ panel: null })}>
      <div className="panel generals-panel" onClick={(e) => e.stopPropagation()}>
        <div className="gp-roster">
          <h3>Staff</h3>
          {roster.map((g) => {
            const d = GENERALS[g.id];
            const u = g.assignedUnit ? st.units[g.assignedUnit] : undefined;
            return (
              <button key={g.id} className={`gp-item ${cur?.id === g.id ? 'active' : ''}`} onClick={() => set({ generalFocus: g.id })}>
                <Portrait generalId={g.id} size={44} dim={g.retreated} />
                <div>
                  <div className="gname">{d.name}</div>
                  <div className="gtitle">
                    Lv {g.level} • {g.retreated ? 'Retreated' : u ? unitType(u.type).name : 'Unassigned'}
                  </div>
                </div>
                {g.skillPoints > 0 && !g.retreated && <span className="sp-badge">+{g.skillPoints}</span>}
              </button>
            );
          })}
        </div>
        {cur && def && (
          <div className="gp-detail">
            <div className="gp-head">
              <Portrait generalId={cur.id} size={110} dim={cur.retreated} />
              <div>
                <div className="gp-title">{def.title}</div>
                <h2>{def.name}</h2>
                <Stars n={def.rank} />
                <p className="bio">{def.bio}</p>
                <div className="xp-bar">
                  <div className="xp-fill" style={{ width: `${(cur.xp / (cur.level * BALANCE.generalXpPerLevel)) * 100}%` }} />
                  <span>
                    Level {cur.level} — {Math.floor(cur.xp)} / {cur.level * BALANCE.generalXpPerLevel} XP
                  </span>
                </div>
                <div className="gp-tags">
                  {def.specialties.map((s) => (
                    <span key={s} className="flag trait">
                      {s}
                    </span>
                  ))}
                  {Object.entries(def.terrainBonuses).map(([t, b]) => (
                    <span key={t} className="flag good">
                      {t} +{Math.round((b ?? 0) * 100)}%
                    </span>
                  ))}
                </div>
                {!cur.retreated && !cur.assignedUnit && myTurn && (
                  <Button onClick={() => controller.setMode({ kind: 'assignGeneral', generalId: cur.id })}>Assign to unit…</Button>
                )}
              </div>
            </div>
            <h3>
              Skill Tree <small>{cur.skillPoints} point(s) available</small>
            </h3>
            <div className="skill-tree">
              {branches.map((branch, bi) => (
                <div className="skill-branch" key={bi}>
                  {tiers.map((tier, ti) => {
                    const id = branch[ti];
                    const sk = id ? SKILLS[id] : undefined;
                    if (!sk) return <div key={tier} className="skill-node empty" />;
                    const lvl = cur.skills[id] ?? 0;
                    const chk = canLearnSkill(st, cur.id, id);
                    return (
                      <div key={id} className={`skill-node ${lvl > 0 ? 'learned' : ''} ${chk.ok ? 'available' : ''}`}>
                        <div className="sn-icon">{sk.icon}</div>
                        <div className="sn-name">{sk.name}</div>
                        <div className="sn-lvl">
                          {Array.from({ length: sk.maxLevel }, (_, i) => (
                            <span key={i} className={i < lvl ? 'on' : ''} />
                          ))}
                        </div>
                        <div className="sn-desc">{sk.description}</div>
                        <Button
                          variant="ghost"
                          disabled={!chk.ok || !myTurn || busy || cur.retreated}
                          title={chk.ok ? 'Learn' : chk.reason}
                          onClick={() => void controller.exec({ type: 'learnSkill', generalId: cur.id, skillId: id })}
                        >
                          {lvl >= sk.maxLevel ? 'Mastered' : chk.ok ? 'Learn' : chk.reason}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}
        <button className="close-x corner" onClick={() => set({ panel: null })}>
          ✕
        </button>
      </div>
    </div>
  );
}
