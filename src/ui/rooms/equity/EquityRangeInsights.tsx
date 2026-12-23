import { formatNumber, formatPercent, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { ChipButton } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { Panel } from '../../kit/panel/Panel';
import { cx } from '../../kit/state';
import styles from './EquityRoom.module.css';
import { type EquityRoomModel } from './equityRoomModel';

/** Range breakdown and range advantage. */
export function EquityRangeInsights({ model }: { model: EquityRoomModel }) {
  const { players, rangeAdvantage, breakdownTarget, activeBucketWeights, rangeBreakdown, store } = model;
  return (
    <>
            {rangeBreakdown && breakdownTarget && (
              <Panel
                title={t('equity.breakdown.heading', {
                  who: breakdownTarget.isHero
                    ? t('equity.row.hero')
                    : t('equity.row.villain', {
                        index: Math.max(
                          1,
                          players.filter((p) => !p.isHero).findIndex((p) => p.id === breakdownTarget.id) + 1,
                        ),
                      }),
                })}
                tier={{ tier: 'exact', detail: t('tier.detail.knownCards') }}
              >
                <div className={styles.breakdownHeaderRow}>
                  <div className={styles.breakdownPresets}>
                    <ChipButton
                      selected={Object.keys(activeBucketWeights).length === 0}
                      onToggle={() => store.setRangeBreakdownFilter(breakdownTarget.id, null)}
                    >
                      {t('equity.breakdown.presetAll')}
                    </ChipButton>
                    <ChipButton
                      selected={
                        activeBucketWeights.air === 0 &&
                        activeBucketWeights.gutshot_overcards === 0
                      }
                      onToggle={() =>
                        store.setRangeBreakdownFilter(breakdownTarget.id, [
                          'sets_plus',
                          'two_pair',
                          'top_overpair',
                          'mid_weak_pair',
                          'combo_draw',
                          'flush_straight_draw',
                        ])
                      }
                    >
                      {t('equity.breakdown.presetPairsDraws')}
                    </ChipButton>
                    <ChipButton
                      selected={
                        activeBucketWeights.mid_weak_pair === 0 &&
                        activeBucketWeights.air === 0 &&
                        activeBucketWeights.sets_plus === undefined &&
                        activeBucketWeights.top_overpair === undefined
                      }
                      onToggle={() =>
                        store.setRangeBreakdownFilter(breakdownTarget.id, [
                          'sets_plus',
                          'two_pair',
                          'top_overpair',
                        ])
                      }
                    >
                      {t('equity.breakdown.presetTopPlus')}
                    </ChipButton>
                  </div>
                  <span className={styles.breakdownSummary}>
                    {(() => {
                      const keptWeight = rangeBreakdown.buckets.reduce(
                        (acc, b) => acc + b.weightedCombos * (activeBucketWeights[b.id] ?? 1),
                        0,
                      );
                      const keptPct =
                        rangeBreakdown.totalWeight > 0
                          ? Math.round((keptWeight / rangeBreakdown.totalWeight) * 1000) / 10
                          : 0;
                      return t('equity.breakdown.continuing', {
                        pct: formatNumber(keptPct),
                        combos: formatNumber(Math.round(keptWeight * 10) / 10),
                      });
                    })()}
                  </span>
                </div>
                <div className={styles.breakdownList}>
                  {rangeBreakdown.buckets.map((bucket) => {
                    const mult = activeBucketWeights[bucket.id] ?? 1;
                    const active = mult > 0;
                    const empty = bucket.comboCount === 0;
                    return (
                      <button
                        key={bucket.id}
                        type="button"
                        disabled={empty}
                        aria-pressed={active ? 'true' : 'false'}
                        className={cx(
                          styles.breakdownRow,
                          active && !empty && styles.breakdownRowActive,
                          empty && styles.breakdownRowEmpty,
                        )}
                        onClick={() =>
                          store.cycleRangeBreakdownBucketWeight(breakdownTarget.id, bucket.id)
                        }
                      >
                        <span className={styles.breakdownLabel}>
                          {t(`equity.breakdown.bucket.${bucket.id}` as never)}
                        </span>
                        <span className={styles.breakdownTrack} aria-hidden="true">
                          <span
                            className={styles.breakdownFill}
                            style={{ width: `${Math.min(100, Math.max(0, bucket.sharePct))}%` }}
                          />
                        </span>
                        <span className={styles.breakdownStats}>
                          <PokerNotation>{formatNumber(bucket.comboCount)}</PokerNotation>
                          {' · '}
                          <PokerNotation>{formatPercent(bucket.sharePct / 100, 1)}</PokerNotation>
                          {' · '}
                          <PokerNotation>{`${Math.round(mult * 100)}%`}</PokerNotation>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Panel>
            )}

            {rangeAdvantage && (
              <Panel
                title={t('equity.advantage.heading')}
                tier={{ tier: 'exact', detail: t('tier.detail.knownCards') }}
              >
                <FactTileRow>
                  <FactTile
                    label={t('equity.advantage.rangeEdge')}
                    value={rangeAdvantage.equityDeltaPct ?? 0}
                    decimals={1}
                    unit="%"
                    instant
                  />
                  <FactTile
                    label={t('equity.advantage.heroNuts')}
                    value={rangeAdvantage.heroNutPct}
                    decimals={1}
                    unit="%"
                    instant
                  />
                  <FactTile
                    label={t('equity.advantage.villainNuts')}
                    value={rangeAdvantage.villainNutPct}
                    decimals={1}
                    unit="%"
                    instant
                  />
                  <FactTile
                    label={t('equity.advantage.nutDelta')}
                    value={rangeAdvantage.nutDeltaPct}
                    decimals={1}
                    unit="%"
                    instant
                  />
                </FactTileRow>
                <div className={styles.advantageBars}>
                  <div className={styles.advantageBarRow}>
                    <span className={styles.breakdownLabel}>{t('equity.advantage.nuttedLabel')}</span>
                    <div className={styles.advantageTrack} aria-hidden="true">
                      <span
                        className={styles.advantageHeroFill}
                        style={{ width: `${Math.min(100, rangeAdvantage.heroNutPct)}%` }}
                      />
                    </div>
                    <span className={styles.breakdownStats}>
                      <PokerNotation>{`${formatNumber(rangeAdvantage.heroNutPct)}% vs ${formatNumber(rangeAdvantage.villainNutPct)}%`}</PokerNotation>
                    </span>
                  </div>
                  <div className={styles.advantageBarRow}>
                    <span className={styles.breakdownLabel}>{t('equity.advantage.strongLabel')}</span>
                    <div className={styles.advantageTrack} aria-hidden="true">
                      <span
                        className={styles.advantageVillainFill}
                        style={{ width: `${Math.min(100, rangeAdvantage.heroStrongPct)}%` }}
                      />
                    </div>
                    <span className={styles.breakdownStats}>
                      <PokerNotation>{`${formatNumber(rangeAdvantage.heroStrongPct)}% vs ${formatNumber(rangeAdvantage.villainStrongPct)}%`}</PokerNotation>
                    </span>
                  </div>
                </div>
                <p className={styles.mutedHint}>
                  {t(`equity.advantage.posture.${rangeAdvantage.posture}` as never)}
                </p>
              </Panel>
            )}
    </>
  );
}
