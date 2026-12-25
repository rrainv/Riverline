import { useState } from 'preact/hooks';
import {
  handClassOfCards,
  realizeHandStory,
  type HandStoryFacts,
} from '../../../engine-api';
import {
  langSignal,
} from '../../../domain/appearance';
import { allVillainProfilesSignal } from '../../../domain/profiles/villainProfiles';
import { StreetBaselineSection } from './StreetBaselineSection';
import { MultiwayBaselineSection } from './MultiwayBaselineSection';
import { PreflopBaselineSection } from './PreflopBaselineSection';
import { loc, t, tNodes } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { AskTeacherMenu } from '../../kit/explanation-card/AskTeacherMenu';
import { Button } from '../../kit/button/Button';
import { TierBadge } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { EquityList, EquityRow } from '../../kit/equity-row/EquityRow';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import { TextField } from '../../kit/input/TextField';
import { TeacherCallout } from '../../kit/lamp/Lamp';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { formatAmount, formatSignedAmount, formatStreetName, formatActionWord } from './reviewFormatters';
import { WhatIfShareTab } from './WhatIfShareTab';
import styles from './ReviewRoom.module.css';
import { HAND_TAGS, THINKING_REASONS } from './reviewRoomFormat';

import { type ReviewedHand } from './reviewedHand';

