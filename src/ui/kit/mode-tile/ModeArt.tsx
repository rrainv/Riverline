import type { ComponentChildren } from 'preact';
import styles from './ModeTile.module.css';

export type ModeArtId = 'seats' | 'ladder' | 'stack' | 'funnel' | 'trail' | 'bars' | 'sliders' | 'tiles';

const fill = (opacity: number) => ({ fill: 'currentColor', opacity }) as const;
const line = (opacity: number) =>
  ({ fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', opacity }) as const;

const ART: Readonly<Record<ModeArtId, ComponentChildren>> = {
  seats: (
    <>
      <ellipse cx="52" cy="36" rx="32" ry="18" {...line(0.5)} />
      <circle cx="20" cy="36" r="6" {...fill(0.8)} />
      <circle cx="36" cy="19" r="6" {...fill(0.55)} />
      <circle cx="68" cy="19" r="6" {...fill(0.4)} />
      <circle cx="84" cy="36" r="6" {...fill(0.55)} />
      <circle cx="68" cy="53" r="6" {...fill(0.35)} />
      <circle cx="36" cy="53" r="6" {...fill(0.65)} />
    </>
  ),
  ladder: (
    <>
      <rect x="12" y="52" width="14" height="10" rx="3" {...fill(0.3)} />
      <rect x="29" y="43" width="14" height="19" rx="3" {...fill(0.4)} />
      <rect x="46" y="34" width="14" height="28" rx="3" {...fill(0.55)} />
      <rect x="63" y="25" width="14" height="37" rx="3" {...fill(0.7)} />
      <path d="M78 20 76 6l7 6 5-9 4 9 6-6-3 14z" {...fill(0.9)} />
    </>
  ),
  stack: (
    <>
      <rect x="38" y="10" width="34" height="46" rx="5" transform="rotate(-12 55 33)" {...line(0.35)} />
      <rect x="46" y="10" width="34" height="46" rx="5" {...line(0.55)} />
      <rect x="54" y="12" width="34" height="46" rx="5" transform="rotate(12 71 35)" {...fill(0.3)} />
      <path d="M8 24h22M4 36h22M12 48h18" {...line(0.6)} />
    </>
  ),
  funnel: (
    <>
      <rect x="14" y="10" width="76" height="10" rx="5" {...fill(0.35)} />
      <rect x="26" y="27" width="52" height="10" rx="5" {...fill(0.55)} />
      <rect x="39" y="44" width="26" height="10" rx="5" {...fill(0.75)} />
      <circle cx="52" cy="65" r="4" {...fill(0.95)} />
    </>
  ),
  trail: (
    <>
      <path d="M12 58 30 46 46 52 64 28 84 16" strokeDasharray="4 5" {...line(0.55)} />
      <circle cx="12" cy="58" r="4" {...fill(0.35)} />
      <circle cx="30" cy="46" r="4.5" {...fill(0.45)} />
      <circle cx="46" cy="52" r="5" {...fill(0.55)} />
      <circle cx="64" cy="28" r="5.5" {...fill(0.7)} />
      <circle cx="84" cy="16" r="7" {...fill(0.9)} />
    </>
  ),
  bars: (
    <>
      <path d="M10 30h82" strokeDasharray="3 4" {...line(0.45)} />
      <rect x="18" y="30" width="10" height="14" rx="2" {...fill(0.3)} />
      <rect x="34" y="18" width="10" height="12" rx="2" {...fill(0.45)} />
      <rect x="50" y="30" width="10" height="30" rx="2" {...fill(0.85)} />
      <rect x="66" y="22" width="10" height="8" rx="2" {...fill(0.4)} />
      <rect x="82" y="30" width="10" height="10" rx="2" {...fill(0.3)} />
    </>
  ),
  sliders: (
    <>
      <path d="M14 18h76M14 36h76M14 54h76" {...line(0.4)} />
      <circle cx="66" cy="18" r="6" {...fill(0.85)} />
      <circle cx="34" cy="36" r="6" {...fill(0.6)} />
      <circle cx="76" cy="54" r="6" {...fill(0.45)} />
    </>
  ),
  tiles: (
    <>
      {[0, 1, 2].map((row) =>
        [0, 1, 2, 3, 4].map((col) => (
          <rect
            key={`${row}-${col}`}
            x={14 + col * 16}
            y={10 + row * 17}
            width="13"
            height="13"
            rx="3"
            {...((col + row * 2) % 4 === 0 ? fill(0.8) : (col + row) % 3 === 0 ? fill(0.4) : line(0.4))}
          />
        )),
      )}
    </>
  ),
};

/** A faded emblem in the corner of a tile, for modes with nothing concrete to show. */
export function ModeArt({ id }: { readonly id: ModeArtId }) {
  return (
    <svg viewBox="0 0 100 72" className={styles.art} aria-hidden="true">
      {ART[id]}
    </svg>
  );
}
