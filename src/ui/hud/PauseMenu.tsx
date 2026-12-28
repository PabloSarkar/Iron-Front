import { useState } from 'react';
import { persistSettings } from '../../platform/settings';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';
import { SaveList } from '../screens/LoadScreen';
import { SettingsPanel } from '../screens/SettingsScreen';

export function PauseMenu() {
  const set = useStore((s) => s.set);
  const [sub, setSub] = useState<'main' | 'save' | 'load' | 'settings'>('main');
  return (
    <div className="modal-backdrop">
      {sub === 'main' && (
        <div className="panel pause-panel">
          <h2>Command Tent</h2>
          <Button variant="menu" onClick={() => set({ panel: null })}>
            Resume
          </Button>
          <Button variant="menu" disabled={!controller.isHumanTurn()} onClick={() => setSub('save')}>
            Save Game
          </Button>
          <Button variant="menu" onClick={() => setSub('load')}>
            Load Game
          </Button>
          <Button variant="menu" onClick={() => setSub('settings')}>
            Settings
          </Button>
          <Button variant="menu" onClick={() => controller.quitToMenu()}>
            Quit to Main Menu
          </Button>
        </div>
      )}
      {sub === 'save' && <SaveList mode="save" onDone={() => setSub('main')} />}
      {sub === 'load' && <SaveList mode="load" onDone={() => setSub('main')} />}
      {sub === 'settings' && (
        <SettingsPanel
          onClose={() => {
            void persistSettings(useStore.getState().settings);
            setSub('main');
          }}
        />
      )}
    </div>
  );
}
