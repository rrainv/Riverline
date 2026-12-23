import {
  computeBetSizingEvRows,
} from '../../../domain/equity';
import { type HandCategory } from '../../../engine-api';
import { formatNumber, formatPercent, loc, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Chip } from '../../kit/chip/Chip';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import { Panel } from '../../kit/panel/Panel';
import { Stepper } from '../../kit/stepper/Stepper';
import {
  formatCardGlyph,
  formatCategoryLabel,
} from './equityFormatters';
import { RunoutExplorerPanel } from './RunoutExplorerPanel';
import { cx } from '../../kit/state';
import styles from './EquityRoom.module.css';
import { type EquityRoomModel } from './equityRoomModel';

/** Price and EV, runouts and outs for the current board. */
export function EquityInspector({ model }: { model: EquityRoomModel }) {
  const { effBoard, runoutSnap, equitySnap, potBeforeBetBb, betToCallBb, remainingStackBb, setPotBeforeBetBb, setBetToCallBb, setRemainingStackBb, heroComputed, heroEquityPct, effectiveCallBb, callFacts, mdfPct, priceComparison, blockerFacts, outsAnalysis, topBottomRunouts, equityHistogram, nonZeroRiverCategories, inspectorTab, setInspectorTab, impliedExtraBb, setImpliedExtraBb, foldEquityPct, setFoldEquityPct, store } = model;
  return (
    <>
          <div className={styles.column}>
            <div className={styles.kpiStrip} role="group" aria-label={loc('What to show', 'Что показать', 'מה להציג')}>
              <button
                type="button"
                aria-pressed={inspectorTab === 'runouts'}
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
                aria-pressed={inspectorTab === 'price_ev'}
                className={cx(styles.kpiTile, inspectorTab === 'price_ev' && styles.kpiTileActive)}
                onClick={() => setInspectorTab('price_ev')}
              >
                <span className={styles.kpiLabel}>{loc('Pot Price & EV', 'Цена банка и EV', 'מחיר קופה ו-EV')}</span>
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
                aria-pressed={inspectorTab === 'outs'}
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
                aria-pressed={inspectorTab === 'odds'}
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

            {inspectorTab === 'odds' && (
              <Panel title={t('equity.riverDist.heading')}>
                {nonZeroRiverCategories.length === 0 ? (
                  <p className={styles.mutedHint}>{t('equity.method.incompleteBoard')}</p>
                ) : (
                  <div className={styles.distList}>
                    {nonZeroRiverCategories.map((item) => (
                      <div key={item.category} className={styles.distRow}>
                        <span className={styles.distLabel}>{formatCategoryLabel(item.category)}</span>
                        <div className={styles.distTrack} aria-hidden="true">
                          <div
                            className={styles.distFill}
                            style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, item.share))})` }}
                          />
                        </div>
                        <span className={styles.distPct}>
                          <PokerNotation>{formatPercent(item.share, 1)}</PokerNotation>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Panel>
            )}

            {inspectorTab === 'price_ev' && (
              <>
                <Panel
                  title={<PokerTerm term="pot_odds">{t('equity.callStrip.heading')}</PokerTerm>}
                  tier={
                    equitySnap.status === 'ready' && heroComputed
                      ? { tier: 'estimated', detail: t('equity.callStrip.estimatedEvNote') }
                      : { tier: 'exact', detail: t('tier.detail.priceOnly') }
                  }
            >
              <div className={styles.callStripControls}>
                <Stepper
                  label={t('equity.callStrip.potLabel')}
                  ariaLabel={t('equity.callStrip.potLabel')}
                  value={potBeforeBetBb}
                  onChange={setPotBeforeBetBb}
                  min={1}
                  max={500}
                  step={1}
                  unit="bb"
                />
                <Stepper
                  label={t('equity.callStrip.betLabel')}
                  ariaLabel={t('equity.callStrip.betLabel')}
                  value={betToCallBb}
                  onChange={setBetToCallBb}
                  min={0.5}
                  max={500}
                  step={0.5}
                  unit="bb"
                />
                <Stepper
                  label={t('equity.callStrip.stackLabel')}
                  ariaLabel={t('equity.callStrip.stackLabel')}
                  value={remainingStackBb}
                  onChange={setRemainingStackBb}
                  min={1}
                  max={500}
                  step={5}
                  unit="bb"
                />
                <Stepper
                  label={t('equity.callStrip.impliedLabel')}
                  ariaLabel={t('equity.callStrip.impliedLabel')}
                  value={impliedExtraBb}
                  onChange={setImpliedExtraBb}
                  min={0}
                  max={300}
                  step={5}
                  unit="bb"
                />
                <Stepper
                  label={t('equity.callStrip.foldEquityLabel')}
                  ariaLabel={t('equity.callStrip.foldEquityLabel')}
                  value={foldEquityPct}
                  onChange={setFoldEquityPct}
                  min={0}
                  max={95}
                  step={5}
                  unit="%"
                />
              </div>

              <FactTileRow>
                <FactTile
                  label={t('equity.callStrip.requiredEquity')}
                  value={callFacts ? callFacts.callerPotOddsPercent : null}
                  decimals={1}
                  unit="%"
                  derivation={
                    effectiveCallBb > 0
                      ? `${effectiveCallBb} / (${potBeforeBetBb} + ${effectiveCallBb} + ${effectiveCallBb}) = ${callFacts ? callFacts.callerPotOddsPercent.toFixed(1) : '?'}%`
                      : undefined
                  }
                  instant
                />
                <FactTile
                  label={t('equity.callStrip.sprAfterCall')}
                  value={callFacts ? callFacts.spr : null}
                  decimals={2}
                  derivation={
                    callFacts && remainingStackBb >= effectiveCallBb
                      ? `(${Math.max(0, remainingStackBb - effectiveCallBb).toFixed(1)} behind) / (${(potBeforeBetBb + 2 * effectiveCallBb).toFixed(1)} pot)`
                      : undefined
                  }
                  instant
                />
                <FactTile
                  label={t('equity.callStrip.mdf')}
                  value={mdfPct}
                  decimals={1}
                  unit="%"
                  derivation={
                    effectiveCallBb > 0 && mdfPct !== null
                      ? `${potBeforeBetBb} / (${potBeforeBetBb} + ${effectiveCallBb}) = ${mdfPct.toFixed(1)}%`
                      : undefined
                  }
                  instant
                />
                <FactTile
                  label={t('equity.callStrip.breakevenFe')}
                  value={
                    effectiveCallBb > 0
                      ? (effectiveCallBb / (potBeforeBetBb + effectiveCallBb)) * 100
                      : null
                  }
                  decimals={1}
                  unit="%"
                  derivation={
                    effectiveCallBb > 0
                      ? `${effectiveCallBb} / (${potBeforeBetBb} + ${effectiveCallBb}) = ${((effectiveCallBb / (potBeforeBetBb + effectiveCallBb)) * 100).toFixed(1)}%`
                      : undefined
                  }
                  instant
                />
              </FactTileRow>

              {foldEquityPct > 0 && equitySnap.status === 'ready' && heroComputed && effectiveCallBb > 0 && (() => {
                const fe = foldEquityPct / 100;
                const callPot = potBeforeBetBb + effectiveCallBb * 2;
                const jamEvBb =
                  fe * potBeforeBetBb +
                  (1 - fe) * ((heroEquityPct / 100) * callPot - effectiveCallBb);
                const roundedEv = Math.round(jamEvBb * 10) / 10;
                return (
                  <p className={roundedEv >= 0 ? styles.callVerdictClears : styles.callVerdictBelow}>
                    {tNodes('equity.callStrip.jamEvLine', {
                      fe: <PokerNotation>{`${formatNumber(foldEquityPct)}%`}</PokerNotation>,
                      ev: (
                        <PokerNotation>{`${roundedEv > 0 ? '+' : ''}${formatNumber(roundedEv, {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        })} bb`}</PokerNotation>
                      ),
                    })}
                  </p>
                );
              })()}

              {equitySnap.status === 'ready' && heroComputed && (() => {
                const evRows = computeBetSizingEvRows({
                  potBb: potBeforeBetBb,
                  remainingStackBb,
                  foldEquityPct,
                  heroEquityPct,
                });
                if (evRows.length === 0) return null;
                return (
                  <div className={styles.blockerClassesGroup}>
                    <span className={styles.blockerSubheading}>
                      {t('equity.callStrip.sizingMatrixHeading')}
                    </span>
                    <div className={styles.blockerChipRow}>
                      {evRows.map((row) => {
                        const rowLabel = row.id === 'allin' ? t('training.duel.allIn') : row.label;
                        return (
                          <Chip key={row.id}>
                            <PokerNotation>
                              {`${rowLabel} (${row.betBb}bb) · ${t('equity.callStrip.reqFeShort')} ${formatNumber(row.requiredFeWithEquityPct)}% · ${row.netEvBb > 0 ? '+' : ''}${formatNumber(row.netEvBb, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}bb`}
                            </PokerNotation>
                          </Chip>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {equitySnap.status === 'ready' && heroComputed && callFacts && priceComparison && (
                <p
                  className={
                    priceComparison.behindRequiredPrice
                      ? styles.callVerdictBelow
                      : styles.callVerdictClears
                  }
                >
                  {tNodes(
                    priceComparison.behindRequiredPrice
                      ? 'equity.callStrip.belowPrice'
                      : 'equity.callStrip.clearsPrice',
                    {
                      hero: <PokerNotation>{formatPercent(heroEquityPct / 100, 1)}</PokerNotation>,
                      needed: (
                        <PokerNotation>
                          {formatPercent(callFacts.callerPotOddsPercent / 100, 1)}
                        </PokerNotation>
                      ),
                    },
                  )}
                </p>
              )}

              {impliedExtraBb > 0 && callFacts && effectiveCallBb > 0 && (
                <p className={styles.mutedHint}>
                  {tNodes('equity.callStrip.impliedAssumption', {
                    extra: <PokerNotation>{formatNumber(impliedExtraBb)}</PokerNotation>,
                    needed: (
                      <PokerNotation>
                        {formatPercent(
                          effectiveCallBb /
                            (potBeforeBetBb + effectiveCallBb * 2 + impliedExtraBb),
                          1,
                        )}
                      </PokerNotation>
                    ),
                  })}
                </p>
              )}
            </Panel>

            {blockerFacts && (
              <Panel
                title={t('equity.blockers.heading')}
                tier={{ tier: 'exact', detail: t('tier.detail.knownCards') }}
              >
                <div className={styles.blockerBody}>
                  <p className={styles.blockerSummary}>
                    {tNodes('equity.blockers.summary', {
                      removed: (
                        <PokerNotation>{blockerFacts.heroRemovedKnownComboCount}</PokerNotation>
                      ),
                      before: (
                        <PokerNotation>
                          {blockerFacts.physicalEligibleComboCountBeforeHero}
                        </PokerNotation>
                      ),
                      after: (
                        <PokerNotation>
                          {blockerFacts.physicalEligibleComboCountAfterHero}
                        </PokerNotation>
                      ),
                    })}
                  </p>
                  <div className={styles.blockerChipRow}>
                    {blockerFacts.perHeroCard.map((c) => (
                      <Chip key={c.card}>
                        {tNodes('equity.blockers.cardImpact', {
                          card: <PokerNotation>{formatCardGlyph(c.card)}</PokerNotation>,
                          count: <PokerNotation>{c.directKnownComboCount}</PokerNotation>,
                        })}
                      </Chip>
                    ))}
                  </div>
                  {blockerFacts.mostAffectedClasses.length > 0 && (
                    <div className={styles.blockerClassesGroup}>
                      <span className={styles.blockerSubheading}>
                        {t('equity.blockers.topClasses')}
                      </span>
                      <div className={styles.blockerChipRow}>
                        {blockerFacts.mostAffectedClasses.slice(0, 6).map((cls) => (
                          <Chip key={cls.handClass}>
                            <PokerNotation>
                              {cls.handClass} (-{cls.removedKnownComboCount})
                            </PokerNotation>
                          </Chip>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </Panel>
            )}
              </>
            )}

            {inspectorTab === 'runouts' && (
              <>
                <RunoutExplorerPanel store={store} />
                {equityHistogram && (
                  <Panel
                    title={t('equity.histogram.heading')}
                    tier={{
                      tier: equityHistogram.exact ? 'exact' : 'estimated',
                      detail: t('equity.histogram.combosCount', {
                        count: formatNumber(equityHistogram.totalCombos),
                      }),
                    }}
                  >
                    <p className={styles.mutedHint}>
                      {t('equity.histogram.summary', {
                        crushing: formatNumber(equityHistogram.crushingPct, {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        }),
                        flipped: formatNumber(equityHistogram.flippedPct, {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        }),
                        behind: formatNumber(equityHistogram.behindPct, {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        }),
                      })}
                    </p>
                    <div className={styles.histogramGrid}>
                      {equityHistogram.buckets.map((bucket) => (
                        <div key={bucket.id} className={styles.histogramBucket}>
                          <span className={styles.histogramPct}>
                            <PokerNotation>{`${formatNumber(bucket.sharePct, {
                              minimumFractionDigits: 0,
                              maximumFractionDigits: 0,
                            })}%`}</PokerNotation>
                          </span>
                          <span className={styles.histogramLabel}>
                            <PokerNotation>{bucket.label}</PokerNotation>
                          </span>
                        </div>
                      ))}
                    </div>
                  </Panel>
                )}
              </>
            )}

            {inspectorTab === 'outs' && outsAnalysis && (
              <Panel
                title={<PokerTerm term="clean_outs">{t('equity.outs.heading')}</PokerTerm>}
                tier={
                  outsAnalysis.exactMatchupAvailable
                    ? { tier: 'exact', detail: t('equity.outs.exactDetail') }
                    : {
                        tier: outsAnalysis.rangeDomination ? 'estimated' : 'exact',
                        detail: t('tier.detail.knownCards'),
                      }
                }
              >
                <div className={styles.outsHeaderRow}>
                  {outsAnalysis.heroCategory && (
                    <Chip>{formatCategoryLabel(outsAnalysis.heroCategory)}</Chip>
                  )}
                  {outsAnalysis.standing && (
                    <Chip>
                      {t(`equity.outs.standing.${outsAnalysis.standing}` as never)}
                    </Chip>
                  )}
                  {outsAnalysis.structuralDraws.nutFlushDraw && (
                    <Chip>{t('equity.outs.nutFlushDraw')}</Chip>
                  )}
                  {outsAnalysis.bestFiveCards.length === 5 && (
                    <span className={styles.mutedHint}>
                      <PokerNotation>
                        {outsAnalysis.bestFiveCards.map(formatCardGlyph).join(' ')}
                      </PokerNotation>
                    </span>
                  )}
                </div>

                {outsAnalysis.exactMatchupAvailable && outsAnalysis.winningOuts ? (
                  <FactTileRow>
                    <FactTile
                      label={t('equity.outs.cleanWins')}
                      value={outsAnalysis.winningOuts.count}
                      decimals={0}
                      instant
                    />
                    <FactTile
                      label={t('equity.outs.dominated')}
                      value={outsAnalysis.dominatedOuts?.count ?? 0}
                      decimals={0}
                      instant
                    />
                    <FactTile
                      label={t('equity.outs.counterfeit')}
                      value={outsAnalysis.counterfeitOuts?.count ?? 0}
                      decimals={0}
                      instant
                    />
                    <FactTile
                      label={
                        outsAnalysis.street === 'flop'
                          ? t('equity.outs.byRiverPct')
                          : t('equity.outs.nextCardPct')
                      }
                      value={
                        outsAnalysis.street === 'flop'
                          ? outsAnalysis.winningOuts.byRiverPct
                          : outsAnalysis.winningOuts.turnPct
                      }
                      decimals={1}
                      unit="%"
                      instant
                    />
                  </FactTileRow>
                ) : (
                  <FactTileRow>
                    <FactTile
                      label={t('equity.outs.uniqueDraws')}
                      value={outsAnalysis.structuralDraws.uniqueCount}
                      decimals={0}
                      instant
                    />
                    <FactTile
                      label={t('equity.outs.flushOuts')}
                      value={outsAnalysis.structuralDraws.flushCount}
                      decimals={0}
                      instant
                    />
                    <FactTile
                      label={t('equity.outs.straightOuts')}
                      value={outsAnalysis.structuralDraws.straightCount}
                      decimals={0}
                      instant
                    />
                    <FactTile
                      label={
                        outsAnalysis.street === 'flop'
                          ? t('equity.outs.byRiverPct')
                          : t('equity.outs.nextCardPct')
                      }
                      value={
                        outsAnalysis.street === 'flop'
                          ? outsAnalysis.structuralDraws.uniqueByRiverPct
                          : outsAnalysis.structuralDraws.uniqueTurnPct
                      }
                      decimals={1}
                      unit="%"
                      instant
                    />
                  </FactTileRow>
                )}

                {outsAnalysis.exactMatchupAvailable && outsAnalysis.winningOuts && outsAnalysis.winningOuts.count > 0 && (
                  <div className={styles.blockerClassesGroup}>
                    <span className={styles.blockerSubheading}>
                      {t('equity.outs.winningCardsLabel', {
                        count: formatNumber(outsAnalysis.winningOuts.count),
                        turnPct: formatNumber(outsAnalysis.winningOuts.turnPct),
                      })}
                    </span>
                    <div className={styles.blockerChipRow}>
                      {outsAnalysis.winningOuts.groups.map((grp) => (
                        <Chip key={grp.category}>
                          <PokerNotation>
                            {`${formatCategoryLabel(grp.category as HandCategory)} (${grp.count}): ${grp.cards.slice(0, 6).map(formatCardGlyph).join(' ')}${grp.cards.length > 6 ? ' +' : ''}`}
                          </PokerNotation>
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}

                {outsAnalysis.exactMatchupAvailable && outsAnalysis.dominatedOuts && outsAnalysis.dominatedOuts.count > 0 && (
                  <div className={styles.blockerClassesGroup}>
                    <span className={styles.outsWarnLabel}>
                      {t('equity.outs.dominatedWarn', {
                        count: formatNumber(outsAnalysis.dominatedOuts.count),
                      })}
                    </span>
                    <div className={styles.blockerChipRow}>
                      {outsAnalysis.dominatedOuts.cards.slice(0, 12).map((c) => (
                        <Chip key={c}>
                          <PokerNotation>{formatCardGlyph(c)}</PokerNotation>
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}

                {outsAnalysis.exactMatchupAvailable &&
                  ((outsAnalysis.counterfeitOuts && outsAnalysis.counterfeitOuts.count > 0) ||
                    (outsAnalysis.villainCatchUpOuts && outsAnalysis.villainCatchUpOuts.count > 0)) && (
                    <div className={styles.blockerClassesGroup}>
                      <span className={styles.outsWarnLabel}>
                        {t('equity.outs.scareSummary', {
                          catchUp: formatNumber(outsAnalysis.villainCatchUpOuts?.count ?? 0),
                          counterfeit: formatNumber(outsAnalysis.counterfeitOuts?.count ?? 0),
                        })}
                      </span>
                      <div className={styles.blockerChipRow}>
                        {(outsAnalysis.counterfeitOuts?.cards.length
                          ? outsAnalysis.counterfeitOuts.cards
                          : outsAnalysis.villainCatchUpOuts?.cards ?? []
                        )
                          .slice(0, 12)
                          .map((c) => (
                            <Chip key={c}>
                              <PokerNotation>{formatCardGlyph(c)}</PokerNotation>
                            </Chip>
                          ))}
                      </div>
                    </div>
                  )}

                {!outsAnalysis.exactMatchupAvailable &&
                  (outsAnalysis.structuralDraws.uniqueCount > 0 ||
                    outsAnalysis.structuralDraws.overcardCount > 0) && (
                    <div className={styles.blockerClassesGroup}>
                      <span className={styles.blockerSubheading}>
                        {t('equity.outs.structuralSummary', {
                          unique: formatNumber(outsAnalysis.structuralDraws.uniqueCount),
                          overlaps: formatNumber(outsAnalysis.structuralDraws.overlapCount),
                          overcards: formatNumber(outsAnalysis.structuralDraws.overcardCount),
                        })}
                      </span>
                      {outsAnalysis.structuralDraws.uniqueCards.length > 0 && (
                        <div className={styles.blockerChipRow}>
                          {outsAnalysis.structuralDraws.uniqueCards.slice(0, 14).map((c) => (
                            <Chip key={c}>
                              <PokerNotation>{formatCardGlyph(c)}</PokerNotation>
                            </Chip>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                {outsAnalysis.rangeDomination && (
                  <div className={styles.blockerClassesGroup}>
                    <span className={styles.blockerSubheading}>{t('equity.outs.rangeThreatHeading')}</span>
                    <div className={styles.blockerChipRow}>
                      {outsAnalysis.rangeDomination.flushDominationPct !== null && (
                        <Chip>
                          {t('equity.outs.flushDominatedChip', {
                            pct: formatNumber(outsAnalysis.rangeDomination.flushDominationPct),
                            combos: formatNumber(outsAnalysis.rangeDomination.dominatingFlushCombos),
                          })}
                        </Chip>
                      )}
                      <Chip>
                        {t('equity.outs.villainAheadChip', {
                          pct: formatNumber(outsAnalysis.rangeDomination.villainAheadSetsTwoPairPct),
                        })}
                      </Chip>
                      <Chip>
                        {t('equity.outs.boardPairChip', {
                          count: formatNumber(outsAnalysis.rangeDomination.boardPairThreatCount),
                        })}
                      </Chip>
                      {outsAnalysis.rangeDomination.flushCompleteThreatCount > 0 && (
                        <Chip>
                          {t('equity.outs.flushThreatChip', {
                            count: formatNumber(outsAnalysis.rangeDomination.flushCompleteThreatCount),
                          })}
                        </Chip>
                      )}
                    </div>
                  </div>
                )}

                {topBottomRunouts && (
                  <div className={styles.blockerClassesGroup}>
                    <span className={styles.blockerSubheading}>{t('equity.outs.actionCardsHeading')}</span>
                    <div className={styles.outsActionCardsRow}>
                      <div className={styles.blockerChipRow}>
                        <span className={styles.mutedHint}>{t('equity.outs.bestTurnsLabel')}</span>
                        {topBottomRunouts.best.map((r) => (
                          <Chip key={`best-${r.cards[0]}`}>
                            <PokerNotation>
                              {`${formatCardGlyph(r.cards[0]!)} ${formatNumber((r.equity ?? 0) * 100, { maximumFractionDigits: 1 })}%`}
                            </PokerNotation>
                          </Chip>
                        ))}
                      </div>
                      <div className={styles.blockerChipRow}>
                        <span className={styles.mutedHint}>{t('equity.outs.worstTurnsLabel')}</span>
                        {topBottomRunouts.worst.map((r) => (
                          <Chip key={`worst-${r.cards[0]}`}>
                            <PokerNotation>
                              {`${formatCardGlyph(r.cards[0]!)} ${formatNumber((r.equity ?? 0) * 100, { maximumFractionDigits: 1 })}%`}
                            </PokerNotation>
                          </Chip>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </Panel>
            )}
          </div>
    </>
  );
}
