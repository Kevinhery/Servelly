/**
 * F16.6 — petits graphiques en SVG embarqué (aucune bibliothèque, aucun
 * réseau). Les couleurs suivent les jetons du thème clair / sombre.
 */
import { useId } from 'react';

/** Courbe en aire : une valeur par point (ex. ventes de chaque heure). */
export function AreaChart({
  values,
  labels,
  height = 160,
  ariaLabel,
  compare,
}: {
  values: number[];
  labels: string[];
  height?: number;
  ariaLabel: string;
  /** Série de comparaison (ex. même jour la semaine dernière), en pointillés */
  compare?: number[];
}) {
  const gid = useId();
  const w = 600;
  const pad = 8;
  const max = Math.max(1, ...values, ...(compare ?? []));
  const step = values.length > 1 ? (w - pad * 2) / (values.length - 1) : 0;
  const pts = values.map((v, i) => ({
    x: pad + i * step,
    y: height - pad - (v / max) * (height - pad * 2),
  }));
  const line = pts
    .map(({ x, y }, i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const area = `${line} L${pad + (values.length - 1) * step},${height - pad} L${pad},${height - pad} Z`;
  return (
    <figure className="flex flex-col gap-1" aria-label={ariaLabel}>
      <svg
        viewBox={`0 0 ${w} ${height}`}
        className="h-40 w-full"
        preserveAspectRatio="none"
        role="img"
      >
        <title>{ariaLabel}</title>
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--sv-accent)" stopOpacity="0.45" />
            <stop offset="100%" stopColor="var(--sv-accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={pad}
            x2={w - pad}
            y1={pad + f * (height - pad * 2)}
            y2={pad + f * (height - pad * 2)}
            stroke="var(--sv-line)"
            strokeDasharray="4 6"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <path d={area} fill={`url(#${gid})`} />
        {compare && compare.length === values.length && (
          <path
            d={compare
              .map((v, i) => {
                const x = pad + i * step;
                const y = height - pad - (v / max) * (height - pad * 2);
                return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
              })
              .join(' ')}
            fill="none"
            stroke="var(--sv-muted)"
            strokeWidth="2"
            strokeDasharray="6 5"
            vectorEffect="non-scaling-stroke"
            data-testid="chart-compare"
          />
        )}
        <path
          d={line}
          fill="none"
          stroke="var(--sv-primary-ink)"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          pathLength={1}
          className="fx-draw"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="flex justify-between text-xs text-muted" aria-hidden="true">
        {labels.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
    </figure>
  );
}

/** Anneau de répartition (ex. encaissements par moyen de paiement). */
export function Donut({
  segments,
  size = 140,
  center,
}: {
  segments: Array<{ key: string; value: number; color: string }>;
  size?: number;
  center?: string;
}) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  const r = 15.9155; // circonférence de 100
  let offset = 25;
  return (
    <svg viewBox="0 0 42 42" width={size} height={size} aria-hidden="true">
      <circle cx="21" cy="21" r={r} fill="none" stroke="var(--sv-sunken)" strokeWidth="6" />
      {total > 0 &&
        segments.map((s) => {
          const pct = (Math.max(0, s.value) / total) * 100;
          const el = (
            <circle
              key={s.key}
              cx="21"
              cy="21"
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth="6"
              strokeDasharray={`${pct} ${100 - pct}`}
              strokeDashoffset={offset}
            />
          );
          offset -= pct;
          return el;
        })}
      {center && (
        <text
          x="21"
          y="22.5"
          textAnchor="middle"
          fontSize="5"
          fontWeight="800"
          fill="var(--sv-ink)"
        >
          {center}
        </text>
      )}
    </svg>
  );
}
