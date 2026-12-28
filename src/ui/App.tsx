import { useEffect } from 'react';
import { audio } from '../audio/AudioManager';
import { loadSettings } from '../platform/settings';
import { syncAchievements } from '../platform/steam';
import { useStore } from '../state/store';
import { MainMenu } from './screens/MainMenu';
import { ScenarioSelect } from './screens/ScenarioSelect';
import { SettingsScreen } from './screens/SettingsScreen';
import { LoadScreen } from './screens/LoadScreen';
import { GameScreen } from './screens/GameScreen';
import { Toasts } from './hud/Toasts';

export function App() {
  const screen = useStore((s) => s.screen);

  useEffect(() => {
    void loadSettings().then((settings) => {
      useStore.getState().set({ settings });
      audio.setVolumes(settings.volumes);
    });
    void syncAchievements();
    // Browsers require a gesture before audio can start.
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  return (
    <div className="app">
      {screen === 'menu' && <MainMenu />}
      {screen === 'scenarios' && <ScenarioSelect />}
      {screen === 'settings' && <SettingsScreen />}
      {screen === 'load' && <LoadScreen />}
      {screen === 'game' && <GameScreen />}
      <Toasts />
    </div>
  );
}
