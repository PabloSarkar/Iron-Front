import { audio } from '../../audio/AudioManager';
import { isDesktop } from '../../platform/bridge';
import { persistSettings, type Settings } from '../../platform/settings';
import { controller } from '../../state/GameController';
import { useStore } from '../../state/store';
import { Button } from '../components/Button';

const RESOLUTIONS = [
  [1280, 720],
  [1600, 900],
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
];

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const settings = useStore((s) => s.settings);
  const set = useStore((s) => s.set);
  const update = (patch: (s: Settings) => Settings) => {
    const next = patch(settings);
    set({ settings: next });
    audio.setVolumes(next.volumes);
    controller.applySettings();
  };
  const vol = (key: keyof Settings['volumes'], label: string) => (
    <label className="setting-row">
      <span>{label}</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={settings.volumes[key]}
        onChange={(e) => update((s) => ({ ...s, volumes: { ...s.volumes, [key]: Number(e.target.value) } }))}
      />
      <span className="val">{Math.round(settings.volumes[key] * 100)}</span>
    </label>
  );
  const toggle = (key: keyof Settings['gameplay'], label: string) => (
    <label className="setting-row">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={!!settings.gameplay[key]}
        onChange={(e) => update((s) => ({ ...s, gameplay: { ...s.gameplay, [key]: e.target.checked } }))}
      />
    </label>
  );
  return (
    <div className="panel settings-panel">
      <h2>Settings</h2>
      <div className="settings-cols">
        <section>
          <h4>Audio</h4>
          {vol('master', 'Master')}
          {vol('sfx', 'Effects')}
          {vol('ambient', 'Ambience')}
          {vol('music', 'Music')}
          {vol('ui', 'Interface')}
        </section>
        <section>
          <h4>Display</h4>
          <label className="setting-row">
            <span>Fullscreen</span>
            <input type="checkbox" checked={settings.display.fullscreen} onChange={(e) => update((s) => ({ ...s, display: { ...s.display, fullscreen: e.target.checked } }))} />
          </label>
          <label className="setting-row">
            <span>Resolution</span>
            <select
              disabled={!isDesktop()}
              value={`${settings.display.width}x${settings.display.height}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number);
                update((s) => ({ ...s, display: { ...s.display, width: w, height: h } }));
              }}
            >
              {RESOLUTIONS.map(([w, h]) => (
                <option key={w} value={`${w}x${h}`}>
                  {w} × {h}
                </option>
              ))}
            </select>
          </label>
          <label className="setting-row">
            <span>Effects density</span>
            <input type="range" min={0.25} max={1.5} step={0.25} value={settings.gameplay.particleDensity} onChange={(e) => update((s) => ({ ...s, gameplay: { ...s.gameplay, particleDensity: Number(e.target.value) } }))} />
            <span className="val">{Math.round(settings.gameplay.particleDensity * 100)}%</span>
          </label>
          {toggle('showGrid', 'Show hex grid')}
        </section>
        <section>
          <h4>Gameplay</h4>
          <label className="setting-row">
            <span>Animation speed</span>
            <input type="range" min={0.5} max={3} step={0.25} value={settings.gameplay.animationSpeed} onChange={(e) => update((s) => ({ ...s, gameplay: { ...s.gameplay, animationSpeed: Number(e.target.value) } }))} />
            <span className="val">{settings.gameplay.animationSpeed}×</span>
          </label>
          {toggle('edgeScroll', 'Edge scrolling (fullscreen)')}
          {toggle('fogOfWar', 'Fog of war')}
          {toggle('confirmEndTurn', 'Confirm end turn with idle units')}
        </section>
      </div>
      <div className="scenario-actions">
        <Button
          onClick={() => {
            void persistSettings(useStore.getState().settings);
            onClose();
          }}
        >
          Apply & Close
        </Button>
      </div>
    </div>
  );
}

export function SettingsScreen() {
  const set = useStore((s) => s.set);
  return (
    <div className="scenario-screen">
      <div className="menu-bg dim" />
      <div className="centered">
        <SettingsPanel onClose={() => set({ screen: 'menu' })} />
      </div>
    </div>
  );
}
