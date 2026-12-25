import { useEffect, useState } from 'preact/hooks';
import type { StreetBaselineState, StreetBaselineUnavailableReason } from '../../../domain/review/streetBaseline';
import { readNativeSolveProgress, type NativeSolveProgress } from '../../../domain/desktop/desktopBridge';
import { formatNumber, loc, t } from '../../../i18n';
import type { MessageKey } from '../../../i18n/types';
import { Button } from '../../kit/button/Button';
import { TierBadge } from '../../kit/chip/Chip';
import { MixBar, type MixSegment, type MixSegmentTone } from '../../kit/mix-bar/MixBar';
import { ProgressBar } from '../../kit/progress-bar/ProgressBar';
import styles from './PreflopBaselineSection.module.css';

interface StreetBaselineSectionProps {
  readonly street: 'flop' | 'turn' | 'river';
  readonly state: StreetBaselineState;
  readonly handClass: string;
  readonly onRun: () => void;
  readonly onResolveGhostBranch?: () => void;
  readonly onCancel: () => void;
  readonly wipeKey?: number;
  /** The action is not chosen yet: show the mix and say nothing about a played action. */
  readonly pending?: boolean;
}

const KIND_KEY: Readonly<Record<string, MessageKey>> = {
  check: 'review.baseline.street.kind.check',
  call: 'review.baseline.street.kind.call',
  fold: 'review.baseline.street.kind.fold',
  bet: 'review.baseline.street.kind.bet',
  raise: 'review.baseline.street.kind.raise',
  all_in: 'review.baseline.street.kind.all_in',
};

const VERDICT_KEY: Readonly<Record<'close' | 'differs' | 'far', MessageKey>> = {
  close: 'review.baseline.verdict.close',
  differs: 'review.baseline.verdict.differs',
  far: 'review.baseline.verdict.far',
};

const HEADING_KEY: Readonly<Record<'flop' | 'turn' | 'river', MessageKey>> = {
  flop: 'review.baseline.street.heading.flop',
  turn: 'review.baseline.street.heading.turn',
  river: 'review.baseline.street.heading.river',
};

const LOADING_KEY: Readonly<Record<'flop' | 'turn' | 'river', MessageKey>> = {
  flop: 'review.baseline.street.loading.flop',
  turn: 'review.baseline.street.loading.turn',
  river: 'review.baseline.street.loading.river',
};

const UNAVAILABLE_KEY: Readonly<Record<StreetBaselineUnavailableReason, MessageKey>> = {
  desktop_only: 'review.baseline.street.unavailable.desktop_only',
  no_model: 'review.baseline.street.unavailable.no_model',
  not_postflop_decision: 'review.baseline.street.unavailable.bad_input',
  no_street_frame: 'review.baseline.street.unavailable.no_street_frame',
  multiway: 'review.baseline.street.unavailable.multiway',
  unsupported_preflop: 'review.baseline.street.unavailable.unsupported_preflop',
  bad_input: 'review.baseline.street.unavailable.bad_input',
  wrong_actor: 'review.baseline.street.unavailable.tree',
  action_not_in_tree: 'review.baseline.street.unavailable.tree',
  tree_ended: 'review.baseline.street.unavailable.tree',
  hand_not_in_range: 'review.baseline.street.unavailable.hand_not_in_range',
  no_strategy: 'review.baseline.street.unavailable.no_strategy',
  solve_failed: 'review.baseline.street.unavailable.solve_failed',
};

/** Trying again can only help where the solver or its model was the problem. */
const WORTH_RETRYING: ReadonlySet<StreetBaselineUnavailableReason> = new Set(['no_model', 'no_strategy', 'solve_failed']);

function actionLabel(kind: string, amountBb: number | null): string {
  const key = KIND_KEY[kind] ?? 'review.baseline.street.kind.check';
  return t(key, { amount: amountBb === null ? '' : formatNumber(Math.round(amountBb * 10) / 10) });
}

/**
 * Flop, turn or river baseline for one recorded decision: the solve's mix for your exact hand and
 * where the action you played sits in it. User-started, because a solve can take a minute.
 * Numbers come from the engine; nothing is computed here beyond layout.
 */
