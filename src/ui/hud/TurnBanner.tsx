import { useStore } from '../../state/store';

export function TurnBanner() {
  const b = useStore((s) => s.banner);
  if (!b) return null;
  return (
    <div className={`turn-banner ${b.faction}`}>
      <div className="tb-line" />
      <div className="tb-text">{b.title}</div>
      <div className="tb-subtext">{b.sub}</div>
      <div className="tb-line" />
    </div>
  );
}
