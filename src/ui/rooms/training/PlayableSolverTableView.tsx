import { useEffect, useState } from 'preact/hooks';
import { playTableSound } from '../../../domain/audio/tableAudio';
import { addPinnedNote } from '../../../domain/notes/pinboardStore';
import { getSharedFullHandSolverStore } from '../../../domain/training/fullHandSolverStore';
import {
  getSharedPlayableSolverTableStore,
  PLAYABLE_TABLE_SCENARIOS,
  type PlayableTableCoachMode,
  type PlayableTableOpponentId,
} from '../../../domain/training/playableSolverTableStore';
import { explainHandClassDecision } from '../../../engine-api';
import { formatNumber, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import styles from './TrainingRoom.module.css';

function localizeAction(raw: string): string {
  const s = raw.trim();
  if (s === 'Check') return t('strategy.solver.action.check');
  if (s === 'Fold') return t('strategy.solver.action.fold');
  if (s === 'Call') return t('strategy.solver.action.call');
  if (s.startsWith('All-in')) return `${t('training.duel.allIn')}${s.slice(6)}`;
  if (s.startsWith('Bet ')) return `${t('strategy.solver.action.bet')} ${s.slice(4)}`;
  if (s.startsWith('Raise ')) return `${t('strategy.solver.action.raise')} ${s.slice(6)}`;
  return s;
}

export function PlayableSolverTableView() {
  const store = getSharedPlayableSolverTableStore();
  const fullHand = getSharedFullHandSolverStore();
  const [tableMode, setTableMode] = useState<'rapid_5' | 'full_hand'>('rapid_5');
  const [setupOpen, setSetupOpen] = useState(false);

  useEffect(() => {
    if (store.handsSignal.value.length === 0) {
      store.dealSession(1);
    }
    if (!fullHand.stateSignal.value) {
      fullHand.dealNewHand(1, store.opponentSignal.value);
    }
  }, [store, fullHand]);

  const scenario = store.activeScenarioSignal.value;
  const opponent = store.opponentSignal.value;
  const coachMode = store.coachModeSignal.value;
  const custom = store.customInspectionSignal.value;
  const hand = store.currentHandSignal.value;
  const ans = store.currentAnswerSignal.value;
  useEffect(() => {
    if (!ans) return;
    playTableSound(ans.evLossBb <= 0.1 ? 'win' : 'warn');
  }, [ans]);
  const isComplete = store.isCompleteSignal.value;
  const totalHands = store.handsSignal.value.length;
  const biggestMistake = store.biggestMistakeSignal.value;

  return (
    <div className={styles.colStack}>
      <Panel
        title={t('training.solverTable.title')}
        tier={{
          tier: 'estimated',
          detail:
            opponent === 'gto'
              ? t('training.solverTable.tierGto')
              : t('training.solverTable.tierExploit'),
        }}
      >
        <div className={styles.chipRow}>
          <SegmentedControl<'rapid_5' | 'full_hand'>
            ariaLabel={t('training.solverTable.title')}
            value={tableMode}
            onChange={(m) => {
              setTableMode(m);
              if (m === 'full_hand' && !fullHand.stateSignal.value) {
                fullHand.dealNewHand(1, opponent);
              }
            }}
            options={[
              { value: 'rapid_5', label: t('training.solverTable.modeRapid5') },
              { value: 'full_hand', label: t('training.solverTable.modeFullHand') },
            ]}
          />
          <ChipButton selected={setupOpen} onToggle={() => setSetupOpen((v) => !v)}>
            {setupOpen
              ? 'Hide setup'
              : `Setup · ${t(scenario.labelKey as never)} · ${opponent.replace('_', ' ')}`}
          </ChipButton>
        </div>

        {setupOpen && (
          <>
            {tableMode === 'rapid_5' && (
              <PanelSection label={t('training.solverTable.scenarioHeading')}>
                <div className={styles.chipRow}>
                  {PLAYABLE_TABLE_SCENARIOS.map((sc) => (
                    <ChipButton
                      key={sc.id}
                      selected={!custom && scenario.id === sc.id}
                      onToggle={() => {
                        playTableSound('card');
                        store.selectScenario(sc.id);
                      }}
                    >
                      {t(sc.labelKey as never)}
                    </ChipButton>
                  ))}
                </div>
              </PanelSection>
            )}

            <PanelSection label={t('training.solverTable.opponentHeading')}>
              <div className={styles.chipRow}>
                {(
                  [
                    ['gto', 'strategy.solver.exploit.gto'],
                    ['realistic_rec', 'strategy.solver.exploit.realisticRec'],
                    ['calling_station', 'strategy.solver.exploit.station'],
                    ['nit', 'strategy.solver.exploit.nit'],
                    ['maniac', 'strategy.solver.exploit.maniac'],
                  ] as const
                ).map(([oppId, key]) => (
                  <ChipButton
                    key={oppId}
                    selected={opponent === oppId}
                    onToggle={() => {
                      playTableSound('confirm');
                      store.selectOpponent(oppId as PlayableTableOpponentId);
                      fullHand.dealNewHand(fullHand.seedSignal.value + 1, oppId as PlayableTableOpponentId);
                    }}
                  >
                    {t(key)}
                  </ChipButton>
                ))}
                {tableMode === 'rapid_5' && (
                  <SegmentedControl<PlayableTableCoachMode>
                    ariaLabel={t('training.solverTable.coachModeAria')}
                    value={coachMode}
                    onChange={(m) => {
                      store.coachModeSignal.value = m;
                    }}
                    options={[
                      { value: 'live_coach', label: t('training.solverTable.coachLive') },
                      { value: 'play_blind', label: t('training.solverTable.coachBlind') },
                    ]}
                  />
                )}
              </div>
            </PanelSection>
          </>
        )}
      </Panel>

      {tableMode === 'full_hand' && fullHand.stateSignal.value ? (
        (() => {
          const fh = fullHand.stateSignal.value!;
          return (
            <Panel
              title={t('training.solverTable.fullHandTitle')}
              tier={{
                tier: 'estimated',
                detail: `${fh.street.toUpperCase()} · ${fh.potBb} bb / ${fh.stackBb} bb`,
              }}
            >
              <div className={styles.chipRow}>
                {fh.board.map((c, idx) => (
                  <PlayingCard key={`fh-b-${idx}-${c}`} card={c} size="small" />
                ))}
              </div>

              <PanelSection label={t('training.solverTable.yourHandHeading')}>
                <div className={styles.chipRow}>
                  <PlayingCard card={fh.heroCards[0]} />
                  <PlayingCard card={fh.heroCards[1]} />
                  {fh.street === 'showdown' && (
                    <Chip>
                      <PokerNotation>
                        {`${t('training.solverTable.villainHandLabel')}: ${fh.villainCards.join(' ')}`}
                      </PokerNotation>
                    </Chip>
                  )}
                </div>
              </PanelSection>

              {fh.street !== 'showdown' ? (
                <PanelSection label={t('strategy.solver.actionsHeading')}>
                  <div className={styles.chipRow}>
                    {fh.options.map((opt) => (
                      <Button
                        key={`fh-opt-${opt.label}`}
                        variant="secondary"
                        onClick={() => {
                          playTableSound(
                            opt.kind === 'check' ? 'check' : opt.kind === 'fold' ? 'fold' : 'chip',
                          );
                          fullHand.submitStreetAction(opt.label);
                        }}
                      >
                        {localizeAction(opt.label)}
                      </Button>
                    ))}
                    {fh.history.length > 0 && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          playTableSound('confirm');
                          fullHand.rewindLastStreet();
                        }}
                      >
                        {t('training.solverTable.rewindBtn')}
                      </Button>
                    )}
                  </div>
                </PanelSection>
              ) : (
                <div className={styles.chipRow}>
                  <Button
                    variant="primary"
                    onClick={() => {
                      playTableSound('card');
                      fullHand.dealNewHand(fullHand.seedSignal.value + 1, opponent);
                    }}
                  >
                    {t('training.solverTable.dealNextFullHandBtn')}
                  </Button>
                  {fh.history.length > 0 && (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        playTableSound('confirm');
                        fullHand.rewindLastStreet();
                      }}
                    >
                      {t('training.solverTable.rewindBtn')}
                    </Button>
                  )}
                </div>
              )}

              {fh.history.length > 0 && (
                <PanelSection label={t('training.solverTable.streetLedgerHeading')}>
                  <FactTileRow>
                    <FactTile
                      label={t('strategy.solver.quiz.totalLoss')}
                      value={fullHand.totalEvLossBbSignal.value}
                      decimals={2}
                      unit="bb"
                      instant
                    />
                  </FactTileRow>
                  <div className={styles.colStack}>
                    {fh.history.map((rec, idx) => (
                      <div key={`fh-hist-${idx}-${rec.street}`} className={styles.chipRow}>
                        <Chip>{rec.street.toUpperCase()}</Chip>
                        <Chip>{localizeAction(rec.chosenLabel)}</Chip>
                        <Chip>
                          <PokerNotation>
                            {t('strategy.solver.quiz.evLoss', {
                              loss: formatNumber(rec.evLossBb, { maximumFractionDigits: 2 }),
                            })}
                          </PokerNotation>
                        </Chip>
                        <Chip>
                          {t('training.solverTable.solverPrefers', {
                            action: localizeAction(rec.bestActionLabel),
                          })}
                        </Chip>
                      </div>
                    ))}
                  </div>
                </PanelSection>
              )}
            </Panel>
          );
        })()
      ) : isComplete ? (
        <Panel
          title={t('training.solverTable.debriefTitle')}
          tier={{ tier: 'estimated', detail: t('training.solverTable.debriefTier') }}
        >
          <FactTileRow>
            <FactTile
              label={t('strategy.solver.quiz.completeTitle')}
              value={store.alignedCountSignal.value}
              unit={`/ ${totalHands}`}
              instant
            />
            <FactTile
              label={t('strategy.solver.quiz.totalLoss')}
              value={store.totalEvLossBbSignal.value}
              decimals={2}
              unit="bb"
              instant
            />
          </FactTileRow>

          {biggestMistake && (
            <PanelSection label={t('training.solverTable.biggestLeakHeading')}>
              <div className={styles.chipRow}>
                <Chip>
                  <PokerNotation>{biggestMistake.hand.cards.join(' ')}</PokerNotation>
                </Chip>
                <Chip>
                  {t('training.solverTable.youPicked', {
                    action: localizeAction(biggestMistake.chosenLabel),
                  })}
                </Chip>
                <Chip>
                  <PokerNotation>
                    {t('strategy.solver.quiz.evLoss', {
                      loss: formatNumber(biggestMistake.evLossBb, { maximumFractionDigits: 2 }),
                    })}
                  </PokerNotation>
                </Chip>
                <Chip>
                  {t('training.solverTable.solverPrefers', {
                    action: localizeAction(biggestMistake.hand.bestActionLabel),
                  })}
                </Chip>
              </div>
            </PanelSection>
          )}

          <div className={styles.chipRow}>
            <Button
              variant="primary"
              onClick={() => {
                playTableSound('card');
                store.newRun();
              }}
            >
              {t('training.solverTable.newRunBtn')}
            </Button>
          </div>
        </Panel>
      ) : hand ? (
        <Panel
          title={t('strategy.solver.quiz.progress', {
            current: formatNumber(hand.index + 1),
            total: formatNumber(totalHands),
          })}
          tier={{
            tier: 'estimated',
            detail: custom
              ? custom.label
              : scenario.bubbleFactor
                ? t('training.solverTable.icmDetail', { bf: String(scenario.bubbleFactor) })
                : `${scenario.potBb} bb / ${scenario.stackBb} bb`,
          }}
        >
          <div className={styles.chipRow}>
            <Chip>{hand.actorLabel}</Chip>
            <Chip>
              <PokerNotation>{`${hand.potBb} bb · ${hand.stackBb} bb`}</PokerNotation>
            </Chip>
            {!custom && scenario.bubbleFactor && (
              <Chip>{t('training.solverTable.icmDetail', { bf: String(scenario.bubbleFactor) })}</Chip>
            )}
          </div>

          <div className={styles.chipRow}>
            {hand.board.map((c, idx) => (
              <PlayingCard key={`tbl-b-${idx}-${c}`} card={c} size="small" />
            ))}
          </div>

          <PanelSection label={t('training.solverTable.yourHandHeading')}>
            <div className={styles.chipRow}>
              <PlayingCard card={hand.cards[0]} />
              <PlayingCard card={hand.cards[1]} />
            </div>
          </PanelSection>

          <PanelSection label={t('strategy.solver.actionsHeading')}>
            <div className={styles.chipRow}>
              {hand.options.map((opt) => (
                <Button
                  key={`tbl-opt-${opt.label}`}
                  variant={ans?.chosenLabel === opt.label ? 'primary' : 'secondary'}
                  disabled={coachMode === 'live_coach' && ans !== null}
                  onClick={() => {
                    playTableSound(
                      opt.kind === 'check' ? 'check' : opt.kind === 'fold' ? 'fold' : 'chip',
                    );
                    store.submitAction(opt.label);
                  }}
                >
                  {localizeAction(opt.label)}
                </Button>
              ))}
            </div>
          </PanelSection>

          {coachMode === 'live_coach' && ans && (() => {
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
            });
            return (
              <PanelSection
                label={
                  ans.isAligned
                    ? t('strategy.solver.quiz.aligned')
                    : t('strategy.solver.quiz.offMix')
                }
              >
                <div className={styles.chipRow}>
                  <Chip>
                    <PokerNotation>
                      {t('strategy.solver.quiz.evLoss', {
                        loss: formatNumber(ans.evLossBb, { maximumFractionDigits: 2 }),
                      })}
                    </PokerNotation>
                  </Chip>
                  {hand.options
                    .filter((o) => o.frequency >= 0.01 || o.label === ans.chosenLabel)
                    .map((o) => (
                      <Chip key={`tbl-mix-${o.label}`}>
                        {`${localizeAction(o.label)} ${formatNumber(Math.round(o.frequency * 100))}%${o.evBb !== null ? ` (${o.evBb} bb)` : ''}`}
                      </Chip>
                    ))}
                </div>
                <p className={styles.eyebrow}>
                  {t(`strategy.explainer.${why.reasonId}` as never, why.params)}
                </p>
                <div className={styles.chipRow}>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      playTableSound('confirm');
                      store.rewindCurrentHand();
                    }}
                  >
                    {t('training.solverTable.rewindBtn')}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      addPinnedNote({
                        title: `${hand.handClass} · ${hand.board.join(' ')}`,
                        body: t(`strategy.explainer.${why.reasonId}` as never, why.params),
                        sourceRoom: 'solver',
                        handClass: hand.handClass,
                      });
                    }}
                  >
                    {t('pinboard.pinBtn')}
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => {
                      playTableSound('card');
                      store.nextHand();
                    }}
                  >
                    {t('strategy.solver.quiz.nextBtn')}
                  </Button>
                </div>
              </PanelSection>
            );
          })()}
        </Panel>
      ) : null}
    </div>
  );
}
