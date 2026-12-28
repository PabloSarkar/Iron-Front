import { useEffect, useState } from 'react';
import { SCENARIOS } from '../../data/scenarios';
import type { SaveMeta } from '../../platform/bridge';
import { deleteSave, listSaves } from '../../platform/saves';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';

export function SaveList({ mode, onDone }: { mode: 'load' | 'save'; onDone: () => void }) {
  const [saves, setSaves] = useState<SaveMeta[]>([]);
  const [name, setName] = useState('');
  const refresh = () => void listSaves().then(setSaves);
  useEffect(refresh, []);
  return (
    <div className="panel save-panel">
      <h2>{mode === 'load' ? 'Load Game' : 'Save Game'}</h2>
      {mode === 'save' && (
        <div className="save-new">
          <input placeholder="Save name…" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
          <Button
            onClick={async () => {
              await controller.save(`slot_${Date.now()}`, name || `Turn ${controller.state?.turn}`);
              refresh();
              onDone();
            }}
          >
            Save
          </Button>
        </div>
      )}
      <div className="save-list">
        {saves.length === 0 && <div className="empty">No saved games.</div>}
        {saves.map((s) => (
          <div key={s.slot} className="save-item">
            <div>
              <div className="save-name">{s.name}</div>
              <div className="save-meta">
                {SCENARIOS[s.scenarioId]?.name ?? s.scenarioId} • Turn {s.turn} • {new Date(s.savedAt).toLocaleString()}
              </div>
            </div>
            <div className="save-actions">
              {mode === 'load' ? (
                <Button onClick={() => void controller.loadSlot(s.slot)}>Load</Button>
              ) : (
                <Button
                  variant="ghost"
                  onClick={async () => {
                    await controller.save(s.slot, s.name);
                    onDone();
                  }}
                >
                  Overwrite
                </Button>
              )}
              <Button variant="danger" onClick={async () => (await deleteSave(s.slot), refresh())}>
                ✕
              </Button>
            </div>
          </div>
        ))}
      </div>
      <div className="scenario-actions">
        <Button variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}

export function LoadScreen() {
  const set = useStore((s) => s.set);
  return (
    <div className="scenario-screen">
      <div className="menu-bg dim" />
      <div className="centered">
        <SaveList mode="load" onDone={() => set({ screen: 'menu' })} />
      </div>
    </div>
  );
}
