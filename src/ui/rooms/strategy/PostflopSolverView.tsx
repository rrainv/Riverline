import { startTour } from '../../../domain/onboarding/onboardingPrefs';
import { playTableSound } from '../../../domain/audio/tableAudio';
import {
  isTauriDesktop,
  loadDesktopTurnModel,
} from '../../../domain/desktop/desktopBridge';
import {
  saveLastModelPrefs,
} from '../../../domain/solver/solverModelPrefs';
import {
  explainHandClassDecision,
  preflopLadderBtnVsBbSummary,
  SOLVED_PILOT_SPOTS,
} from '../../../engine-api';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { TeacherStrip } from '../../kit/teacher-strip/TeacherStrip';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import { ModelBrowserModal } from './ModelBrowserModal';
import { CardPicker } from '../../kit/playing-card/CardPicker';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './StrategyRoom.module.css';
import { type PostflopSolverViewProps, localizeSolverLabel, usePostflopSolver } from './postflopSolverModel';
import { SolverEngineStrip } from './SolverEngineStrip';
import { SolverModelPanel } from './SolverModelPanel';
import { SolverConfigPanel } from './SolverConfigPanel';
import { SolverNodePanel } from './SolverNodePanel';
import { IcmRiverPanels } from './IcmRiverPanels';
import { PostflopBaselinePanels } from './PostflopBaselinePanels';
import { MatrixContextMenu } from './MatrixContextMenu';
export type { PostflopSolverViewProps } from './postflopSolverModel';