/** The verdict, what-if and notes for the selected decision. */
export function ReviewInspector({ model }: { model: ReviewedHand }) {
  const { store, record, snap, frameIndex, frameMeta, pokerState, currentDecision, counterfactualMode, evalData, luck, activeNote, unit, inspectorTab, setInspectorTab, selectedPresetProfileId, setSelectedPresetProfileId, revealHindsightCards, setRevealHindsightCards, setTypesByHand, retryEnabled, setRetryChoiceByKey, curRevealedIds, isSettledNow, decisionTier, counterfactualOptions, rangeLabelText, neededPctText, decisionKey, preflopVerdict, runStreetBaseline, resolveGhostBranch, multiwaySpot, showMultiway, typesReplaceRange, cancelStreetBaselineRun, flopBaselineState, retryChoice, retryMasked, explained, verdictGated, teacherQuiet, easyMissed, visibleVillainCards, villainRangeLabel, villainBetSince, coachHeading, coachText, coachMood, luckTier, priorInvestedBb, decompScaleMax, notesCount } = model;
  const [showStory, setShowStory] = useState(false);
  const [showProfiles, setShowProfiles] = useState(selectedPresetProfileId !== null);
  return (
    <>
        <div className={styles.inspectorCol}>
          <Panel
            label={t('review.decision.heading', {
              index: currentDecision ? currentDecision.decisionIndex + 1 : 1,
              street: formatStreetName(currentDecision?.street ?? frameMeta.street),
            })}
            loading={evalData.isLoading}
            tier={decisionTier}
          >
            <div className={styles.inspectorHeader}>
              <SegmentedControl<'verdict' | 'whatif' | 'notes'>
                ariaLabel={loc('Review inspector', 'Инспектор разбора', 'מפקח סקירה')}
                options={[
                  { value: 'verdict', label: loc('Verdict & EV', 'Вердикт и EV', 'פסק דין ו-EV') },
                  { value: 'whatif', label: loc('What if & Share', 'Что если и код', 'מה אם ושיתוף') },
                  {
                    value: 'notes',
                    label:
                      notesCount > 0
                        ? `${loc('Notes', 'Заметки', 'הערות')} (${notesCount})`
                        : loc('Notes', 'Заметки', 'הערות'),
                  },
                ]}
                value={inspectorTab}
                onChange={(v) => setInspectorTab(v)}
              />
            </div>

            {inspectorTab === 'verdict' && (
              <div className={styles.inspectorBody}>
                {currentDecision && (
                  <p className={styles.priceLine}>
                    {currentDecision.facingBet && currentDecision.requiredEquityPct !== null ? (
                      tNodes('review.decision.priceLine', {
                        call: (
                          <PokerNotation>
                            {formatAmount(
                              currentDecision.callEconomics.callCommitmentMilliBb / 1000,
                              unit,
                            )}
                          </PokerNotation>
                        ),
                        potAfter: (
                          <PokerNotation>
                            {formatAmount(
                              currentDecision.callEconomics.actorContestablePotAfterCallMilliBb /
                                1000,
                              unit,
                            )}
                          </PokerNotation>
                        ),
                        needed: <PokerNotation>{neededPctText}</PokerNotation>,
                      })
                    ) : (
                      tNodes('review.decision.openPriceLine', {
                        action: formatActionWord(currentDecision.actionMeta.type),
                        street: formatStreetName(currentDecision.street),
                        pot: (
                          <PokerNotation>
                            {formatAmount(currentDecision.potBeforeDecisionMilliBb / 1000, unit)}
                          </PokerNotation>
                        ),
                      })
                    )}
                  </p>
                )}

                {retryEnabled && currentDecision && decisionKey && (
                  <div className={styles.decisionActions}>
                    {retryMasked ? (
                      (currentDecision.facingBet
                        ? (['fold', 'call', 'raise'] as const)
                        : (['check', 'bet'] as const)
                      ).map((act) => (
                        <Button
                          key={act}
                          variant="secondary"
                          onClick={() =>
                            setRetryChoiceByKey((prev) => ({
                              ...prev,
                              [decisionKey]: act,
                            }))
                          }
                        >
                          {formatActionWord(act)}
                        </Button>
                      ))
                    ) : (
                      <p className={styles.noticeBanner}>
                        {t('review.retry.result', {
                          retried: formatActionWord(retryChoice ?? ''),
                          played: formatActionWord(currentDecision.actionMeta.type),
                        })}
                      </p>
                    )}
                  </div>
                )}

                {preflopVerdict && (
                  <PreflopBaselineSection verdict={preflopVerdict} wipeKey={frameIndex} />
                )}

                {currentDecision && multiwaySpot && showMultiway && !retryMasked && (
                  <MultiwayBaselineSection
                    spot={multiwaySpot}
                    decision={currentDecision.actionMeta}
                    engine={store.engine}
                    heroPlayerId={record.payload.heroPlayerId}
                    heroCards={record.payload.heroCards}
                    requiredEquityPct={evalData.requiredEquityPct}
                    onType={(playerId, type) =>
                      setTypesByHand((all) => ({ ...all, [record.objectId]: { ...all[record.objectId], [playerId]: type } }))
                    }
                  />
                )}

                {currentDecision && !showMultiway &&
                  (currentDecision.street === 'flop' ||
                    currentDecision.street === 'turn' ||
                    currentDecision.street === 'river') && (
                  <StreetBaselineSection
                    street={currentDecision.street}
                    state={flopBaselineState}
                    handClass={handClassOfCards(record.payload.heroCards) ?? ''}
                    onRun={() => runStreetBaseline(false)}
                    onResolveGhostBranch={resolveGhostBranch}
                    onCancel={cancelStreetBaselineRun}
                    wipeKey={frameIndex}
                  />
                )}

                {verdictGated && (
                  <div className={styles.thinkingStack}>
                    <span className={styles.microLabel}>{t('review.decision.thinkingHeading')}</span>
                    <div className={styles.chipGroup}>
                      {THINKING_REASONS.map((reasonId) => (
                        <ChipButton
                          key={reasonId}
                          selected={activeNote?.reasonChip === reasonId}
                          onToggle={() => {
                            void store.toggleThinkingReason(reasonId);
                          }}
                        >
                          {t(`recorder.thinking.${reasonId}`)}
                        </ChipButton>
                      ))}
                    </div>
                  </div>
                )}

                {!teacherQuiet && !verdictGated && (
                  <TeacherCallout
                    surface="well"
                    heading={coachHeading ?? t('review.teacher.heading')}
                    text={easyMissed ?? coachText}
                    mood={coachMood}
                    typingSpeed="instant"
                  />
                )}

                {!typesReplaceRange && (
                  <>
                <div className={styles.counterfactualBar}>
                  <span className={styles.microLabel}>
                    <PokerTerm term="counterfactual_range">{t('review.decision.rangeAria')}</PokerTerm>
                  </span>
                  <SegmentedControl
                    ariaLabel={t('review.decision.rangeAria')}
                    options={counterfactualOptions}
                    value={counterfactualMode}
                    onChange={(next) => {
                      setSelectedPresetProfileId(null);
                      store.setCounterfactualRange(next);
                    }}
                  />
                  {counterfactualMode !== 'showed' && allVillainProfilesSignal.value.length > 0 && (
                    <ChipButton selected={showProfiles} onToggle={() => setShowProfiles((v) => !v)}>
                      {loc('Player types', 'Типы игроков', 'סוגי שחקנים')}
                    </ChipButton>
                  )}
                  {!isSettledNow && curRevealedIds.size === 0 && evalData.villainRevealedCards && (
                    <ChipButton
                      selected={revealHindsightCards}
                      onToggle={() => setRevealHindsightCards((prev) => !prev)}
                    >
                      {revealHindsightCards
                        ? loc('Hide villain cards', 'Скрыть карты оппонента', 'הסתר קלפי יריב')
                        : loc('Reveal villain cards', 'Показать карты оппонента', 'חשוף קלפי יריב')}
                    </ChipButton>
                  )}
                </div>
                {showProfiles && counterfactualMode !== 'showed' && (
                  <div className={styles.chipGroup}>
                    {allVillainProfilesSignal.value.slice(0, 6).map((prof) => (
                      <ChipButton
                        key={prof.id}
                        selected={selectedPresetProfileId === prof.id}
                        onToggle={() => {
                          setSelectedPresetProfileId((prev) => (prev === prof.id ? null : prof.id));
                        }}
                      >
                        <PokerNotation>{prof.name}</PokerNotation>
                      </ChipButton>
                    ))}
                  </div>
                )}

                <EquityList
                  ariaLabel={t('review.decision.barsAria')}
                  rowKeys={[
                    ...(evalData.requiredEquityPct !== null ? ['required-equity'] : []),
                    ...(evalData.heroEquityPct !== null ? ['hero-decision-equity'] : []),
                    ...(evalData.villainEquityPct !== null ? ['villain-decision-equity'] : []),
                    ...(evalData.additionalVillains ?? []).map((v) => `villain-${v.playerId}`),
                  ]}
                >
                  {evalData.requiredEquityPct !== null && (
                    <EquityRow
                      id="required-equity"
                      density="dense"
                      who={t('review.decision.neededRow')}
                      whoMeta={<PokerTerm term="pot_odds">{t('review.decision.neededMeta')}</PokerTerm>}
                      hideCards
                      barTone="brass"
                      equityPct={evalData.requiredEquityPct}
                    />
                  )}

                  {evalData.heroEquityPct !== null && (
                    <EquityRow
                      id="hero-decision-equity"
                      density="dense"
                      who={t('review.decision.hadRow')}
                      whoMeta={
                        counterfactualMode === 'showed' && evalData.villainRevealedCards
                          ? t('review.decision.hadExactMeta', {
                              position: evalData.villainPositionLabel ?? '',
                              cards: visibleVillainCards
                                ? visibleVillainCards.join(' ')
                                : loc('hidden', 'скрыты', 'מוסתר'),
                            })
                          : t('review.decision.hadRangeMeta', { range: rangeLabelText })
                      }
                      isHero
                      cards={record.payload.heroCards.map((c) => ({ card: c, state: 'face' as const }))}
                      barTone={evalData.isMathMistake ? 'over' : 'accent'}
                      equityPct={evalData.heroEquityPct}
                      deltaPct={evalData.deltaVsRequiredPct ?? undefined}
                      deltaAgainst="needed"
                    />
                  )}

                  {evalData.villainEquityPct !== null && (
                    <EquityRow
                      id="villain-decision-equity"
                      density="dense"
                      who={t('review.decision.villainRow', {
                        position: evalData.villainPositionLabel ?? '',
                      })}
                      cards={
                        evalData.villainRevealedCards
                          ? visibleVillainCards
                            ? visibleVillainCards.map((c) => ({
                                card: c,
                                state: 'face' as const,
                              }))
                            : [{ state: 'back' as const }, { state: 'back' as const }]
                          : undefined
                      }
                      rangeLabel={villainRangeLabel}
                      rangeMatrix={evalData.villainRangeSpec?.rangeMatrix}
                      rangeComboLabel={
                        evalData.villainRangeSpec
                          ? t('review.decision.combosLabel', {
                              count: evalData.villainRangeSpec.eligibleCombos,
                            })
                          : undefined
                      }
                      barTone="under"
                      equityPct={evalData.villainEquityPct}
                    />
                  )}

                  {(evalData.additionalVillains ?? []).map((v) => (
                    <EquityRow
                      key={v.playerId}
                      id={`villain-${v.playerId}`}
                      density="dense"
                      who={t('review.decision.villainRow', { position: v.positionLabel })}
                      whoMeta={v.revealedCards ? undefined : t('kit.equity.factUnknown')}
                      cards={
                        v.revealedCards
                          ? isSettledNow || revealHindsightCards || curRevealedIds.has(v.playerId)
                            ? v.revealedCards.map((c) => ({ card: c, state: 'face' as const }))
                            : [{ state: 'back' as const }, { state: 'back' as const }]
                          : undefined
                      }
                      barTone="under"
                      equityPct={v.equityPct}
                    />
                  ))}
                </EquityList>
                {villainBetSince && (
                  <p className={styles.honestyNote}>
                    {loc(
                      'This range comes from their preflop play alone. They have bet or raised since, which usually means stronger hands, so the real figure is likely lower.',
                      'Этот диапазон построен только по игре до флопа. С тех пор соперник ставил или повышал, а это обычно значит более сильные руки, так что настоящая цифра, скорее всего, ниже.',
                      'הטווח הזה נבנה רק מהמשחק לפני הפלופ. מאז היריב הימר או העלה, ובדרך כלל זה אומר ידיים חזקות יותר, ולכן המספר האמיתי כנראה נמוך יותר.',
                    )}
                  </p>
                )}
                  </>
                )}

                <div className={styles.askRow}>
                {currentDecision && !showMultiway && !retryMasked && !verdictGated && !teacherQuiet &&
                  (explained || evalData.heroEquityPct !== null) && (
                  <AskTeacherMenu
                    facts={{
                      street: currentDecision.street,
                      heroHand:
                        record.payload.heroCards.length === 2
                          ? record.payload.heroCards.join(' ')
                          : 'Hero',
                      potBb: Math.max(
                        1,
                        currentDecision.callEconomics.actorContestablePotAfterCallMilliBb / 1000,
                      ),
                      chosenAction: currentDecision.actionMeta.type,
                      measuredErrorBb: 0,
                      tier: explained || evalData.tier !== 'exact' ? 'estimated' : 'exact',
                      ...explained,
                      // Only equity against an assumed range is a reason: shown cards are hindsight.
                      ...(explained && evalData.detailKey !== 'opponent_assumption'
                        ? {}
                        : {
                            heroEquityPct: evalData.heroEquityPct ?? undefined,
                            requiredEquityPct: evalData.requiredEquityPct ?? undefined,
                          }),
                    }}
                  />
                )}
                  {record.payload.heroCards.length === 2 && (
                    <ChipButton selected={showStory} onToggle={() => setShowStory((v) => !v)}>
                      {loc('Hand story', 'История раздачи', 'סיפור היד')}
                    </ChipButton>
                  )}
                </div>
                {showStory && record.payload.heroCards.length === 2 && (() => {
                  const ps = record.payload.pokerState;
                  const heroPl = ps.players.find((p) => p.playerId === record.payload.heroPlayerId);
                  const posByPlayer = new Map(ps.players.map((p) => [p.playerId, p.position]));
                  const storyActions: HandStoryFacts['actions'][number][] = ps.actionHistory
                    .filter((a) => {
                      const k = a.submittedAction.type;
                      return (
                        k === 'fold' ||
                        k === 'check' ||
                        k === 'call' ||
                        k === 'bet' ||
                        k === 'raise' ||
                        k === 'all_in'
                      );
                    })
                    .map((a) => ({
                      street: a.street,
                      actor: posByPlayer.get(a.playerId) ?? a.playerId,
                      isHero: a.playerId === record.payload.heroPlayerId,
                      action: a.submittedAction.type as HandStoryFacts['actions'][number]['action'],
                      // A raise reads as "raise to" (the street total), like the decision list; a call is
                      // the chips it added.
                      amountBb: (() => {
                        const raiseLike = ['bet', 'raise', 'all_in'].includes(a.submittedAction.type);
                        const chips = raiseLike ? a.streetContributionAfterMilliBb : a.committedMilliBb;
                        return chips > 0 ? chips / 1000 : undefined;
                      })(),
                    }));
                  const story = realizeHandStory(
                    {
                      heroPosition: heroPl?.position ?? 'BTN',
                      heroCards: [record.payload.heroCards[0]!, record.payload.heroCards[1]!],
                      board: ps.board,
                      actions: storyActions,
                      potBb: Math.max(0, ps.potMilliBb / 1000),
                    },
                    langSignal.value,
                  );
                  return (
                    <TeacherCallout
                      surface="well"
                      heading={loc('Hand story', 'История раздачи', 'סיפור היד')}
                      text={story}
                      mood="curious"
                      typingSpeed="instant"
                    />
                  );
                })()}

                <div className={styles.luckBlock}>
                  <div className={styles.luckHeader}>
                    <span className={styles.microLabel}>
                      <PokerTerm term="decisions_vs_luck">{t('review.luck.heading')}</PokerTerm>
                    </span>
                    <TierBadge {...luckTier} />
                  </div>
                  {!luck.isAvailable ? (
                    <p className={styles.honestyNote}>
                      {luck.unavailableReason === 'spot_incomplete'
                        ? t('review.luck.unavailableSpot')
                        : t('review.luck.unavailableHidden')}
                    </p>
                  ) : (
                    <>
                      {luck.callVsFoldEvBb !== null && (
                      <p className={styles.evLine}>
                        <span className={styles.decompLabel}>{t('review.luck.callVsFoldEv')}</span>
                        <span className={styles.evNote}>
                          {t('review.luck.callVsFoldEvNote', {
                            invested: formatAmount(priorInvestedBb, luck.unitLabel),
                          })}
                        </span>
                        <span className={styles.evValue}>
                          <PokerNotation>
                            {formatSignedAmount(luck.callVsFoldEvBb, luck.unitLabel)}
                          </PokerNotation>
                        </span>
                      </p>
                      )}

                      <div className={styles.decompList}>
                        {luck.handEvBb !== null && (
                          <div className={styles.decompRow}>
                            <span className={styles.decompLabel}>{t('review.luck.handEv')}</span>
                            <div className={styles.decompTrack} aria-hidden="true">
                              <div
                                className={
                                  luck.handEvBb >= 0
                                    ? styles.decompFillPositive
                                    : styles.decompFillNegative
                                }
                                style={{
                                  transform: `scaleX(${Math.max(
                                    0.04,
                                    Math.min(1, Math.abs(luck.handEvBb) / decompScaleMax),
                                  )})`,
                                }}
                              />
                            </div>
                            <span className={styles.decompValue}>
                              <PokerNotation>
                                {formatSignedAmount(luck.handEvBb, luck.unitLabel)}
                              </PokerNotation>
                            </span>
                          </div>
                        )}

                        {luck.runoutLuckBb !== null && (
                          <div className={styles.decompRow}>
                            <span className={styles.decompLabel}>{t('review.luck.runoutLuck')}</span>
                            <div className={styles.decompTrack} aria-hidden="true">
                              <div
                                className={styles.decompFillLuck}
                                style={{
                                  transform: `scaleX(${Math.max(
                                    0.04,
                                    Math.min(1, Math.abs(luck.runoutLuckBb) / decompScaleMax),
                                  )})`,
                                }}
                              />
                            </div>
                            <span className={styles.decompValue}>
                              <PokerNotation>
                                {formatSignedAmount(luck.runoutLuckBb, luck.unitLabel)}
                              </PokerNotation>
                            </span>
                          </div>
                        )}

                        {luck.actualNetBb !== null && (
                          <div className={styles.decompRow}>
                            <span className={styles.decompLabel}>{t('review.luck.actualNet')}</span>
                            <div className={styles.decompTrack} aria-hidden="true">
                              <div
                                className={
                                  luck.actualNetBb >= 0
                                    ? styles.decompFillPositive
                                    : styles.decompFillNegative
                                }
                                style={{
                                  transform: `scaleX(${Math.max(
                                    0.04,
                                    Math.min(1, Math.abs(luck.actualNetBb) / decompScaleMax),
                                  )})`,
                                }}
                              />
                            </div>
                            <span className={styles.decompValue}>
                              <PokerNotation>
                                {formatSignedAmount(luck.actualNetBb, luck.unitLabel)}
                              </PokerNotation>
                            </span>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            <WhatIfShareTab
              active={inspectorTab === 'whatif'}
              store={store}
              record={record}
              snap={snap}
              pokerState={pokerState}
              currentDecision={currentDecision}
              evalData={evalData}
              unit={unit}
            />

            {inspectorTab === 'notes' && (
              <div className={styles.inspectorBody}>
                <PanelSection label={t('review.decision.thinkingHeading')}>
                  <div className={styles.thinkingStack}>
                    <div className={styles.chipGroup}>
                      {THINKING_REASONS.map((reasonId) => (
                        <ChipButton
                          key={reasonId}
                          selected={activeNote?.reasonChip === reasonId}
                          onToggle={() => {
                            void store.toggleThinkingReason(reasonId);
                          }}
                        >
                          {t(`recorder.thinking.${reasonId}`)}
                        </ChipButton>
                      ))}
                    </div>
                    <TextField
                      multiline
                      rows={2}
                      value={activeNote?.customText ?? ''}
                      onValueChange={(next) => {
                        void store.setThinkingCustomText(next);
                      }}
                      placeholder={t('recorder.thinking.notePlaceholder')}
                      ariaLabel={t('recorder.thinking.noteAria')}
                      ltrInput={false}
                    />
                  </div>
                </PanelSection>

                <PanelSection label={t('review.notes.handSummaryHeading')}>
                  <TextField
                    multiline
                    rows={2}
                    ltrInput={false}
                    value={record.payload.handNote ?? ''}
                    onValueChange={(next) => {
                      void store.setHandSummaryNote(next);
                    }}
                    placeholder={t('review.notes.handSummaryPlaceholder')}
                    ariaLabel={t('review.notes.handSummaryAria')}
                  />
                </PanelSection>

                <PanelSection label={loc('Hand tags', 'Теги раздачи', 'תגיות יד')}>
                  <div className={styles.chipGroup}>
                    {HAND_TAGS.map((tagId) => (
                      <ChipButton
                        key={tagId}
                        selected={record.tags.includes(tagId)}
                        onToggle={() => {
                          void store.toggleActiveHandTag(tagId);
                        }}
                      >
                        {t(`review.tags.${tagId}`)}
                      </ChipButton>
                    ))}
                  </div>
                </PanelSection>
              </div>
            )}
          </Panel>
        </div>
    </>
  );
}
