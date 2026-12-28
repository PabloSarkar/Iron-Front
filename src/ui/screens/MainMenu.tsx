import { useEffect, useState } from 'react';
import { bridge } from '../../platform/bridge';
import { listSaves } from '../../platform/saves';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';

export function MainMenu() {
  const set = useStore((s) => s.set);
  const [hasSaves, setHasSaves] = useState(false);
  useEffect(() => {
    void listSaves().then((s) => setHasSaves(s.length > 0));
  }, []);
  return (
    <div className="menu-screen">
      <div className="menu-bg" />
      <div className="menu-content">
        <div className="title-block">
          <div className="title-kicker">1939 — 1945</div>
          <h1 className="game-title">IRON FRONT</h1>
          <div className="title-sub">Tactical Command on the Eastern Front</div>
        </div>
        <div className="menu-buttons">
          <Button variant="menu" onClick={() => set({ screen: 'scenarios' })}>
            New Campaign
          </Button>
          <Button variant="menu" disabled={!hasSaves} onClick={() => set({ screen: 'load' })}>
            Load Game
          </Button>
          <Button variant="menu" onClick={() => set({ screen: 'settings' })}>
            Settings
          </Button>
          {bridge() && (
            <Button variant="menu" onClick={() => bridge()?.quit()}>
              Quit to Desktop
            </Button>
          )}
        </div>
        <div className="menu-footer">v0.1.0 — early development build</div>
      </div>
    </div>
  );
}