export function StreetBaselineSection({ street, state, handClass, onRun, onResolveGhostBranch, onCancel, wipeKey = 0, pending = false }: StreetBaselineSectionProps) {
  const [elapsed, setElapsed] = useState(0);
  const loading = state.status === 'loading';
  const phase = state.status === 'loading' ? (state.phase ?? street) : null;
  const [progress, setProgress] = useState<{ readonly of: string; readonly now: NativeSolveProgress } | null>(null);
  useEffect(() => {
    if (!phase) return undefined;
    let live = true;
    const read = () =>
      void readNativeSolveProgress().then((now) => {
        if (live && now) setProgress({ of: phase, now });
      });
    read();
    const id = setInterval(read, 500);
    return () => {
      live = false;
      clearInterval(id);
      setProgress(null);
    };
  }, [phase]);
  useEffect(() => {
    if (!loading) {
      setElapsed(0);
      return undefined;
    }
    const started = Date.now();
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(id);
  }, [loading]);
  const headingText = t(HEADING_KEY[street]);
  const heading = <span className={styles.label}>{headingText}</span>;

  if (state.status === 'idle') {
    return (
      <section className={styles.section} aria-label={headingText}>
        <div className={styles.head}>
          {heading}
          <Button variant="secondary" onClick={onRun}>
            {t('review.baseline.street.run')}
          </Button>
        </div>
        <p className={styles.note}>{t('review.baseline.street.runNote')}</p>
      </section>
    );
  }

  if (state.status === 'loading') {
    const running = state.phase ?? street;
    const shown = progress?.of === running ? progress.now : null;
    const left = shown?.secondsLeft ?? null;
    return (
      <section className={styles.section} aria-label={headingText} aria-busy="true">
        <div className={styles.head}>
          {heading}
          <Button variant="secondary" onClick={onCancel}>
            {t('review.baseline.street.cancel')}
          </Button>
        </div>
        <p className={styles.note} role="status">
          {t(LOADING_KEY[running])}{' '}
          {left === null
            ? t('review.baseline.street.elapsed', { seconds: formatNumber(elapsed) })
            : t('review.baseline.street.timeLeft', { seconds: formatNumber(Math.max(1, Math.round(left))) })}
        </p>
        {shown && <ProgressBar fraction={shown.fraction} label={t(LOADING_KEY[running])} />}
      </section>
    );
  }

  if (state.status === 'unavailable') {
    return (
      <section className={styles.section} aria-label={headingText}>
        <div className={styles.head}>
          {heading}
          {WORTH_RETRYING.has(state.reason) && (
            <Button variant="secondary" onClick={onRun}>
              {t('review.baseline.street.run')}
            </Button>
          )}
        </div>
        <p className={styles.note}>
          {t(UNAVAILABLE_KEY[state.reason], { detail: state.detail ?? '' })}
        </p>
      </section>
    );
  }

  const segments: MixSegment[] = [];
  let cursor = 0;
  // No marker when the baseline never plays it: there is no place on the bar for it.
  let playedMid: number | undefined;
  let betRank = 0;
  state.options.forEach((option, i) => {
    if (option.freqPct < 0.5) {
      cursor += option.freqPct;
      return;
    }
    let tone: MixSegmentTone = 'call';
    if (option.kind === 'fold') tone = 'fold';
    else if (option.kind === 'all_in') tone = 'brass';
    else if (option.kind === 'bet') {
      tone = (['raise1', 'raise2', 'raise3'] as const)[Math.min(betRank, 2)]!;
      betRank += 1;
    } else if (option.kind === 'raise') tone = 'raise2';
    segments.push({
      id: `flop-baseline-${i}`,
      pct: option.freqPct,
      label: `${actionLabel(option.kind, option.amountBb)}: ${formatNumber(Math.round(option.freqPct))}%`,
      tone,
    });
    if (!pending && i === state.playedIndex) playedMid = cursor + option.freqPct / 2;
    cursor += option.freqPct;
  });
  const played = state.options[state.playedIndex]!;
  const worth = state.options.map((o) => o.evBb).filter((v): v is number => v !== undefined);
  // The flop network's values are too rough to list one by one.
  const best = street !== 'flop' && worth.length === state.options.length ? Math.max(...worth) : null;
  const stats = state.neuralStats;
  const coveragePct =
    stats && stats.oracleCalls > 0 ? Math.round((100 * stats.outOfBoxRefreshes) / stats.oracleCalls) : 0;

  return (
    <section className={styles.section} aria-label={headingText}>
      <div className={styles.head}>
        {heading}
        <TierBadge
          tier="estimated"
          detail={
            state.reSolvedFromAssumedRanges
              ? loc(
                  'Re-solved from wider ranges',
                  'Пересчитано от широких диапазонов',
                  'נפתר מחדש מטווחים רחבים',
                )
              : t(street === 'flop' ? 'review.baseline.street.derivation.neural' : 'review.baseline.street.derivation.exact')
          }
        />
      </div>
      <p className={styles.spot}>
        {t('review.baseline.street.spot', {
          hand: handClass,
          pot: formatNumber(Math.round(state.potBb * 10) / 10),
          stack: formatNumber(Math.round(state.effectiveStackBb * 10) / 10),
        })}
      </p>
      <MixBar
        segments={segments}
        youPositionPct={playedMid}
        youLabel={t('review.baseline.you')}
        wipeKey={wipeKey}
      />
      {!pending && (
        <p className={styles.verdict}>
          {t(VERDICT_KEY[state.band], {
            action: actionLabel(played.kind, played.amountBb),
            pct: formatNumber(Math.round(state.playedPct)),
          })}
        </p>
      )}
      {best !== null && (
        <div className={styles.worth}>
          <span className={styles.note}>{t('review.baseline.street.worth')}</span>
          <ul className={styles.worthList}>
            {state.options.map((option, i) => {
              const below = Math.round((best - (option.evBb ?? best)) * 100) / 100;
              return (
                <li key={option.label} className={!pending && i === state.playedIndex ? styles.worthPlayed : undefined}>
                  <span>{actionLabel(option.kind, option.amountBb)}</span>
                  <bdi dir="ltr">
                    {below < 0.01 ? t('review.baseline.street.worthBest') : `-${formatNumber(below)} bb`}
                  </bdi>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {state.sizeMatch && (
        <p className={styles.note}>
          {t('review.baseline.street.sizeNote', {
            observed: formatNumber(Math.round(state.sizeMatch.observedBb * 10) / 10),
            tree: formatNumber(Math.round(state.sizeMatch.treeBb * 10) / 10),
          })}
        </p>
      )}
      {state.heroLeftRangeOn && state.heroLeftRangeOn !== 'river' && (
        <p className={styles.note}>
          {t(
            state.heroLeftRangeOn === 'flop'
              ? 'review.baseline.street.leftRange.flop'
              : 'review.baseline.street.leftRange.turn',
          )}
        </p>
      )}
      {state.heroOutsideBaselineRange && (
        <p className={styles.note}>{t('review.baseline.street.outsideRange')}</p>
      )}
      {state.rareLine && <p className={styles.note}>{t('review.baseline.street.rareLine')}</p>}
      {state.rareLine && (street === 'turn' || street === 'river') && onResolveGhostBranch && (
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onResolveGhostBranch}>
            {loc(
              'Re-solve this street with wider ranges',
              'Пересчитать стрит с более широкими диапазонами',
              'פתור שוב רחוב זה עם טווחים רחבים יותר',
            )}
          </Button>
        </div>
      )}
      {state.reSolvedFromAssumedRanges && (
        <p className={styles.note}>
          {loc(
            'Prior street narrowing was skipped because the earlier line was rare. Values reflect wider preflop ranges.',
            'Сужение на прошлых стритах пропущено из-за редкой линии. Значения рассчитаны от более широких префлоп-диапазонов.',
            'צמצום הרחובות הקודמים דולג כי הקו הקודם היה נדיר. הערכים משקפים טווחי פרה-פלופ רחבים יותר.',
          )}
        </p>
      )}
      {state.assumedCallers.map((position) => (
        <p key={position} className={styles.note}>
          {t('review.baseline.street.assumedCaller', { position })}
        </p>
      ))}
      {stats?.trust === 'uncharacterized' && (
        <p className={styles.note}>{t('review.baseline.street.uncharacterized')}</p>
      )}
      {coveragePct > 0 && (
        <p className={styles.note}>
          {t('review.baseline.street.coverage', { pct: formatNumber(coveragePct) })}
        </p>
      )}
    </section>
  );
}
