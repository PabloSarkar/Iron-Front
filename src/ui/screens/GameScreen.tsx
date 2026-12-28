import { useEffect, useRef } from 'react';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { TopBar } from '../hud/TopBar';
import { UnitPanel } from '../hud/UnitPanel';
import { CommandBar } from '../hud/CommandBar';
import { CombatPreview } from '../hud/CombatPreview';
import { TurnBanner } from '../hud/TurnBanner';
import { GameOverModal } from '../hud/GameOverModal';
import { GeneralsPanel } from '../hud/GeneralsPanel';
import { ReservesPanel } from '../hud/ReservesPanel';
import { SpecialForcesPanel } from '../hud/SpecialForcesPanel';
import { EventLog } from '../hud/EventLog';
import { PauseMenu } from '../hud/PauseMenu';
import { TileTooltip } from '../hud/TileTooltip';

export function GameScreen() {
  const host = useRef<HTMLDivElement>(null);
  const panel = useStore((s) => s.panel);
  const set = useStore((s) => s.set);

  useEffect(() => {
    const el = host.current!;
    void controller.attachRenderer(el);
    return () => controller.detachRenderer();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const s = useStore.getState();
      if (e.key === 'Escape') {
        if (s.mode.kind !== 'normal' || s.selectedUnit) controller.cancel();
        else set({ panel: s.panel ? null : 'pause' });
      }
      if (e.key === 'Enter' && !s.panel) void controller.endTurn();
      if (e.key.toLowerCase() === 'g') set({ panel: s.panel === 'generals' ? null : 'generals' });
      if (e.key.toLowerCase() === 'r' && !e.ctrlKey) set({ panel: s.panel === 'reserves' ? null : 'reserves' });
      if (e.key.toLowerCase() === 'l') set({ panel: s.panel === 'log' ? null : 'log' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [set]);

  return (
    <div className="game-screen">
      <div className="viewport" ref={host} />
      <TopBar />
      <UnitPanel />
      <CombatPreview />
      <TileTooltip />
      <CommandBar />
      <TurnBanner />
      {panel === 'generals' && <GeneralsPanel />}
      {panel === 'reserves' && <ReservesPanel />}
      {panel === 'specialForces' && <SpecialForcesPanel />}
      {panel === 'log' && <EventLog />}
      {(panel === 'pause' || panel === 'saves') && <PauseMenu />}
      <GameOverModal />
    </div>
  );
}
