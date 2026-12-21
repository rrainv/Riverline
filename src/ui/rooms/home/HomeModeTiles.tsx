import type { ComponentChildren } from 'preact';
import { isUnvisited } from '../../../domain/onboarding/discovery';
import { t } from '../../../i18n';
import { NewDot } from '../../kit/new-dot/NewDot';
import styles from './HomeRoom.module.css';

export interface HomeModeTilesProps {
  readonly onOpenSolver: () => void;
  readonly onOpenDuel: () => void;
  readonly onOpenEquity: () => void;
  readonly onOpenGauntlet: () => void;
  readonly onOpenRecorder: () => void;
}

interface ModeTile {
  readonly id: string;
  /** Room whose first visit clears the tile's dot. */
  readonly visitKey: string;
  readonly label: string;
  readonly sub: string;
  readonly art: ComponentChildren;
  readonly icon: ComponentChildren;
  readonly onOpen: () => void;
}

/**
 * The studio modes as a row of illustrated tiles: every big feature one click
 * from Home, so the app never reads as two buttons and a greeting.
 */
export function HomeModeTiles(props: HomeModeTilesProps) {
  const arrow = t('home.door.arrow');
  const tiles: readonly ModeTile[] = [
    {
      id: 'solver',
      visitKey: 'strategy',
      label: t('home.modes.solver.label'),
      sub: t('home.modes.solver.sub'),
      onOpen: props.onOpenSolver,
      art: (
        <svg viewBox="0 0 96 72" className={styles.modeTileArt} aria-hidden="true">
          <rect x="18" y="8" width="14" height="14" rx="2" fill="currentColor" opacity="0.65" />
          <rect x="36" y="8" width="14" height="14" rx="2" fill="currentColor" opacity="0.4" />
          <rect x="54" y="8" width="14" height="14" rx="2" fill="currentColor" opacity="0.22" />
          <rect x="72" y="8" width="14" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.45" />
          <rect x="18" y="26" width="14" height="14" rx="2" fill="currentColor" opacity="0.45" />
          <rect x="36" y="26" width="14" height="14" rx="2" fill="currentColor" opacity="0.72" />
          <rect x="54" y="26" width="14" height="14" rx="2" fill="currentColor" opacity="0.3" />
          <rect x="72" y="26" width="14" height="14" rx="2" fill="currentColor" opacity="0.18" />
          <rect x="18" y="44" width="14" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.2" opacity="0.35" />
          <rect x="36" y="44" width="14" height="14" rx="2" fill="currentColor" opacity="0.32" />
          <rect x="54" y="44" width="14" height="14" rx="2" fill="currentColor" opacity="0.58" />
          <rect x="72" y="44" width="14" height="14" rx="2" fill="currentColor" opacity="0.42" />
        </svg>
      ),
      icon: (
        <svg viewBox="0 0 16 16" className={styles.modeTileIcon}>
          <rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <rect x="9" y="2" width="5" height="5" rx="1" fill="currentColor" opacity="0.55" />
          <rect x="2" y="9" width="5" height="5" rx="1" fill="currentColor" opacity="0.3" />
          <rect x="9" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      ),
    },
    {
      id: 'duel',
      visitKey: 'training',
      label: t('home.modes.duel.label'),
      sub: t('home.modes.duel.sub'),
      onOpen: props.onOpenDuel,
      art: (
        <svg viewBox="0 0 96 72" className={styles.modeTileArt} aria-hidden="true">
          <ellipse cx="56" cy="58" rx="34" ry="12" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.4" />
          <rect x="36" y="14" width="22" height="32" rx="3.5" transform="rotate(-10 47 30)" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.55" />
          <rect x="52" y="12" width="22" height="32" rx="3.5" transform="rotate(9 63 28)" fill="currentColor" opacity="0.22" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="63" cy="28" r="3" fill="currentColor" opacity="0.65" />
        </svg>
      ),
      icon: (
        <svg viewBox="0 0 16 16" className={styles.modeTileIcon}>
          <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="8" cy="8" r="2" fill="currentColor" />
        </svg>
      ),
    },
    {
      id: 'equity',
      visitKey: 'equity',
      label: t('home.modes.equity.label'),
      sub: t('home.modes.equity.sub'),
      onOpen: props.onOpenEquity,
      art: (
        <svg viewBox="0 0 96 72" className={styles.modeTileArt} aria-hidden="true">
          <rect x="18" y="42" width="9" height="20" rx="2" fill="currentColor" opacity="0.28" />
          <rect x="31" y="30" width="9" height="32" rx="2" fill="currentColor" opacity="0.45" />
          <rect x="44" y="36" width="9" height="26" rx="2" fill="currentColor" opacity="0.35" />
          <rect x="57" y="18" width="9" height="44" rx="2" fill="currentColor" opacity="0.65" />
          <rect x="70" y="10" width="9" height="52" rx="2" fill="currentColor" opacity="0.82" />
          <path d="M18 38 C32 28, 44 34, 58 18 S74 12, 82 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.7" />
        </svg>
      ),
      icon: (
        <svg viewBox="0 0 16 16" className={styles.modeTileIcon}>
          <path d="M2.5 12.5V8.5M6.2 12.5V5.5M9.8 12.5V7M13.5 12.5V3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        </svg>
      ),
    },
    {
      id: 'gauntlet',
      visitKey: 'training',
      label: t('home.modes.gauntlet.label'),
      sub: t('home.modes.gauntlet.sub'),
      onOpen: props.onOpenGauntlet,
      art: (
        <svg viewBox="0 0 96 72" className={styles.modeTileArt} aria-hidden="true">
          <path d="M16 50 L32 38 L48 44 L64 24 L80 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 3" opacity="0.55" />
          <circle cx="16" cy="50" r="4" fill="currentColor" opacity="0.4" />
          <circle cx="32" cy="38" r="4" fill="currentColor" opacity="0.55" />
          <circle cx="48" cy="44" r="4" fill="currentColor" opacity="0.5" />
          <circle cx="64" cy="24" r="4.5" fill="currentColor" opacity="0.72" />
          <circle cx="80" cy="18" r="5.5" fill="currentColor" opacity="0.88" />
        </svg>
      ),
      icon: (
        <svg viewBox="0 0 16 16" className={styles.modeTileIcon}>
          <path d="M9 2L3.5 9h4.2L7 14l5.5-7H8.3L9 2z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      ),
    },
    {
      id: 'record',
      visitKey: 'hand',
      label: t('home.modes.record.label'),
      sub: t('home.modes.record.sub'),
      onOpen: props.onOpenRecorder,
      art: (
        <svg viewBox="0 0 96 72" className={styles.modeTileArt} aria-hidden="true">
          <line x1="16" y1="36" x2="82" y2="36" stroke="currentColor" strokeWidth="1.4" opacity="0.4" />
          <circle cx="22" cy="36" r="4" fill="currentColor" opacity="0.45" />
          <circle cx="42" cy="36" r="4" fill="currentColor" opacity="0.6" />
          <circle cx="62" cy="36" r="4" fill="currentColor" opacity="0.72" />
          <circle cx="80" cy="36" r="5" fill="currentColor" opacity="0.9" />
          <rect x="52" y="12" width="16" height="20" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.45" />
          <rect x="64" y="14" width="16" height="20" rx="2.5" fill="currentColor" opacity="0.2" stroke="currentColor" strokeWidth="1.3" />
        </svg>
      ),
      icon: (
        <svg viewBox="0 0 16 16" className={styles.modeTileIcon}>
          <rect x="3" y="2.2" width="10" height="11.6" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M5.5 6h5M5.5 8.8h5M5.5 11.4h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
      ),
    },
  ];

  return (
    <section
      className={styles.modeRow}
      aria-label={t('home.modes.heading')}
      onPointerMove={(e) => {
        const target = (e.target as HTMLElement | null)?.closest('button');
        if (!target) return;
        const rect = target.getBoundingClientRect();
        target.style.setProperty('--mx', `${Math.round(e.clientX - rect.left)}px`);
        target.style.setProperty('--my', `${Math.round(e.clientY - rect.top)}px`);
      }}
    >
      {tiles.map((tile) => (
        <button key={tile.id} type="button" className={styles.modeTile} onClick={tile.onOpen}>
          {tile.art}
          <span className={styles.modeTileIconBox} aria-hidden="true">
            {tile.icon}
          </span>
          <span className={styles.modeTileBody}>
            <span className={styles.modeTileLabel}>{tile.label}</span>
            <span className={styles.modeTileSub}>{tile.sub}</span>
          </span>
          <span className={styles.modeTileArrow} aria-hidden="true">
            {arrow}
          </span>
          {isUnvisited(tile.visitKey) && <NewDot />}
        </button>
      ))}
    </section>
  );
}
