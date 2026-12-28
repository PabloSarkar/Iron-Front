import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';
import { Stars } from '../components/Portrait';

export function GameOverModal() {
  const over = useStore((s) => s.gameOver);
  const scenario = useStore((s) => s.scenario);
  const st = controller.state;
  if (!over || !st || !scenario) return null;
  const won = st.phase === 'victory';
  const me = controller.humanFaction() ?? over.winner;
  const foe = me === 'axis' ? 'allies' : 'axis';
  return (
    <div className="modal-backdrop">
      <div className={`panel gameover-panel ${won ? 'won' : 'lost'}`}>
        <div className="go-kicker">{scenario.name}</div>
        <h1>{won ? 'VICTORY' : 'DEFEAT'}</h1>
        {won && <Stars n={over.stars} max={3} />}
        <div className="go-stats">
          <div>
            <span className="label">Turns</span>
            <span className="value">{st.turn}</span>
          </div>
          <div>
            <span className="label">Enemy units destroyed</span>
            <span className="value">{st.stats.unitsKilled[me]}</span>
          </div>
          <div>
            <span className="label">Units lost</span>
            <span className="value">{st.stats.unitsLost[me]}</span>
          </div>
          <div>
            <span className="label">Damage dealt / taken</span>
            <span className="value">
              {st.stats.damageDealt[me]} / {st.stats.damageDealt[foe]}
            </span>
          </div>
          <div>
            <span className="label">Air strikes</span>
            <span className="value">{st.stats.airStrikes[me]}</span>
          </div>
        </div>
        <div className="scenario-actions">
          <Button variant="ghost" onClick={() => controller.quitToMenu()}>
            Main Menu
          </Button>
          <Button
            onClick={() => {
              controller.detachRenderer();
              controller.newGame(scenario.id, me);
              useStore.getState().set({ screen: 'menu' });
              setTimeout(() => useStore.getState().set({ screen: 'game' }), 0);
            }}
          >
            Replay
          </Button>
        </div>
      </div>
    </div>
  );
}
