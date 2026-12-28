import { useState } from 'react';
import { GENERALS } from '../../core/rules';
import type { FactionId } from '../../core/types';
import { SCENARIOS, SCENARIO_ORDER } from '../../data/scenarios';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';
import { Portrait } from '../components/Portrait';

const NATION_NAME = { germany: 'Germany', ussr: 'Soviet Union', usa: 'United States', uk: 'United Kingdom', romania: 'Romania' } as const;

export function ScenarioSelect() {
  const set = useStore((s) => s.set);
  const [sel, setSel] = useState(SCENARIO_ORDER[0]);
  const scen = SCENARIOS[sel];
  const [side, setSide] = useState<FactionId>(scen.playerFaction);
  const fd = scen.factions[side];
  return (
    <div className="scenario-screen">
      <div className="menu-bg dim" />
      <div className="scenario-layout">
        <div className="panel scenario-list">
          <h2>Operations</h2>
          {SCENARIO_ORDER.map((id) => {
            const s = SCENARIOS[id];
            return (
              <button
                key={id}
                className={`scenario-item ${id === sel ? 'active' : ''}`}
                onClick={() => {
                  setSel(id);
                  setSide(s.playerFaction);
                }}
              >
                <div className="scenario-name">{s.name}</div>
                <div className="scenario-sub">{s.subtitle}</div>
                <div className="scenario-meta">
                  {s.map.width}×{s.map.height} • {s.turnLimit} turns
                </div>
              </button>
            );
          })}
        </div>
        <div className="panel scenario-detail">
          <div className="scenario-year">{scen.date}</div>
          <h1>{scen.name}</h1>
          <h3>{scen.subtitle}</h3>
          <p className="briefing">{scen.briefing}</p>
          {scen.history && <p className="history-note">{scen.history}</p>}
          <div className="side-pick">
            <span className="label">Command:</span>
            {(['axis', 'allies'] as FactionId[]).map((f) => (
              <button key={f} className={`side-btn ${f} ${side === f ? 'active' : ''}`} onClick={() => setSide(f)}>
                {NATION_NAME[scen.factions[f].nation]}
                {scen.factions[f].coNations?.map((n) => ` & ${NATION_NAME[n]}`).join('')}
                <small>{scen.victory.attacker === f ? 'Attacker' : 'Defender'}</small>
              </button>
            ))}
          </div>
          <div className="detail-grid">
            <div>
              <div className="label">Starting supply</div>
              <div className="big">{fd.supply}</div>
            </div>
            <div>
              <div className="label">Reserves</div>
              <div className="big">{fd.reserves.length}</div>
            </div>
            <div>
              <div className="label">Objective</div>
              <div className="small">
                {scen.victory.attacker === side
                  ? `Capture all ${scen.map.objectives.length} objectives within ${scen.turnLimit} turns.`
                  : `Hold at least one objective for ${scen.turnLimit} turns.`}
              </div>
            </div>
          </div>
          <div className="label">Generals at your disposal</div>
          <div className="general-row">
            {fd.generals.map((g) => (
              <div className="general-chip" key={g}>
                <Portrait generalId={g} size={48} />
                <div>
                  <div className="gname">{GENERALS[g]?.name}</div>
                  <div className="gtitle">{GENERALS[g]?.title}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="scenario-actions">
            <Button variant="ghost" onClick={() => set({ screen: 'menu' })}>
              Back
            </Button>
            <Button onClick={() => controller.newGame(sel, side)}>Begin Operation</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
