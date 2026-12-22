import { useEffect, useState } from 'preact/hooks';
import {
  judgeMultiway,
  OPPONENT_TYPES,
  type MultiwayOption,
  type MultiwaySpot,
  type MultiwayVerdict,
  type OpponentType,
} from '../../../domain/review/multiwayBaseline';
import type { RecordedActionMeta } from '../../../domain/storage/types';
import { formatNumber, t } from '../../../i18n';
import type { MessageKey } from '../../../i18n/types';
import { TierBadge } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import styles from './PreflopBaselineSection.module.css';

interface MultiwayBaselineSectionProps {
  readonly spot: MultiwaySpot;
  readonly decision: RecordedActionMeta;
  readonly onType: (playerId: string, type: OpponentType) => void;
}

const TYPE_KEY: Readonly<Record<OpponentType, MessageKey>> = {
  station: 'review.multiway.type.station',
  limper: 'review.multiway.type.limper',
  nit: 'review.multiway.type.nit',
  regular: 'review.multiway.type.regular',
  maniac: 'review.multiway.type.maniac',
};

const ACTION_KEY: Readonly<Record<MultiwayOption['action'], MessageKey>> = {
  fold: 'review.multiway.option.fold',
  check: 'review.multiway.option.check',
  call: 'review.multiway.option.call',
  limp: 'review.multiway.option.limp',
  bet: 'review.multiway.option.bet',
  raise: 'review.multiway.option.raise',
};

const round = (value: number): string => formatNumber(Math.round(value * 10) / 10);

/**
 * One decision in a pot with several players: what each option is worth against the player types
 * chosen. Numbers come from the engine; this only lays them out.
 */
export function MultiwayBaselineSection({ spot, decision, onType }: MultiwayBaselineSectionProps) {
  const heading = t('review.multiway.heading');
  // The request is rebuilt on every render; its content is what decides whether to sample again.
  const key = spot.status === 'ready' ? JSON.stringify(spot.request) : spot.reason;
  const [state, setState] = useState<{ key: string; verdict: MultiwayVerdict | null }>({ key: '', verdict: null });
  const [failedKey, setFailedKey] = useState('');
  useEffect(() => {
    if (spot.status !== 'ready') return undefined;
    let stale = false;
    judgeMultiway(spot, decision).then(
      (verdict) => {
        if (!stale) setState({ key, verdict });
      },
      () => {
        if (!stale) setFailedKey(key);
      },
    );
    return () => {
      stale = true;
    };
    // `key` stands for `spot` by content; the objects themselves change on every render.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key, decision.seq]);

  if (spot.status === 'unsupported') {
    const reason: MessageKey =
      spot.reason === 'raised'
        ? 'review.multiway.unsupported.raised'
        : spot.reason === 'earlier_all_in'
          ? 'review.multiway.unsupported.earlierAllIn'
          : 'review.multiway.unsupported.other';
    return (
      <section className={styles.section} aria-label={heading}>
        <span className={styles.label}>{heading}</span>
        <p className={styles.note}>{t(reason)}</p>
      </section>
    );
  }

  const verdict = state.key === key ? state.verdict : null;
  const mark = (index: number): string | null => {
    if (!verdict) return null;
    const marks: string[] = [];
    if (verdict.tooClose.length > 1 && verdict.tooClose.includes(index)) marks.push(t('review.multiway.tooClose'));
    else if (index === verdict.bestIndex) marks.push(t('review.multiway.best'));
    if (index === verdict.playedIndex) marks.push(t('review.baseline.you'));
    return marks.join(' · ') || null;
  };

  return (
    <section className={styles.section} aria-label={heading} aria-busy={!verdict}>
      <div className={styles.head}>
        <span className={styles.label}>{heading}</span>
        <TierBadge tier="estimated" />
      </div>
      {spot.seats.map((seat) => (
        <div key={seat.playerId} className={styles.choices} role="group" aria-label={t('review.multiway.typeAria', { position: seat.positionLabel })}>
          <bdi className={styles.spot} dir="ltr">{seat.positionLabel}</bdi>
          {OPPONENT_TYPES.map((type) => (
            <ChipButton key={type} selected={seat.type === type} onToggle={() => onType(seat.playerId, type)}>
              {t(TYPE_KEY[type])}
            </ChipButton>
          ))}
        </div>
      ))}
      {!verdict && (
        <p className={styles.note} role="status">
          {t(failedKey === key ? 'review.multiway.failed' : 'review.multiway.working')}
        </p>
      )}
      {verdict?.options.map((option, i) => (
        <div key={`${option.action}-${option.amountBb ?? ''}`}>
          <div className={styles.head}>
            <span className={styles.spot}>
              {t(ACTION_KEY[option.action], { amount: option.amountBb === null ? '' : round(option.amountBb) })}
            </span>
            <span className={styles.verdict}>{t('review.multiway.ev', { ev: round(option.evBb), error: round(Math.max(0.1, 2 * option.standardErrorBb)) })}</span>
          </div>
          <p className={styles.note}>
            {[
              mark(i),
              option.everyoneFoldsPct === undefined
                ? null
                : t('review.multiway.everyoneFolds', { pct: formatNumber(Math.round(option.everyoneFoldsPct)) }),
              option.raisedPct
                ? t(option.againstRaise === 'call' ? 'review.multiway.raisedCall' : 'review.multiway.raisedFold', {
                    pct: formatNumber(Math.round(option.raisedPct)),
                  })
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
      ))}
      {verdict && verdict.playedIndex < 0 && <p className={styles.note}>{t('review.multiway.notPriced')}</p>}
      <p className={styles.note}>
        {t(spot.request.kind === 'preflop' ? 'review.multiway.assumePreflop' : 'review.multiway.assumePostflop')}
      </p>
    </section>
  );
}