export function PostflopSolverView(props: PostflopSolverViewProps) {
  const model = usePostflopSolver(props);
  const { solver, subTab, quizStore, board, deadCards, evSummary, inspection, activePilotSpot, solverTeacher, setSelectedSpotId, boardPickerSlot, setBoardPickerSlot, deadPickerOpen, setDeadPickerOpen, loadedOnnxPath, setLoadedOnnxPath, setLoadedOnnxMeta, setRlmPanelOpen, setHasSavedModelPref, modelBrowserOpen, setModelBrowserOpen } = model;
  return (
    <div className={styles.colStack}>
      <SolverEngineStrip model={model} />

      <SolverModelPanel model={model} />

      {subTab === 'workbench' ? (
        <div className={styles.splitGrid}>
          <div className={styles.colStack}>
            <SolverConfigPanel model={model} />
          </div>

          <div className={styles.colStack}>
            <TeacherStrip
              mood={solverTeacher.mood}
              accent={solverTeacher.accent}
              eyebrow={loc('Solver Teacher', 'Наставник · Солвер', 'מורה · סולבר')}
              showMe={{ label: t('tour.showMe'), onClick: () => startTour('solve-spot') }}
              message={solverTeacher.message}
              bullets={solverTeacher.bullets}
              compact
            />
            {quizStore.openSignal.value && quizStore.currentHandSignal.value ? (
              (() => {
                const hand = quizStore.currentHandSignal.value!;
                const ans = quizStore.currentAnswerSignal.value;
                const totalHands = quizStore.handsSignal.value.length;
                const isDone = quizStore.isCompleteSignal.value;
                const domFreq = Math.round(
                  (hand.options.find((o) => o.label === hand.bestActionLabel)?.frequency ?? 0.5) * 100,
                );
                const why = explainHandClassDecision({
                  handClass: hand.handClass,
                  position: hand.actorLabel,
                  stackBb: hand.stackBb,
                  dominantAction: hand.bestActionLabel,
                  dominantPct: domFreq,
                  isCloseCall: hand.isCloseCall,
                  street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
                });
                return (
                  <Panel
                    title={t('strategy.solver.quiz.title')}
                    tier={{
                      tier: 'estimated',
                      detail: t('strategy.solver.quiz.progress', {
                        current: formatNumber(hand.index + 1),
                        total: formatNumber(totalHands),
                      }),
                    }}
                  >
                    <div className={styles.rulesBar}>
                      <div className={styles.chipGroup}>
                        <Chip>{hand.actorLabel}</Chip>
                        <Chip>
                          <PokerNotation>{`${hand.potBb} bb · ${hand.stackBb} bb`}</PokerNotation>
                        </Chip>
                        <Chip>{hand.lineSummary}</Chip>
                      </div>
                      <Button variant="secondary" onClick={() => quizStore.closeQuiz()}>
                        {t('strategy.solver.quiz.closeBtn')}
                      </Button>
                    </div>

                    <div className={styles.solverBoardRow}>
                      <div className={styles.solverFeltStrip}>
                        {hand.board.map((c, idx) => (
                          <PlayingCard key={`quiz-board-${idx}-${c}`} card={c} size="small" />
                        ))}
                      </div>
                      <div className={styles.solverFeltStrip}>
                        <PlayingCard card={hand.cards[0]} size="small" />
                        <PlayingCard card={hand.cards[1]} size="small" />
                      </div>
                    </div>

                    <PanelSection label={t('strategy.solver.actionsHeading')}>
                      <div className={styles.chipGroup}>
                        {hand.options.map((opt) => (
                          <Button
                            key={`quiz-opt-${opt.label}`}
                            variant={ans?.chosenLabel === opt.label ? 'primary' : 'secondary'}
                            disabled={ans !== null}
                            onClick={() => {
                              playTableSound(
                                opt.kind === 'check' ? 'check' : opt.kind === 'fold' ? 'fold' : 'chip',
                              );
                              quizStore.submitChoice(opt.label);
                            }}
                          >
                            {localizeSolverLabel(opt.label)}
                          </Button>
                        ))}
                      </div>
                    </PanelSection>

                    {ans && (
                      <PanelSection
                        label={
                          ans.isAligned
                            ? t('strategy.solver.quiz.aligned')
                            : t('strategy.solver.quiz.offMix')
                        }
                      >
                        <div className={styles.chipGroup}>
                          {ans.evLossBb !== null && (
                            <Chip>
                              <PokerNotation>
                                {t('strategy.solver.quiz.evLoss', {
                                  loss: formatNumber(ans.evLossBb, { maximumFractionDigits: 2 }),
                                })}
                              </PokerNotation>
                            </Chip>
                          )}
                          {hand.options
                            .filter((o) => o.frequency >= 0.01 || o.label === ans.chosenLabel)
                            .map((o) => (
                              <Chip key={`quiz-mix-${o.label}`}>
                                {`${localizeSolverLabel(o.label)} ${formatNumber(Math.round(o.frequency * 100))}%${o.evBb !== null ? ` (${o.evBb} bb)` : ''}`}
                              </Chip>
                            ))}
                        </div>
                        <p className={styles.panelDesc}>
                          {t(`strategy.explainer.${why.reasonId}` as never, why.params)}
                        </p>
                        {!isDone ? (
                          <Button variant="primary" onClick={() => quizStore.nextHand()}>
                            {t('strategy.solver.quiz.nextBtn')}
                          </Button>
                        ) : (
                          <div className={styles.colStack}>
                            <FactTileRow>
                              <FactTile
                                label={t('strategy.solver.quiz.completeTitle')}
                                value={quizStore.alignedCountSignal.value}
                                unit={`/ ${totalHands}`}
                                instant
                              />
                              <FactTile
                                label={t('strategy.solver.quiz.totalLoss')}
                                value={quizStore.totalEvLossBbSignal.value}
                                decimals={2}
                                unit="bb"
                                instant
                              />
                            </FactTileRow>
                            <div className={styles.rulesControls}>
                              <Button variant="primary" onClick={() => quizStore.restartWithNewSeed()}>
                                {t('strategy.solver.quiz.newRunBtn')}
                              </Button>
                              <Button variant="secondary" onClick={() => quizStore.closeQuiz()}>
                                {t('strategy.solver.quiz.closeBtn')}
                              </Button>
                            </div>
                          </div>
                        )}
                      </PanelSection>
                    )}
                  </Panel>
                );
              })()
            ) : inspection ? (
              <SolverNodePanel model={model} />
            ) : evSummary?.turnRootActions ? (
              <Panel
                tourAnchor="solver-result"
                title={t('strategy.solver.explorerHeading')}
                tier={{ tier: 'estimated', detail: evSummary.abstractionLabel }}
              >
                <PanelSection label={t('strategy.solver.oopRootHeading')}>
                  <div className={styles.chipGroup}>
                    {evSummary.turnRootActions.map((act) => (
                      <Chip key={`turn-${act.actionLabel}`}>
                        {`${localizeSolverLabel(act.actionLabel)}: ${formatNumber(Math.round(act.frequency * 100))}%`}
                      </Chip>
                    ))}
                  </div>
                </PanelSection>
              </Panel>
            ) : (
              activePilotSpot && (
                <Panel
                  title={t('strategy.solver.heading')}
                  tier={{
                    tier: 'estimated',
                    detail: t('strategy.solver.tierDetail', {
                      pct: formatNumber(activePilotSpot.exploitabilityPctPot, { maximumFractionDigits: 2 }),
                    }),
                  }}
                >
                  <div className={styles.chipGroup}>
                    {SOLVED_PILOT_SPOTS.map((spot) => (
                      <ChipButton
                        key={spot.spotId}
                        selected={spot.spotId === activePilotSpot.spotId}
                        onToggle={() => setSelectedSpotId(spot.spotId)}
                      >
                        <PokerNotation>{spot.board.map(formatCardGlyph).join(' ')}</PokerNotation>
                      </ChipButton>
                    ))}
                  </div>
                  <p className={styles.panelDesc}>{activePilotSpot.abstractionLabel}</p>
                  <FactTileRow columns={3}>
                    <FactTile label={t('strategy.solver.potLabel')} value={activePilotSpot.potBb} unit="bb" instant />
                    <FactTile label={t('strategy.solver.oopEvLabel')} value={activePilotSpot.oopEvBb} decimals={2} unit="bb" instant />
                    <FactTile label={t('strategy.solver.ipEvLabel')} value={activePilotSpot.ipEvBb} decimals={2} unit="bb" instant />
                  </FactTileRow>
                  {(() => {
                    const eqr = preflopLadderBtnVsBbSummary(solver.rakePctSignal.value);
                    if (!eqr) return null;
                    return (
                      <PanelSection label={<PokerTerm term="eqr">{t('strategy.solver.eqrHeading')}</PokerTerm>}>
                        <p className={styles.panelDesc}>
                          {eqr.format === 'cash' ? 'Six-max, 100 bb, 5% rake capped at 2.5 bb' : 'Six-max, 100 bb, no rake'}
                        </p>
                        <div className={styles.chipGroup}>
                          <Chip>
                            {t('strategy.solver.eqrSummary', {
                              openPct: formatNumber(eqr.openPct),
                              callPct: formatNumber(eqr.callPct),
                              threeBetPct: formatNumber(eqr.threeBetPct),
                            })}
                          </Chip>
                        </div>
                      </PanelSection>
                    );
                  })()}
                  {(() => {
                    const hit = solver.getRangeHitComparison();
                    const potVal = Math.max(1, solver.potBbSignal.value);
                    const sprVal = solver.effectiveStackBbSignal.value / potVal;
                    return (
                      <PanelSection
                        label={
                          <PokerTerm term="nut_advantage">
                            {loc('Pre-solve range & pot geometry', 'Геометрия диапазонов и банка', 'גיאומטריית טווחים וקופה')}
                          </PokerTerm>
                        }
                      >
                    <FactTileRow columns={2}>
                      <FactTile label={t('strategy.solver.stackLabel')} value={solver.effectiveStackBbSignal.value} unit="bb" instant />
                      <FactTile
                        label={<PokerTerm term="spr">SPR</PokerTerm>}
                        value={sprVal}
                        decimals={1}
                        instant
                      />
                    </FactTileRow>
                        {hit && (
                          <div className={styles.rangeCompareStack}>
                            {[
                              {
                                label: loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)'),
                                strong: hit.oop.twoPairPlusPct,
                                mid: hit.oop.onePairPct,
                              },
                              {
                                label: loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)'),
                                strong: hit.ip.twoPairPlusPct,
                                mid: hit.ip.onePairPct,
                              },
                            ].map((row) => {
                              const air = Math.max(0, 100 - row.strong - row.mid);
                              return (
                                <div key={row.label} className={styles.rangeCompareRow}>
                                  <div className={styles.rangeCompareHead}>
                                    <span>{row.label}</span>
                                    <span className={styles.rangeCompareLegend}>
                                      {[
                                        { cls: styles.rangeSegStrong, name: loc('2P+', '2П+', '2P+'), pct: row.strong },
                                        { cls: styles.rangeSegMid, name: loc('1P', '1П', '1P'), pct: row.mid },
                                        { cls: styles.rangeSegAir, name: loc('Air', 'Воздух', 'אוויר'), pct: air },
                                      ].map((seg) => (
                                        <span key={seg.name} className={styles.rangeLegendItem}>
                                          <span className={`${styles.rangeLegendDot} ${seg.cls}`} aria-hidden="true" />
                                          <PokerNotation>{`${seg.name} ${Math.round(seg.pct)}%`}</PokerNotation>
                                        </span>
                                      ))}
                                    </span>
                                  </div>
                                  <div className={styles.rangeCompareTrack} aria-hidden="true">
                                    <span className={styles.rangeSegStrong} style={{ inlineSize: `${row.strong}%` }} />
                                    <span className={styles.rangeSegMid} style={{ inlineSize: `${row.mid}%` }} />
                                    <span className={styles.rangeSegAir} style={{ inlineSize: `${air}%` }} />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </PanelSection>
                    );
                  })()}
                </Panel>
              )
            )}
          </div>
        </div>
      ) : subTab === 'icm_mw' ? (
        <IcmRiverPanels model={model} />
      ) : (
        <PostflopBaselinePanels model={model} />
      )}

      <MatrixContextMenu model={model} />

      <CardPicker
        open={boardPickerSlot !== null}
        onClose={() => setBoardPickerSlot(null)}
        title={t('equity.board.slotTitle', { slot: (boardPickerSlot ?? 0) + 1 })}
        deadCards={new Set([...board, ...deadCards])}
        selectedCard={boardPickerSlot !== null ? (board[boardPickerSlot] ?? null) : null}
        clearLabel={t('equity.board.clearCard')}
        closeLabel={t('equity.board.closePicker')}
        onSelectCard={(card: string | null) => {
          if (boardPickerSlot !== null) {
            solver.setBoardCard(boardPickerSlot, card);
          }
          setBoardPickerSlot(null);
        }}
      />

      <CardPicker
        open={deadPickerOpen}
        onClose={() => setDeadPickerOpen(false)}
        title={t('strategy.solver.addDeadCardBtn')}
        deadCards={new Set([...board, ...deadCards])}
        selectedCard={null}
        clearLabel={t('equity.board.clearCard')}
        closeLabel={t('equity.board.closePicker')}
        onSelectCard={(card: string | null) => {
          if (card) solver.addDeadCard(card);
          setDeadPickerOpen(false);
        }}
      />
      <ModelBrowserModal
        open={modelBrowserOpen}
        onClose={() => setModelBrowserOpen(false)}
        activeModelPath={loadedOnnxPath}
        onActivateLocalModel={async (path) => {
          const res = await loadDesktopTurnModel(path);
          if (res?.loadedModelPath) {
            setLoadedOnnxPath(res.loadedModelPath);
            setLoadedOnnxMeta(res.metadata ?? null);
            saveLastModelPrefs(path, true);
            setHasSavedModelPref(true);
            setModelBrowserOpen(false);
          }
        }}
        onPickCustomFile={
          isTauriDesktop()
            ? () => {
                setModelBrowserOpen(false);
                setRlmPanelOpen(true);
              }
            : undefined
        }
      />
    </div>
  );
}
