import { formatNumber, formatPercent, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { ChipButton } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { Panel } from '../../kit/panel/Panel';
import { cx } from '../../kit/state';
import {
  formatCategoryLabel,
} from './equityFormatters';
import styles from './EquityRoom.module.css';
import { type EquityRoomModel } from './equityRoomModel';

/** Quick figures, range breakdown and range advantage. */
export function EquityRangeInsights({ model }: { model: EquityRoomModel }) {
  const { effBoard, players, runoutSnap, callFacts, outsAnalysis, rangeAdvantage, breakdownTarget, activeBucketWeights, rangeBreakdown, nonZeroRiverCategories, inspectorTab, setInspectorTab, store } = model;
  return (
    <>
            <div className={styles.kpiStrip} role="group" aria-label={loc('What to show', 'Что показать', 'מה להציג')}>
              <button
                type="button"
                className={cx(styles.kpiTile, inspectorTab === 'runouts' && styles.kpiTileActive)}
                onClick={() => setInspectorTab('runouts')}
              >
                <span className={styles.kpiLabel}>{loc('Runouts', 'Ранауты', 'ראנאאוטים')}</span>
                <span className={styles.kpiValue}>
                  <PokerNotation>
                    {effBoard.length >= 3
                      ? `${Object.keys(runoutSnap.rowsByCard).length} ${loc('cards', 'карт', 'קלפים')}`
                      : loc('Preflop', 'Префлоп', 'פריפלופ')}
                  </PokerNotation>
                </span>
                <span className={styles.kpiSub}>
                  {effBoard.length >= 3
                    ? loc('Next-card matrix', 'Матрица карт', 'מטריצת הקלף הבא')
                    : loc('Deal flop to explore', 'Сдайте флоп', 'חלק פלופ לבדיקה')}
                </span>
              </button>

              <button
                type="button"
                className={cx(styles.kpiTile, inspectorTab === 'price_ev' && styles.kpiTileActive)}
                onClick={() => setInspectorTab('price_ev')}
              >
                <span className={styles.kpiLabel}>{loc('Pot Price', 'Цена банка', 'מחיר קופה')}</span>
                <span className={styles.kpiValue}>
                  <PokerNotation>
                    {callFacts ? `${loc('Need', 'Нужно', 'נדרש')} ${callFacts.callerPotOddsPercent.toFixed(1)}%` : '-'}
                  </PokerNotation>
                </span>
                <span className={styles.kpiSub}>
                  {callFacts
                    ? `SPR ${callFacts.spr.toFixed(1)} · ${loc('Call EV', 'EV колла', 'EV השוואה')}`
                    : loc('Price & blockers', 'Цена и блокеры', 'מחיר ובלוקרים')}
                </span>
              </button>

              <button
                type="button"
                className={cx(styles.kpiTile, inspectorTab === 'outs' && styles.kpiTileActive)}
                onClick={() => setInspectorTab('outs')}
              >
                <span className={styles.kpiLabel}>{loc('Clean Outs', 'Чистые ауты', 'אאוטים נקיים')}</span>
                <span className={styles.kpiValue}>
                  <PokerNotation>
                    {outsAnalysis?.winningOuts ? `${outsAnalysis.winningOuts.count} ${loc('outs', 'аутов', 'אאוטים')}` : '-'}
                  </PokerNotation>
                </span>
                <span className={styles.kpiSub}>
                  {(() => {
                    const pct = outsAnalysis?.winningOuts
                      ? outsAnalysis.street === 'flop'
                        ? outsAnalysis.winningOuts.byRiverPct
                        : outsAnalysis.winningOuts.turnPct
                      : null;
                    return pct !== null
                      ? loc(
                          `${pct.toFixed(1)}% if every out wins`,
                          `${pct.toFixed(1)}% если каждый аут выигрывает`,
                          `${pct.toFixed(1)}% אם כל אאוט מנצח`,
                        )
                      : loc('Traps & threats', 'Ловушки и угрозы', 'מלכודות ואיומים');
                  })()}
                </span>
              </button>

              <button
                type="button"
                className={cx(styles.kpiTile, inspectorTab === 'odds' && styles.kpiTileActive)}
                onClick={() => setInspectorTab('odds')}
              >
                <span className={styles.kpiLabel}>{loc('River Odds', 'Шансы к риверу', 'סיכויי ריבר')}</span>
                <span className={styles.kpiValue}>
                  <PokerNotation>
                    {nonZeroRiverCategories[0]
                      ? `${formatPercent(nonZeroRiverCategories[0].share, 1)}`
                      : '-'}
                  </PokerNotation>
                </span>
                <span className={styles.kpiSub}>
                  {nonZeroRiverCategories[0]
                    ? formatCategoryLabel(nonZeroRiverCategories[0].category)
                    : loc('Hand distribution', 'Распределение рук', 'התפלגות ידיים')}
                </span>
              </button>
            </div>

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
