import { useState } from 'preact/hooks';
import { appearanceSignal } from '../../../domain/appearance';
import { formatNumber, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import styles from './DailySpot.module.css';

interface DailySpotSpec {
  readonly id: 'k72r' | '986tt' | 'a72r' | 'q94r';
  /** Matchup in poker notation. */
  readonly label: string;
  readonly potBb: number;
  readonly hero: readonly [string, string];
  readonly board: readonly [string, string, string];
  /** Check, a third of the pot, three quarters of the pot. Written by hand, not solved. */
  readonly mix: readonly [number, number, number];
}

const SPOTS: readonly DailySpotSpec[] = [
  { id: 'k72r', label: 'BTN vs BB', potBb: 6.5, hero: ['Ah', 'Qd'], board: ['Ks', '7d', '2c'], mix: [22, 74, 4] },
  { id: '986tt', label: 'BTN vs BB', potBb: 6.5, hero: ['As', 'Kd'], board: ['9h', '8h', '6c'], mix: [79, 16, 5] },
  { id: 'a72r', label: 'CO vs BB', potBb: 7, hero: ['Qc', 'Jc'], board: ['Ad', '7s', '2h'], mix: [28, 68, 4] },
  { id: 'q94r', label: '3BP IP · SPR 2', potBb: 22, hero: ['As', 'Qs'], board: ['Qh', '9d', '4s'], mix: [18, 64, 18] },
];

const OPTIONS = ['check', 'bet33', 'bet75'] as const;

export interface DailySpotProps {
  readonly onOpenPokerdle: () => void;
  readonly onInspect: () => void;
}

/** Home's centre stage: one spot a day, answered on the table itself. */
export function DailySpot({ onOpenPokerdle, onInspect }: DailySpotProps) {
  const [opened] = useState(() => Date.now());
  const [index, setIndex] = useState(() => Math.floor(opened / 86_400_000) % SPOTS.length);
  const [choice, setChoice] = useState<number | null>(null);
  const spot = SPOTS[index % SPOTS.length]!;
  const best = Math.max(...spot.mix);
  const today = new Intl.DateTimeFormat(appearanceSignal.value.lang, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(opened);

  return (
    <section className={styles.spot} data-tour="home-warmup" aria-labelledby="home-daily-heading">
      <header className={styles.header}>
        <h2 id="home-daily-heading" className={styles.title}>
          {t('home.warmup.heading')}
        </h2>
        <span className={styles.date}>{today}</span>
        <span className={styles.matchup}>
          <PokerNotation>{spot.label}</PokerNotation>
        </span>
      </header>

      <div
        className={styles.felt}
        role="img"
        aria-label={t('home.warmup.feltAria', { hero: spot.hero.join(' '), board: spot.board.join(' ') })}
      >
        <span className={styles.tag}>{t('home.warmup.checksToYou')}</span>
        <span className={styles.cardRow} dir="ltr">
          {spot.board.map((card) => (
            <PlayingCard key={card} card={card} size="table" />
          ))}
        </span>
        <span className={styles.pot}>{tNodes('home.warmup.pot', { amount: <PokerNotation>{`${formatNumber(spot.potBb)} bb`}</PokerNotation> })}</span>
        <span className={styles.hand}>
          <span className={styles.cardRow} dir="ltr">
            {spot.hero.map((card) => (
              <PlayingCard key={card} card={card} size="table" />
            ))}
          </span>
          <span className={styles.tag}>{t('home.warmup.you')}</span>
        </span>
      </div>

      <div className={styles.answers}>
        {OPTIONS.map((option, i) => (
          <button
            key={option}
            type="button"
            className={cx(
              styles.answer,
              choice === i && styles.picked,
              choice !== null && spot.mix[i] === best && styles.best,
            )}
            aria-pressed={choice === i}
            onClick={() => setChoice(i)}
          >
            <span className={styles.answerName}>{t(`home.warmup.option.${option}`)}</span>
            <span className={styles.answerPct} dir="ltr">
              {choice === null ? ' ' : `${spot.mix[i]}%`}
            </span>
            <span className={styles.track} aria-hidden="true">
              <span className={styles.fill} style={{ transform: `scaleX(${choice === null ? 0 : spot.mix[i]! / 100})` }} />
            </span>
          </button>
        ))}
      </div>

      <div className={styles.after}>
        {choice === null ? (
          <p className={styles.text}>{t('home.warmup.prompt')}</p>
        ) : (
          <>
            <p className={styles.text}>{t(`home.warmup.verdict.${spot.id}`)}</p>
            <p className={styles.source}>{t('home.warmup.handWritten')}</p>
          </>
        )}
        <div className={styles.links}>
          <Button
            variant="secondary"
            onClick={() => {
              setIndex((n) => (n + 1) % SPOTS.length);
              setChoice(null);
            }}
          >
            {t('home.warmup.next')}
          </Button>
          <Button variant="secondary" onClick={onOpenPokerdle}>
            {t('home.warmup.pokerdle')}
          </Button>
          <Button variant="secondary" onClick={onInspect}>
            {t('home.warmup.inspect')}
          </Button>
        </div>
      </div>
    </section>
  );
}
