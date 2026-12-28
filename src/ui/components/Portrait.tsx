import { useMemo } from 'react';
import { GENERALS } from '../../core/rules';
import { portraitDataUrl } from '../../render/art/portrait';

export function Portrait({ generalId, size = 64, dim = false }: { generalId: string; size?: number; dim?: boolean }) {
  const g = GENERALS[generalId];
  const src = useMemo(() => (g ? (g.portrait.key ? `./portraits/${g.portrait.key}` : portraitDataUrl(g, 128)) : ''), [g]);
  if (!g) return null;
  return <img className={`portrait ${dim ? 'dim' : ''}`} src={src} width={size} height={size} alt={g.name} draggable={false} />;
}

export function Stars({ n, max = 5 }: { n: number; max?: number }) {
  return (
    <span className="stars">
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={i < n ? 'on' : 'off'}>
          ★
        </span>
      ))}
    </span>
  );
}
