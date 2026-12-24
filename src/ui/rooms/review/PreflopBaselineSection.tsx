import type { PreflopVerdict } from '../../../engine-api';
import { formatNumber, t } from '../../../i18n';
import type { MessageKey } from '../../../i18n/types';
import { TierBadge } from '../../kit/chip/Chip';
import { MixBar, type MixSegment } from '../../kit/mix-bar/MixBar';
import styles from './PreflopBaselineSection.module.css';

interface PreflopBaselineSectionProps {
  readonly verdict: PreflopVerdict;
  /** Increment to replay the bar wipe when the decision changes. */
  readonly wipeKey?: number;
  /** The action is not chosen yet: show the mix and say nothing about a played action. */
  readonly pending?: boolean;
}

type Played = 'raise' | 'call' | 'fold';

const ORDER: readonly Played[] = ['fold', 'call', 'raise'];

const ACTION_KEY: Readonly<Record<Played, MessageKey>> = {
  raise: 'review.baseline.action.raise',
  call: 'review.baseline.action.call',
  fold: 'review.baseline.action.fold',
};

const VERDICT_KEY: Readonly<Record<'close' | 'differs' | 'far', MessageKey>> = {
  close: 'review.baseline.verdict.close',
  differs: 'review.baseline.verdict.differs',
  far: 'review.baseline.verdict.far',
};

const DERIVATION_KEY: Readonly<
  Record<'authored' | 'interpolated' | 'mapped' | 'clamped' | 'push_fold' | 'solved' | 'price_adjusted', MessageKey>
> = {
  solved: 'review.baseline.derivation.solved',
  price_adjusted: 'review.baseline.derivation.price_adjusted',
  authored: 'review.baseline.derivation.authored',
  interpolated: 'review.baseline.derivation.interpolated',
  mapped: 'review.baseline.derivation.mapped',
  clamped: 'review.baseline.derivation.clamped',
  push_fold: 'review.baseline.derivation.push_fold',
};

const SPOT_KEY: Readonly<Record<string, MessageKey>> = {
  preflop_rfi: 'review.baseline.spot.rfi',
  preflop_facing_open: 'review.baseline.spot.facing_open',
  preflop_facing_3bet: 'review.baseline.spot.facing_3bet',
  preflop_facing_4bet: 'review.baseline.spot.facing_4bet',
  preflop_facing_limp: 'review.baseline.spot.facing_limp',
};

const UNSUPPORTED_KEY: Readonly<Record<string, MessageKey>> = {
  cold_three_bet: 'review.baseline.unsupported.cold_three_bet',
  cold_four_bet: 'review.baseline.unsupported.cold_four_bet',
  five_bet_or_more: 'review.baseline.unsupported.five_bet_or_more',
  big_blind_option: 'review.baseline.unsupported.big_blind_option',
  facing_all_in: 'review.baseline.unsupported.facing_all_in',
  bad_input: 'review.baseline.unsupported.bad_input',
};

/**
 * Preflop baseline for one recorded decision: where the played action sits in the
 * baseline mix for this exact hand. Facts first, then the source, then the limits.
 * The numbers come from the engine; nothing is computed here.
 */
export function PreflopBaselineSection({ verdict, wipeKey = 0, pending = false }: PreflopBaselineSectionProps) {
  if (verdict.status === 'unsupported') {
    return (
      <section className={styles.section} aria-label={t('review.baseline.aria')}>
        <span className={styles.label}>{t('review.baseline.heading')}</span>
        <p className={styles.note}>{t(UNSUPPORTED_KEY[verdict.reason] ?? 'review.baseline.unsupported.bad_input')}</p>
      </section>
    );
  }

  const spotParams = {
    position: verdict.position,
    opener: verdict.openerPosition ?? '',
    stack: formatNumber(Math.round(verdict.stackBb)),
    count: formatNumber(verdict.limpersCount),
  };

  const segments: MixSegment[] = [];
  // No marker when the baseline never plays it: there is no place on the bar for it.
  let playedMid: number | undefined;
  let cursor = 0;
  for (const kind of ORDER) {
    const pct = verdict.mix[kind] * 100;
    if (pct < 0.5) continue;
    segments.push({
      id: `baseline-${kind}`,
      pct,
      label: `${t(ACTION_KEY[kind])} ${formatNumber(Math.round(pct))}%`,
      tone: kind === 'fold' ? 'fold' : kind === 'call' ? 'call' : 'raise1',
    });
    if (!pending && kind === verdict.played) playedMid = cursor + pct / 2;
    cursor += pct;
  }

  return (
    <section className={styles.section} aria-label={t('review.baseline.aria')}>
      <div className={styles.head}>
        <span className={styles.label}>{t('review.baseline.heading')}</span>
        <TierBadge
          tier="estimated"
          detail={t(DERIVATION_KEY[verdict.derivation])}
        />
      </div>
      <p className={styles.spot}>
        <bdi dir="ltr">{verdict.handClass}</bdi>
        {' · '}
        {t(SPOT_KEY[verdict.spotClass] ?? 'review.baseline.spot.rfi', spotParams)}
      </p>
      <MixBar
        segments={segments}
        youPositionPct={playedMid}
        youLabel={t('review.baseline.you')}
        wipeKey={wipeKey}
      />
      {!pending && (
        <p className={styles.verdict}>
          {t(VERDICT_KEY[verdict.band], {
            action: t(ACTION_KEY[verdict.played]),
            pct: formatNumber(Math.round(verdict.playedBaselinePct)),
          })}
        </p>
      )}
      {verdict.closeCall && <p className={styles.note}>{t('review.baseline.closeCall')}</p>}
      {verdict.callersIgnored > 0 && (
        <p className={styles.note}>
          {t('review.baseline.callers', { count: formatNumber(verdict.callersIgnored) })}
        </p>
      )}
    </section>
  );
}
