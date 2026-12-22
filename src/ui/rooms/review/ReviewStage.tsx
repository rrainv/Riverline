import { navigateTo } from '../../../domain/shellState';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Kbd } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import {
  FeltTable,
} from '../../kit/felt-table/FeltTable';
import {
  HistoryRail,
} from '../../kit/history-rail/HistoryRail';
import { Panel } from '../../kit/panel/Panel';
import { cx } from '../../kit/state';
import { formatAmount, formatStreetName, formatActionWord } from './reviewFormatters';
import styles from './ReviewRoom.module.css';
import { formatFrameLabel, renderMiniCard } from './reviewRoomFormat';

import { type ReviewedHand } from './reviewedHand';

/** The table, replay controls and the street timeline. */
export function ReviewStage({ model }: { model: ReviewedHand }) {
  const { store, onOpenInEquity, onDrillDecision, onPlayAgain, record, snap, frameIndex, frameMeta, pokerState, currentDecision, selectedDecisionIdx, evalData, allowCardMotion, shortcuts, unit, historyExpanded, setHistoryExpanded, equityOverlayOpen, setEquityOverlayOpen, retryEnabled, setRetryEnabled, opponentEye, setOpponentEye, historyGroups, activeMotion, feltSeats, feltBoard, showdownResultText, currentStreetSummary, currentPotText, hasAnyHiddenVillainNow, verdictGated, streetTimelineNodes, maxTimelinePotMilliBb, inflectionStreet, canSolveCurrentStreet, handleSolveCurrentStreet } = model;
  return (
    <>
        <div className={styles.stageCol}>
          {snap.decisions.length > 0 && (
            <div className={styles.decisionList} role="navigation" aria-label={t('review.decisions.heading')}>
              {snap.decisions.map((dec) => {
                const isSel = selectedDecisionIdx === dec.decisionIndex;
                const actWord = formatActionWord(dec.actionMeta.type);
                const amtText =
                  dec.actionMeta.amountMilliBb !== undefined &&
                  dec.actionMeta.type !== 'fold' &&
                  dec.actionMeta.type !== 'check'
                    ? ` ${formatAmount(dec.actionMeta.amountMilliBb / 1000, unit)}`
                    : '';
                const isSelectedMistake = isSel && !verdictGated && evalData.isMathMistake;
                const isSelectedVerifiedOk =
                  isSel && !verdictGated && evalData.tier !== 'unavailable' && !evalData.isMathMistake;
                return (
                  <button
                    key={dec.decisionIndex}
                    type="button"
                    className={cx(styles.decisionRow, isSel && styles.decisionRowActive)}
                    aria-current={isSel ? 'step' : undefined}
                    onClick={() => store.selectDecision(dec.decisionIndex)}
                  >
                    <span className={styles.decisionIndex}>{dec.decisionIndex + 1}</span>
                    <span className={styles.decisionText}>
                      <span className={styles.decisionAction}>
                        <PokerNotation>{`${actWord}${amtText}`}</PokerNotation>
                      </span>
                      <span className={styles.decisionMeta}>
                        {`${t('review.replay.decisionTab', { index: dec.decisionIndex + 1 })} · ${formatStreetName(dec.street)}`}
                      </span>
                    </span>
                    <span
                      className={cx(
                        styles.decisionDot,
                        isSelectedMistake
                          ? styles.decisionDotOver
                          : isSelectedVerifiedOk
                            ? styles.decisionDotOk
                            : styles.decisionDotNeutral,
                      )}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
          )}

          <Panel>
            <div className={styles.stageMetaBar}>
              <div className={styles.stageMetaStats}>
                <span>
                  {t('review.replay.frameCounter', {
                    current: formatNumber(frameIndex + 1),
                    total: formatNumber(snap.frames.length),
                  })}
                </span>
                <span className={styles.stageMetaDivider} aria-hidden="true" />
                <PokerNotation>
                  {currentStreetSummary && currentStreetSummary.spr !== null ? (
                    <PokerTerm term="spr">
                      {t('review.replay.potSpr', {
                        pot: currentPotText,
                        spr: formatNumber(currentStreetSummary.spr, {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        }),
                      })}
                    </PokerTerm>
                  ) : (
                    t('review.replay.potOnly', { pot: currentPotText })
                  )}
                </PokerNotation>
              </div>

              {canSolveCurrentStreet && (
                <div className={styles.solveBridgeSlot}>
                  <Button variant="secondary" onClick={handleSolveCurrentStreet}>
                    <svg
                      className={styles.solveBridgeIcon}
                      viewBox="0 0 16 16"
                      aria-hidden="true"
                    >
                      <path
                        d="M2.5 2.5h4.5v4.5H2.5zm6.5 0h4.5v4.5H9zm-6.5 6.5h4.5v4.5H2.5zm6.5 0h4.5v4.5H9z"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.4"
                        stroke-linejoin="round"
                      />
                    </svg>
                    {loc(
                      'Solve this street in DCFR',
                      'Решить этот стрит в DCFR',
                      'פתור רחוב זה ב-DCFR',
                    )}
                  </Button>
                </div>
              )}
            </div>

            <div className={styles.tableBox} data-tour="review-table">
              <FeltTable
                mode="hand"
                seats={feltSeats}
                activeSeatId={
                  pokerState.phase === 'betting'
                    ? (pokerState.actingPlayerId ?? undefined)
                    : undefined
                }
                pot={frameMeta.potMilliBb / 1000}
                potUnit={unit}
                board={feltBoard}
                showdownResult={showdownResultText}
                chipsToPotTrigger={allowCardMotion ? activeMotion.chipTrigger : 0}
                chipsToPotSeats={[...activeMotion.chipSeats]}
                ariaLabel={t('recorder.table.aria')}
              />
            </div>

            <nav
              className={styles.streetTimeline}
              aria-label={loc('Street timeline', 'Таймлайн стритов', 'ציר זמן לפי רחוב')}
              data-street-timeline="true"
            >
              {streetTimelineNodes.map((node) => {
                const isActive = frameMeta.street === node.street;
                const isInflection = node.available && inflectionStreet === node.street;
                const potRatio = node.available
                  ? Math.max(0.08, Math.min(1, node.endPotMilliBb / maxTimelinePotMilliBb))
                  : 0;
                return (
                  <button
                    key={node.street}
                    type="button"
                    disabled={!node.available}
                    aria-current={isActive ? 'step' : undefined}
                    className={cx(
                      styles.streetNode,
                      isActive && styles.streetNodeActive,
                      isInflection && styles.streetNodeInflection,
                    )}
                    onClick={() => {
                      const streetDecision = snap.decisions.find((d) => d.street === node.street);
                      if (streetDecision) {
                        store.selectDecision(streetDecision.decisionIndex);
                      } else {
                        store.selectStreet(node.street);
                      }
                    }}
                  >
                    <span className={styles.streetNodeTop}>
                      <span className={styles.streetNodeName}>
                        {formatStreetName(node.street)}
                      </span>
                      {isInflection && (
                        <span className={styles.streetInflectionPill}>
                          {loc('Key pot', 'Пик банка', 'קופה מכריעה')}
                        </span>
                      )}
                    </span>

                    <span className={styles.streetNodeCards} dir="ltr">
                      {!node.available ? (
                        <span className={styles.streetCardPlaceholder}>
                          {loc('Not reached', 'Не дошли', 'לא הגיע')}
                        </span>
                      ) : node.dealtCards.length > 0 ? (
                        node.dealtCards.map((c) => renderMiniCard(c))
                      ) : (
                        <span className={styles.streetCardPlaceholder}>
                          {loc('Hole cards', 'Карманные', 'קלפי יד')}
                        </span>
                      )}
                    </span>

                    <span className={styles.streetNodeFooter}>
                      <span className={styles.streetPotValue}>
                        {node.available ? (
                          <PokerNotation>
                            {formatAmount(node.endPotMilliBb / 1000, unit)}
                          </PokerNotation>
                        ) : (
                          '—'
                        )}
                      </span>
                      {node.available &&
                        node.street !== 'preflop' &&
                        node.potDeltaMilliBb > 0 && (
                          <span className={styles.streetPotDelta}>
                            <PokerNotation>
                              {`+${formatAmount(node.potDeltaMilliBb / 1000, unit)}`}
                            </PokerNotation>
                          </span>
                        )}
                    </span>

                    <span className={styles.streetPotMeter} aria-hidden="true">
                      <span
                        className={styles.streetPotMeterFill}
                        style={{ transform: `scaleX(${potRatio})` }}
                      />
                    </span>
                  </button>
                );
              })}
            </nav>

            <div className={styles.playbackBar}>
              <div className={styles.playbackGroup}>
                <ChipButton
                  selected={false}
                  disabled={frameIndex <= 0}
                  onToggle={() => store.stepFrame(-1)}
                >
                  {t('review.replay.stepBack')}
                </ChipButton>
                <ChipButton
                  selected={false}
                  disabled={frameIndex >= snap.frames.length - 1}
                  onToggle={() => store.stepFrame(1)}
                >
                  {t('review.replay.stepNext')}
                </ChipButton>
              </div>

              <div className={styles.playbackGroup}>
                <ChipButton
                  selected={opponentEye}
                  onToggle={() => setOpponentEye((prev) => !prev)}
                >
                  {t('review.actions.opponentEye')}
                </ChipButton>
                {historyGroups.length > 0 && (
                  <ChipButton
                    selected={historyExpanded}
                    onToggle={() => setHistoryExpanded((prev) => !prev)}
                  >
                    {t('recorder.history.heading')}
                  </ChipButton>
                )}
                <ChipButton
                  selected={equityOverlayOpen}
                  onToggle={() => setEquityOverlayOpen((prev) => !prev)}
                >
                  {t('equityOverlay.trigger')} <Kbd>{shortcuts.inlineEquity}</Kbd>
                </ChipButton>
                {currentDecision && (
                  <ChipButton
                    selected={retryEnabled}
                    onToggle={() => setRetryEnabled((prev) => !prev)}
                  >
                    {t('review.retry.toggle')}
                  </ChipButton>
                )}
              </div>
            </div>

            {hasAnyHiddenVillainNow && (
              <p className={styles.noticeBanner}>{t('review.replay.hiddenNotice')}</p>
            )}

            {opponentEye && (
              <p className={styles.noticeBanner}>
                {t('review.opponentEye.banner', {
                  position: record.payload.heroPositionLabel,
                  line:
                    snap.frames
                      .slice(0, frameIndex + 1)
                      .filter(
                        (f) =>
                          f.playerId === record.payload.heroPlayerId &&
                          f.actionSeq !== undefined,
                      )
                      .map((f) => `${formatStreetName(f.street)}: ${formatFrameLabel(f, unit)}`)
                      .join(' · ') || t('review.opponentEye.noActions'),
                })}
              </p>
            )}

            {historyExpanded && historyGroups.length > 0 && (
              <div className={styles.historyScroll}>
                <HistoryRail
                  groups={historyGroups}
                  currentRowId={`frame-${frameIndex}`}
                  onSelectRow={(rowId) => {
                    const idx = Number(rowId.replace('frame-', ''));
                    if (Number.isInteger(idx)) store.jumpToFrame(idx);
                  }}
                />
              </div>
            )}

            {(() => {
              const decisionBoard = currentDecision?.boardAtDecision ?? [];
              const heroCardsPair =
                record.payload.heroCards.length === 2
                  ? ([record.payload.heroCards[0]!, record.payload.heroCards[1]!] as const)
                  : null;
              const canOpenDecisionInEquity =
                Boolean(onOpenInEquity) &&
                heroCardsPair !== null &&
                [0, 3, 4, 5].includes(decisionBoard.length);
              const canDrillDecision = Boolean(onDrillDecision) && heroCardsPair !== null;
              if (!canOpenDecisionInEquity && !canDrillDecision && !heroCardsPair) return null;

              return (
                <div className={styles.decisionActions}>
                  {canDrillDecision && heroCardsPair && (
                    <Button
                      variant="primary"
                      onClick={() => {
                        onDrillDecision?.({
                          position:
                            currentDecision?.actionMeta.positionLabel ??
                            record.payload.heroPositionLabel,
                          heroCards: heroCardsPair,
                        });
                      }}
                    >
                      {t('review.actions.drillThis')}
                    </Button>
                  )}
                  {canOpenDecisionInEquity && heroCardsPair && (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        onOpenInEquity?.({
                          board: [...decisionBoard],
                          players: [
                            {
                              label:
                                currentDecision?.actionMeta.positionLabel ??
                                (record.payload.heroPositionLabel || t('recorder.table.heroLabel')),
                              rawInput: heroCardsPair.join(''),
                              isHero: true,
                            },
                            {
                              label:
                                evalData.villainPositionLabel ??
                                t('equity.row.villain', { index: 1 }),
                              rawInput:
                                evalData.villainRevealedCards?.join('') ||
                                evalData.villainRangeSpec?.canonical ||
                                'any',
                              isHero: false,
                            },
                            ...(evalData.additionalVillains ?? []).map((v) => ({
                              label: v.positionLabel,
                              rawInput: v.revealedCards?.join('') || 'any',
                              isHero: false,
                            })),
                          ],
                          potBeforeBetBb: currentDecision
                            ? currentDecision.potBeforeDecisionMilliBb / 1000
                            : undefined,
                          betToCallBb:
                            currentDecision && currentDecision.facingBet
                              ? currentDecision.callEconomics.callCommitmentMilliBb / 1000
                              : undefined,
                          remainingStackBb: (() => {
                            const heroAtState = pokerState.players.find(
                              (p) => p.playerId === record.payload.heroPlayerId,
                            );
                            if (!heroAtState) return undefined;
                            const callExtra =
                              currentDecision && currentDecision.facingBet
                                ? currentDecision.callEconomics.callCommitmentMilliBb
                                : 0;
                            return (heroAtState.currentStackMilliBb + callExtra) / 1000;
                          })(),
                        });
                      }}
                    >
                      {t('review.actions.openInEquity')}
                    </Button>
                  )}
                  {heroCardsPair && (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const potBb = currentDecision
                          ? Math.max(1, currentDecision.potBeforeDecisionMilliBb / 1000)
                          : 7.5;
                        const heroAtState = pokerState.players.find(
                          (p) => p.playerId === record.payload.heroPlayerId,
                        );
                        const stackBb = heroAtState
                          ? Math.max(4, heroAtState.currentStackMilliBb / 1000)
                          : record.payload.startingStackBb;
                        const posLabel =
                          currentDecision?.actionMeta.positionLabel ??
                          record.payload.heroPositionLabel;
                        void import('../../../domain/training').then((m) => {
                          m.queueSandboxSpot({
                            heroCards: heroCardsPair,
                            board: [...decisionBoard],
                            potBb,
                            stackBb,
                            position: posLabel,
                          });
                          m.getSharedTrainingStore().setActiveView('sandbox');
                          navigateTo('training');
                        });
                      }}
                    >
                      {t('training.sandbox.openFromBridge')}
                    </Button>
                  )}
                  {onPlayAgain && (
                    <Button variant="secondary" onClick={() => onPlayAgain()}>
                      {t('review.actions.playAgainBtn')}
                    </Button>
                  )}
                </div>
              );
            })()}
          </Panel>
        </div>
    </>
  );
}
