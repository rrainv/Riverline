import type { FlopBaselineState, FlopBaselineUnavailableReason } from '../../../domain/review/flopBaseline';
import { formatNumber, t } from '../../../i18n';
import type { MessageKey } from '../../../i18n/types';
import { Button } from '../../kit/button/Button';
import { TierBadge } from '../../kit/chip/Chip';
import { MixBar, type MixSegment, type MixSegmentTone } from '../../kit/mix-bar/MixBar';
import styles from './PreflopBaselineSection.module.css';

interface FlopBaselineSectionProps {
  readonly state: FlopBaselineState;
  readonly handClass: string;
  readonly onRun: () => void;
  readonly wipeKey?: number;
}

const KIND_KEY: Readonly<Record<string, MessageKey>> = {
  check: 'review.baseline.flop.kind.check',
  call: 'review.baseline.flop.kind.call',
  fold: 'review.baseline.flop.kind.fold',
  bet: 'review.baseline.flop.kind.bet',
  raise: 'review.baseline.flop.kind.raise',
  all_in: 'review.baseline.flop.kind.all_in',
};

const VERDICT_KEY: Readonly<Record<'close' | 'differs' | 'far', MessageKey>> = {
  close: 'review.baseline.verdict.close',
  differs: 'review.baseline.verdict.differs',
  far: 'review.baseline.verdict.far',
};

const UNAVAILABLE_KEY: Readonly<Record<FlopBaselineUnavailableReason, MessageKey>> = {
  desktop_only: 'review.baseline.flop.unavailable.desktop_only',
  no_model: 'review.baseline.flop.unavailable.no_model',
  not_flop_decision: 'review.baseline.flop.unavailable.bad_input',
  no_flop_frame: 'review.baseline.flop.unavailable.no_flop_frame',
  multiway: 'review.baseline.flop.unavailable.multiway',
  unsupported_preflop: 'review.baseline.flop.unavailable.unsupported_preflop',
  bad_input: 'review.baseline.flop.unavailable.bad_input',
  wrong_actor: 'review.baseline.flop.unavailable.tree',
  action_not_in_tree: 'review.baseline.flop.unavailable.tree',
  tree_ended: 'review.baseline.flop.unavailable.tree',
  hand_not_in_range: 'review.baseline.flop.unavailable.hand_not_in_range',
  no_strategy: 'review.baseline.flop.unavailable.no_strategy',
  solve_failed: 'review.baseline.flop.unavailable.solve_failed',
};

function actionLabel(kind: string, amountBb: number | null): string {
  const key = KIND_KEY[kind] ?? 'review.baseline.flop.kind.check';
  return t(key, { amount: amountBb === null ? '' : formatNumber(Math.round(amountBb * 10) / 10) });
}

/**
 * Flop baseline for one recorded decision: the neural flop solve's mix for your exact hand and
 * where the action you played sits in it. User-started, because a solve takes about a minute.
 * Numbers come from the engine; nothing is computed here beyond layout.
 */
export function FlopBaselineSection({ state, handClass, onRun, wipeKey = 0 }: FlopBaselineSectionProps) {
  const heading = <span className={styles.label}>{t('review.baseline.flop.heading')}</span>;

  if (state.status === 'idle') {
    return (
      <section className={styles.section} aria-label={t('review.baseline.flop.heading')}>
        <div className={styles.head}>
          {heading}
          <Button variant="secondary" onClick={onRun}>
            {t('review.baseline.flop.run')}
          </Button>
        </div>
        <p className={styles.note}>{t('review.baseline.flop.runNote')}</p>
      </section>
    );
  }

  if (state.status === 'loading') {
    return (
      <section className={styles.section} aria-label={t('review.baseline.flop.heading')} aria-busy="true">
        {heading}
        <p className={styles.note} role="status">
          {t('review.baseline.flop.loading')}
        </p>
      </section>
    );
  }

  if (state.status === 'unavailable') {
    return (
      <section className={styles.section} aria-label={t('review.baseline.flop.heading')}>
        <div className={styles.head}>
          {heading}
          <Button variant="secondary" onClick={onRun}>
            {t('review.baseline.flop.run')}
          </Button>
        </div>
        <p className={styles.note}>
          {t(UNAVAILABLE_KEY[state.reason], { detail: state.detail ?? '' })}
        </p>
      </section>
    );
  }

  const segments: MixSegment[] = [];
  let cursor = 0;
  let playedMid = 50;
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
    if (i === state.playedIndex) playedMid = cursor + option.freqPct / 2;
    cursor += option.freqPct;
  });
  const played = state.options[state.playedIndex]!;
  const coveragePct =
    state.stats.oracleCalls > 0
      ? Math.round((100 * state.stats.outOfBoxRefreshes) / state.stats.oracleCalls)
      : 0;

  return (
    <section className={styles.section} aria-label={t('review.baseline.flop.heading')}>
      <div className={styles.head}>
        {heading}
        <TierBadge tier="estimated" detail={t('review.baseline.flop.derivation')} />
      </div>
      <p className={styles.spot}>
        {t('review.baseline.flop.spot', {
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
      <p className={styles.verdict}>
        {t(VERDICT_KEY[state.band], {
          action: actionLabel(played.kind, played.amountBb),
          pct: formatNumber(Math.round(state.playedPct)),
        })}
      </p>
      {state.sizeMatch && (
        <p className={styles.note}>
          {t('review.baseline.flop.sizeNote', {
            observed: formatNumber(Math.round(state.sizeMatch.observedBb * 10) / 10),
            tree: formatNumber(Math.round(state.sizeMatch.treeBb * 10) / 10),
          })}
        </p>
      )}
      {state.heroOutsideBaselineRange && (
        <p className={styles.note}>{t('review.baseline.flop.outsideRange')}</p>
      )}
      {state.stats.trust === 'uncharacterized' && (
        <p className={styles.note}>{t('review.baseline.flop.uncharacterized')}</p>
      )}
      {coveragePct > 0 && (
        <p className={styles.note}>
          {t('review.baseline.flop.coverage', { pct: formatNumber(coveragePct) })}
        </p>
      )}
    </section>
  );
}
