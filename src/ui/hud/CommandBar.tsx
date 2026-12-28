import { BALANCE, WEATHER } from '../../core/rules';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';

export function CommandBar() {
  useStore((s) => s.rev);
  const busy = useStore((s) => s.busy);
  const mode = useStore((s) => s.mode);
  const set = useStore((s) => s.set);
  const st = controller.state;
  if (!st) return null;
  const human = controller.isHumanTurn();
  const fac = st.factions[st.activeFaction];
  const airOk = WEATHER[st.weather].airStrikesAllowed;
  const sorties = BALANCE.airStrikesPerTurn - fac.airStrikesThisTurn;
  const recons = BALANCE.reconPerTurn - fac.reconThisTurn;
  const disabled = !human || busy;
  const idle = human ? Object.values(st.units).filter((u) => u.faction === st.activeFaction && !u.moved && !u.attacked).length : 0;
  return (
    <div className="command-bar">
      {mode.kind !== 'normal' && (
        <div className="mode-hint">
          {mode.kind === 'airStrike' && 'Select an air strike target (3-hex blast). Right-click to cancel.'}
          {mode.kind === 'recon' && 'Select a hex to reconnoiter. Right-click to cancel.'}
          {mode.kind === 'deploy' && 'Select a highlighted city or factory to deploy. Right-click to cancel.'}
          {mode.kind === 'assignGeneral' && 'Select a fresh unit to receive the general. Right-click to cancel.'}
        </div>
      )}
      <div className="cb-group">
        <Button
          variant={mode.kind === 'airStrike' ? 'primary' : 'ghost'}
          disabled={disabled || !airOk || sorties <= 0 || fac.supply < BALANCE.airStrikeCost}
          onClick={() => controller.setMode(mode.kind === 'airStrike' ? { kind: 'normal' } : { kind: 'airStrike' })}
          title={airOk ? `Air strike: ${BALANCE.airStrikeCost} supply` : 'Aircraft grounded by weather'}
        >
          ✈ Air Strike <small>{BALANCE.airStrikeCost} • {sorties} left</small>
        </Button>
        <Button
          variant={mode.kind === 'recon' ? 'primary' : 'ghost'}
          disabled={disabled || recons <= 0 || fac.supply < BALANCE.reconCost}
          onClick={() => controller.setMode(mode.kind === 'recon' ? { kind: 'normal' } : { kind: 'recon' })}
          title={`Reveal a ${BALANCE.reconRadius}-hex radius until your next turn`}
        >
          👁 Recon <small>{BALANCE.reconCost} • {recons} left</small>
        </Button>
        <Button variant="ghost" disabled={!human} onClick={() => set({ panel: 'reserves' })} title="Deploy reserve battalions (R)">
          ⚑ Reserves <small>{fac.reserves.length}</small>
        </Button>
        <Button variant="ghost" onClick={() => set({ panel: 'generals' })} title="Generals & skill trees (G)">
          ★ Generals
        </Button>
        <Button variant="ghost" onClick={() => set({ panel: 'log' })} title="Battle log (L)">
          ☷ Log
        </Button>
      </div>
      <Button
        className="end-turn"
        disabled={disabled}
        onClick={() => {
          if (useStore.getState().settings.gameplay.confirmEndTurn && idle > 0 && !confirm(`${idle} unit(s) have not acted. End turn?`)) return;
          void controller.endTurn();
        }}
      >
        End Turn <small>{idle > 0 ? `${idle} idle` : '⏎'}</small>
      </Button>
    </div>
  );
}
