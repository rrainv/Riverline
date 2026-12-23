import { useMemo, useState } from 'preact/hooks';
import { appearanceSignal } from '../../../domain/appearance';
import { playTableSound } from '../../../domain/audio/tableAudio';
import { buildDailySpot, type DailySpotOption } from '../../../domain/home/dailySpot';
import type { ExternalSolverSpotInput } from '../../../domain/solver/solverStore';
import { formatNumber, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { MixBar, type MixSegmentTone } from '../../kit/mix-bar/MixBar';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { cx } from '../../kit/state';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './DailySpot.module.css';

type ActionId = 'check' | 'bet50' | 'bet100' | 'allin';

const TONES: Record<ActionId, MixSegmentTone> = {
  check: 'call',
  bet50: 'raise1',
  bet100: 'raise2',
  allin: 'raise3',
};

function actionId(label: string): ActionId {
  if (label.startsWith('Check')) return 'check';
  if (label.startsWith('All-in')) return 'allin';
  return label.includes('100') ? 'bet100' : 'bet50';
}

const percent = (share: number) => Math.round(share * 100);
const bb = (value: number) => <PokerNotation>{`${formatNumber(value)} bb`}</PokerNotation>;

export interface DailySpotProps {
  readonly onOpenPokerdle: () => void;
  readonly onSolve: (spot: ExternalSolverSpotInput) => void;
}

/** Home's centre stage: one solved river spot a day, answered on the table itself. */
export function DailySpot({ onOpenPokerdle, onSolve }: DailySpotProps) {
  const [opened] = useState(() => Date.now());
  const [day, setDay] = useState(() => Math.floor(opened / 86_400_000));
  const [choice, setChoice] = useState<string | null>(null);
  const spot = useMemo(() => buildDailySpot(day), [day]);
  const { scenario, options } = spot;
  const picked = options.find((o) => o.label === choice) ?? null;
  const bestEv = Math.max(...options.map((o) => o.evBb ?? -Infinity));
  const mostOften = Math.max(...options.map((o) => o.frequency));
  const today = new Intl.DateTimeFormat(appearanceSignal.value.lang, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(opened);
  const handText = <PokerNotation>{spot.cards.join(' ')}</PokerNotation>;

  const verdict = (chosen: DailySpotOption) => {
    const loss = bestEv - (chosen.evBb ?? bestEv);
    if (chosen.frequency >= 0.25 || loss <= 0.15) {
      return tNodes('home.daily.agrees', { pct: percent(chosen.frequency), hand: handText });
    }
    return tNodes('home.daily.differs', {
      pct: percent(chosen.frequency),
      hand: handText,
      loss: bb(Number(loss.toFixed(2))),
    });
  };

  return (
    <section className={styles.spot} data-tour="home-warmup" aria-labelledby="home-daily-heading">
      <header className={styles.header}>
        <h2 id="home-daily-heading" className={styles.title}>
          {t('home.warmup.heading')}
        </h2>
        <span className={styles.date}>{today}</span>
        <span className={styles.matchup}>{t('home.daily.river')}</span>
      </header>

      <div
        className={styles.felt}
        role="img"
        aria-label={t('home.warmup.feltAria', { hero: spot.cards.join(' '), board: scenario.board.join(' ') })}
      >
        <span className={styles.pot}>{tNodes('home.warmup.pot', { amount: bb(scenario.potBb) })}</span>
        <span className={styles.cardRow} dir="ltr">
          {scenario.board.map((card) => (
            <PlayingCard key={card} card={card} size="table" />
          ))}
        </span>
        <span className={styles.hero}>
          <span className={styles.tag}>{t('home.daily.yourHand')}</span>
          <span className={styles.cardRow} dir="ltr">
            {spot.cards.map((card) => (
              <PlayingCard key={card} card={card} size="table" />
            ))}
          </span>
          <span className={styles.tag}>{tNodes('home.daily.behind', { amount: bb(scenario.stackBb) })}</span>
        </span>
      </div>

      <dl className={styles.ranges}>
        {(
          [
            ['home.daily.yourRange', scenario.oopClasses],
            ['home.daily.theirRange', scenario.ipClasses],
          ] as const
        ).map(([key, classes]) => (
          <div key={key} className={styles.range}>
            <dt className={styles.rangeName}>{t(key)}</dt>
            <dd className={styles.rangeHands} dir="ltr">
              {classes.map((c) => (
                <span key={c} className={styles.combo}>
                  {c}
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>

      <p className={styles.question}>{t('home.daily.question')}</p>
      <div className={styles.answers}>
        {options.map((option) => {
          const id = actionId(option.label);
          return (
            <button
              key={option.label}
              type="button"
              className={cx(
                styles.answer,
                styles[id],
                choice === option.label && styles.picked,
                picked !== null && option.frequency === mostOften && styles.top,
              )}
              aria-pressed={choice === option.label}
              onClick={() => {
                playTableSound(option.amountBb ? 'chip' : 'check');
                setChoice(option.label);
              }}
            >
              <span className={styles.answerName}>{t(`home.daily.action.${id}`)}</span>
              <span className={styles.answerSize}>
                {option.amountBb ? bb(option.amountBb) : t('home.daily.free')}
              </span>
              <span className={styles.answerPct} dir="ltr">
                {picked ? `${percent(option.frequency)}%` : '?'}
              </span>
              <span className={styles.answerEv}>
                {picked && option.evBb !== null
                  ? tNodes('home.daily.value', { amount: bb(Number(option.evBb.toFixed(2))) })
                  : ' '}
              </span>
              <span className={styles.track} aria-hidden="true">
                <span className={styles.fill} style={{ transform: `scaleX(${picked ? option.frequency : 0})` }} />
              </span>
            </button>
          );
        })}
      </div>

      <div className={styles.reveal}>
        <p className={styles.text}>{picked ? verdict(picked) : t('home.daily.prompt')}</p>
        <p className={styles.rangeName}>{t('home.daily.wholeRange')}</p>
        {picked ? (
          <>
            <MixBar
              ariaLabel={t('home.daily.wholeRange')}
              segments={spot.rangeMix.map((r) => ({
                id: r.label,
                pct: r.share * 100,
                label: `${percent(r.share)}%`,
                tone: TONES[actionId(r.label)],
              }))}
            />
            <p className={styles.source}>{t('home.daily.source')}</p>
          </>
        ) : (
          <span className={styles.locked} aria-hidden="true">
            ?
          </span>
        )}
      </div>

      <div className={styles.links}>
        <Button
          variant="secondary"
          onClick={() => {
            setDay((n) => n + 1);
            setChoice(null);
          }}
        >
          {t('home.warmup.next')}
        </Button>
        <Button variant="secondary" onClick={onOpenPokerdle}>
          {t('home.warmup.pokerdle')}
        </Button>
        <Button
          variant="secondary"
          onClick={() =>
            onSolve({
              sourceRoomLabel: t('home.warmup.heading'),
              board: scenario.board,
              oopRangeText: scenario.oopClasses.join(', '),
              ipRangeText: scenario.ipClasses.join(', '),
              potBb: scenario.potBb,
              effectiveStackBb: scenario.stackBb,
              summaryLine: `${scenario.board.map(formatCardGlyph).join(' ')} · ${spot.cards.map(formatCardGlyph).join(' ')}`,
            })
          }
        >
          {t('home.warmup.inspect')}
        </Button>
      </div>
    </section>
  );
}
