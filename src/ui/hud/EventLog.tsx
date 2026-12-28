import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';

export function EventLog() {
  useStore((s) => s.rev);
  const set = useStore((s) => s.set);
  const st = controller.state;
  if (!st) return null;
  return (
    <div className="modal-backdrop" onClick={() => set({ panel: null })}>
      <div className="panel log-panel" onClick={(e) => e.stopPropagation()}>
        <h2>Battle Log</h2>
        <div className="log-list">
          {[...st.log].reverse().map((l, i) => (
            <div key={i} className={`log-entry ${l.kind} ${l.faction}`}>
              <span className="log-turn">T{l.turn}</span> {l.text}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
