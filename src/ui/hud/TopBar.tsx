import { objectivesHeld } from '../../core/game/engine';
import { supplyIncome } from '../../core/supply/supply';
import { WEATHER } from '../../core/rules';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';

const WEATHER_ICON = { clear: '☀', overcast: '☁', rain: '🌧', snow: '❄', fog: '🌫' } as const;

export function TopBar() {
  useStore((s) => s.rev);
  const scenario = useStore((s) => s.scenario);
  const aiThinking = useStore((s) => s.aiThinking);
  const set = useStore((s) => s.set);
  const st = controller.state;
  if (!st || !scenario) return null;
  const me = controller.humanFaction() ?? st.activeFaction;
  const fac = st.factions[me];
  const obj = objectivesHeld(st, st.attacker);
  return (
    <div className="topbar">
      <div className="tb-left">
        <button className="tb-menu" onClick={() => set({ panel: 'pause' })} title="Menu (Esc)">
          ☰
        </button>
        <div className="tb-title">
          <div className="tb-name">{scenario.name}</div>
          <div className="tb-sub">{scenario.subtitle}</div>
        </div>
      </div>
      <div className="tb-center">
        <div className="tb-stat">
          <span className="label">Turn</span>
          <span className="value">
            {st.turn}
            <small>/{st.turnLimit}</small>
          </span>
        </div>
        <div className={`tb-stat faction-pill ${st.activeFaction}`}>
          <span className="label">Active</span>
          <span className="value">{st.activeFaction === 'axis' ? 'AXIS' : 'ALLIES'}</span>
        </div>
        <div className="tb-stat">
          <span className="label">Weather</span>
          <span className="value" title={WEATHER[st.weather].airStrikesAllowed ? '' : 'Aircraft grounded'}>
            {WEATHER_ICON[st.weather]} {WEATHER[st.weather].name}
          </span>
        </div>
        <div className="tb-stat">
          <span className="label">Objectives ({st.attacker === me ? 'taken' : 'lost'})</span>
          <span className="value">
            {obj.held}/{obj.total}
          </span>
        </div>
      </div>
      <div className="tb-right">
        {aiThinking && <div className="ai-thinking">Enemy is moving…</div>}
        <div className="supply-box" title="Supply pool: reinforce units, deploy reserves, call air strikes and recon.">
          <span className="label">Supply</span>
          <span className="value">{Math.floor(fac.supply)}</span>
          <span className="income">+{supplyIncome(st, me)}/turn</span>
        </div>
      </div>
    </div>
  );
}
