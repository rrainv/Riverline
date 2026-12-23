import { useEffect, useState } from 'preact/hooks';
import { emitTourEvent, startTour } from '../../../domain/onboarding/onboardingPrefs';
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
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { FeltTable, type TableCardSpec, type TableSeat } from '../../kit/felt-table/FeltTable';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import { OptionTickets, type OptionTicketItem } from '../../kit/option-tickets/OptionTickets';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { TeacherStrip } from '../../kit/teacher-strip/TeacherStrip';
import styles from './TrainingRoom.module.css';

function normalizeZero(v: number): number {
  return Math.abs(v) < 0.005 ? 0 : v;
}

function localizeAction(raw: string): string {
  const s = raw.trim();
  if (s === 'Check') return t('strategy.solver.action.check');
  if (s === 'Fold') return t('strategy.solver.action.fold');
  if (s === 'Call') return t('strategy.solver.action.call');
  if (s.startsWith('All-in')) {
    const rest = s.slice(6).trim();
    if (!rest) return t('training.duel.allIn');
    const suffix = /\bbb$/i.test(rest) ? rest : `${rest} bb`;
    return `${t('training.duel.allIn')} ${suffix}`;
  }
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

  const opponentLabel =
    opponent === 'gto'
      ? t('training.solverTable.tierGto')
      : opponent === 'realistic_rec'
        ? t('strategy.solver.exploit.realisticRec')
        : opponent === 'calling_station'
          ? t('strategy.solver.exploit.station')
          : opponent === 'nit'
            ? t('strategy.solver.exploit.nit')
            : t('strategy.solver.exploit.maniac');

  const fh = fullHand.stateSignal.value;

  const setupBadgeLabel =
    tableMode === 'rapid_5' && hand && hand.board.length > 0
      ? (() => {
          const streetName =
            hand.board.length >= 5
              ? loc('River', 'Ривер', 'ריבר')
              : hand.board.length === 4
                ? loc('Turn', 'Тёрн', 'טרן')
                : loc('Flop', 'Флоп', 'פלופ');
          const ranks = hand.board.map((c) => c.slice(0, -1).toUpperCase()).join('-');
          return `${streetName} · ${ranks}`;
        })()
      : t(scenario.labelKey as never);

  return (
    <div className={styles.column}>
      {/* Slim Top HUD Strip matching Heads-up duel */}
      <div className={styles.duelTopRow}>
        <div className={styles.duelBadges}>
          <Chip>
            <PokerNotation>
              {tableMode === 'full_hand' && fh
                ? `${fh.street.toUpperCase()} · ${fh.potBb} bb`
                : hand
                  ? `${loc('Hand', 'Раздача', 'יד')} ${hand.index + 1} / ${totalHands}`
                  : t('training.solverTable.title')}
            </PokerNotation>
          </Chip>
          <Chip>{opponentLabel}</Chip>
          {!custom && tableMode === 'rapid_5' && scenario.bubbleFactor && (
            <Chip>{t('training.solverTable.icmDetail', { bf: String(scenario.bubbleFactor) })}</Chip>
          )}
        </div>

        <div className={styles.chipRow} data-tour="table-mode">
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
              ? loc('Hide setup', 'Скрыть настройки', 'הסתר הגדרות')
              : `${loc('Setup', 'Настройки', 'הגדרות')} · ${setupBadgeLabel}`}
          </ChipButton>
        </div>
      </div>

      {setupOpen && (
        <Panel label={loc('Table setup', 'Настройки стола', 'הגדרות שולחן')}>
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
                    fullHand.dealNewHand(
                      fullHand.seedSignal.value + 1,
                      oppId as PlayableTableOpponentId,
                    );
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
        </Panel>
      )}

      {tableMode === 'full_hand' && fh ? (
        (() => {
          const boardSpecs: TableCardSpec[] = fh.board.map((c) => ({ card: c }));
          const villainCards: TableCardSpec[] =
            fh.street === 'showdown'
              ? [{ card: fh.villainCards[0] }, { card: fh.villainCards[1] }]
              : [{ state: 'back' }, { state: 'back' }];
          const seats: TableSeat[] = [
            {
              id: 'hero',
              name: t('training.duel.heroName'),
              stack: `${fh.stackBb} bb`,
              styleLine: 'IP',
              emblem: 'hero',
              isHero: true,
              isDealer: true,
              cards: [{ card: fh.heroCards[0] }, { card: fh.heroCards[1] }],
            },
            {
              id: 'solver',
              name: loc('Solver', 'Солвер', 'סולבר'),
              stack: `${fh.stackBb} bb`,
              styleLine: opponentLabel,
              emblem: 'grid',
              cards: villainCards,
            },
          ];

          const fhTickets: OptionTicketItem[] = fh.options.map((opt, idx) => ({
            id: opt.label,
            shortcut: String(idx + 1),
            label: localizeAction(opt.label),
          }));

          return (
            <>
              <TeacherStrip
                mood={fh.street === 'showdown' ? 'celebrating' : 'curious'}
                accent={fh.street === 'showdown' ? 'emerald' : 'brass'}
                eyebrow={loc('Solver Coach', 'Тренер · Солвер', 'מאמן · סולבר')}
                showMe={{ label: t('tour.showMe'), onClick: () => startTour('deal-hand') }}
                message={
                  fh.street === 'showdown'
                    ? loc(
                        `Showdown reached (pot ${fh.potBb} bb). Review each street in the ledger on the right to see where your line and the solver baseline differ in EV.`,
                        `Дошли до шоудауна (банк ${fh.potBb} bb). Проверьте каждый стрит в журнале справа, чтобы увидеть, где ваша линия и база солвера расходятся по EV.`,
                        `הגענו לשואודאון (קופה ${fh.potBb} bb). סקור כל רחוב ביומן מימין כדי לראות איפה הקו שלך ובסיס הסולבר נבדלים ב-EV.`,
                      )
                    : loc(
                        `Full-hand mode (${fh.street.toUpperCase()}) · ${fh.potBb} bb pot with ${fh.stackBb} bb effective. Choose your line and watch the Solver adapt street by street.`,
                        `Полная раздача (${fh.street.toUpperCase()}) · банк ${fh.potBb} bb, стек ${fh.stackBb} bb. Выберите линию, солвер адаптируется на каждом стрите.`,
                        `מצב יד מלאה (${fh.street.toUpperCase()}) · קופה ${fh.potBb} bb וערימה ${fh.stackBb} bb. בחר מהלך והסולבר יגיב מרחוב לרחוב.`,
                      )
                }
                compact
              />
              <div className={styles.mainGrid}>
              <div className={styles.column}>
                <FeltTable
                  pot={fh.potBb}
                  activeSeatId={fh.street !== 'showdown' ? 'hero' : undefined}
                  board={boardSpecs}
                  seats={seats}
                />

                <Panel
                  title={t('training.solverTable.fullHandTitle')}
                  tier={{
                    tier: 'estimated',
                    detail: `${fh.street.toUpperCase()} · ${fh.potBb} bb / ${fh.stackBb} bb`,
                  }}
                >
                  {fh.street !== 'showdown' ? (
                    <div className={styles.colStack}>
                      <OptionTickets
                        tickets={fhTickets}
                        showConfirm={false}
                        ariaLabel={t('strategy.solver.actionsHeading')}
                        onSelectTicket={(ticketId) => {
                          const opt = fh.options.find((o) => o.label === ticketId);
                          if (!opt) return;
                          playTableSound(
                            opt.kind === 'check' ? 'check' : opt.kind === 'fold' ? 'fold' : 'chip',
                          );
                          fullHand.submitStreetAction(opt.label);
                        }}
                      />
                      {fh.history.length > 0 && (
                        <div className={styles.chipRow}>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              playTableSound('confirm');
                              fullHand.rewindLastStreet();
                            }}
                          >
                            {t('training.solverTable.rewindBtn')}
                          </Button>
                        </div>
                      )}
                    </div>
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
                </Panel>
              </div>

              <div className={styles.column}>
                <Panel
                  fullHeight
                  title={t('training.solverTable.streetLedgerHeading')}
                  label={loc('Your teacher', 'Ваш учитель', 'המורה שלך')}
                >
                  {fh.history.length === 0 ? (
                    <p className={styles.planBody}>
                      {loc(
                        'Pick an action on the felt to see, street by street, how your line compares in EV with the solver baseline.',
                        'Выберите действие за столом, чтобы по каждому стриту сравнить EV вашей линии с базой солвера.',
                        'בחר פעולה על השולחן כדי להשוות, רחוב אחר רחוב, את ה-EV של הקו שלך לבסיס הסולבר.',
                      )}
                    </p>
                  ) : (
                    <>
                      <FactTileRow>
                        <FactTile
                          label={t('strategy.solver.quiz.totalLoss')}
                          value={normalizeZero(fullHand.totalEvLossBbSignal.value)}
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
                                  loss: formatNumber(normalizeZero(rec.evLossBb), { maximumFractionDigits: 2 }),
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
                    </>
                  )}
                </Panel>
              </div>
            </div>
            </>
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
              decimals={0}
              unit={`/ ${totalHands}`}
              instant
            />
            <FactTile
              label={t('strategy.solver.quiz.totalLoss')}
              value={normalizeZero(store.totalEvLossBbSignal.value)}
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
                      loss: formatNumber(normalizeZero(biggestMistake.evLossBb), { maximumFractionDigits: 2 }),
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
        (() => {
          const boardSpecs: TableCardSpec[] = hand.board.map((c) => ({ card: c }));
          const heroIsIp = hand.actorLabel.toUpperCase().includes('IP');
          const seats: TableSeat[] = [
            {
              id: 'hero',
              name: t('training.duel.heroName'),
              stack: `${hand.stackBb} bb`,
              styleLine: heroIsIp
                ? loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)')
                : loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)'),
              emblem: 'hero',
              isHero: true,
              isDealer: heroIsIp,
              cards: [{ card: hand.cards[0] }, { card: hand.cards[1] }],
              actionBubble: ans ? localizeAction(ans.chosenLabel) : undefined,
            },
            {
              id: 'solver',
              name: loc('Solver', 'Солвер', 'סולבר'),
              stack: `${hand.stackBb} bb`,
              styleLine: `${heroIsIp ? loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)') : loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)')} · ${opponentLabel}`,
              emblem: 'grid',
              isDealer: !heroIsIp,
              cards: [{ state: 'back' }, { state: 'back' }],
              actionBubble: ans
                ? ans.chosenLabel === 'Check'
                  ? loc('Checks / probes mix', 'Чек / проб-бет микс', 'צ׳ק / הימור מיקס')
                  : loc('Defends vs bet', 'Защищается на бет', 'מגן מול ההימור')
                : undefined,
            },
          ];

          const rapidTickets: OptionTicketItem[] = hand.options.map((opt, idx) => ({
            id: opt.label,
            shortcut: String(idx + 1),
            label: localizeAction(opt.label),
            disabled: coachMode === 'live_coach' && ans !== null,
            outcome:
              coachMode === 'live_coach' && ans
                ? opt.label === hand.bestActionLabel
                  ? 'correct'
                  : ans.chosenLabel === opt.label && !ans.isAligned
                    ? 'wrong'
                    : undefined
                : undefined,
          }));

          const domFreq = Math.round(
            (hand.options.find((o) => o.label === hand.bestActionLabel)?.frequency ?? 0.5) * 100,
          );
          const why = ans
            ? explainHandClassDecision({
                handClass: hand.handClass,
                position: hand.actorLabel,
                stackBb: hand.stackBb,
                dominantAction: hand.bestActionLabel,
                dominantPct: domFreq,
                isCloseCall: hand.isCloseCall,
                street: hand.board.length >= 5 ? 'river' : hand.board.length === 4 ? 'turn' : 'flop',
              })
            : null;

          const evLossVal = ans ? normalizeZero(ans.evLossBb) : 0;

          return (
            <>
              <TeacherStrip
                mood={
                  ans
                    ? ans.isAligned
                      ? 'approving'
                      : 'stern'
                    : 'curious'
                }
                accent={ans ? (ans.isAligned ? 'emerald' : 'coral') : 'brass'}
                eyebrow={loc('Solver Coach', 'Тренер · Солвер', 'מאמן · סולבר')}
                showMe={{ label: t('tour.showMe'), onClick: () => startTour('deal-hand') }}
                message={
                  ans
                    ? ans.isAligned
                      ? loc(
                          `${localizeAction(ans.chosenLabel)} with ${hand.handClass} is inside the solver baseline mix here (EV vs baseline ${evLossVal.toFixed(2)} bb). Estimated from a local solve.`,
                          `${localizeAction(ans.chosenLabel)} с ${hand.handClass} входит в микс базы солвера (EV против базы ${evLossVal.toFixed(2)} bb). Оценка по локальному решению.`,
                          `${localizeAction(ans.chosenLabel)} עם ${hand.handClass} נמצא בתוך המיקס של בסיס הסולבר כאן (EV מול הבסיס ${evLossVal.toFixed(2)} bb). הערכה מפתרון מקומי.`,
                        )
                      : loc(
                          `${localizeAction(ans.chosenLabel)} with ${hand.handClass} is ${evLossVal.toFixed(2)} bb of EV below the solver baseline here, which prefers ${localizeAction(hand.bestActionLabel)} (${domFreq}%). Estimated from a local solve, not exact.`,
                          `${localizeAction(ans.chosenLabel)} с ${hand.handClass} на ${evLossVal.toFixed(2)} bb EV ниже базы солвера, она предпочитает ${localizeAction(hand.bestActionLabel)} (${domFreq}%). Оценка по локальному решению, не точное значение.`,
                          `${localizeAction(ans.chosenLabel)} עם ${hand.handClass} נמוך ב-${evLossVal.toFixed(2)} bb EV מבסיס הסולבר כאן, שמעדיף ${localizeAction(hand.bestActionLabel)} (${domFreq}%). הערכה מפתרון מקומי, לא מדויק.`,
                        )
                    : loc(
                        `You hold ${hand.handClass} (${heroIsIp ? 'Last to act, IP' : 'First to act, OOP'}) with ${hand.stackBb} bb behind into a ${hand.potBb} bb pot. Pick your line below to see the solver baseline frequencies.`,
                        `У вас ${hand.handClass} (${heroIsIp ? 'Последний ход, IP' : 'Первый ход, OOP'}), стек ${hand.stackBb} bb в банк ${hand.potBb} bb. Выберите линию ниже, чтобы увидеть частоты базы солвера.`,
                        `יש לך ${hand.handClass} (${heroIsIp ? 'אחרון לפעול, IP' : 'ראשון לפעול, OOP'}), ערימה ${hand.stackBb} bb מול קופה ${hand.potBb} bb. בחר מהלך למטה כדי לראות את תדירויות בסיס הסולבר.`,
                      )
                }
                compact
              />
              <div className={styles.mainGrid}>
              <div className={styles.column}>
                <FeltTable
                  compact
                  pot={hand.potBb}
                  activeSeatId={ans ? undefined : 'hero'}
                  board={boardSpecs}
                  seats={seats}
                />

                <Panel
                  tourAnchor="table-actions"
                  title={t('strategy.solver.actionsHeading')}
                  tier={{
                    tier: 'estimated',
                    detail: custom
                      ? custom.label
                      : `${hand.potBb} bb / ${hand.stackBb} bb`,
                  }}
                >
                  <OptionTickets
                    tickets={rapidTickets}
                    selectedTicketId={ans?.chosenLabel}
                    showConfirm={false}
                    ariaLabel={t('strategy.solver.actionsHeading')}
                    onSelectTicket={(ticketId) => {
                      const opt = hand.options.find((o) => o.label === ticketId);
                      if (!opt) return;
                      playTableSound(
                        opt.kind === 'check' ? 'check' : opt.kind === 'fold' ? 'fold' : 'chip',
                      );
                      store.submitAction(opt.label);
                      emitTourEvent('table.acted');
                    }}
                  />
                </Panel>
              </div>

              <div className={styles.column}>
                <Panel
                  tourAnchor="table-verdict"
                  fullHeight
                  title={
                    coachMode === 'live_coach' && ans ? (
                      ans.isAligned ? t('strategy.solver.quiz.aligned') : t('strategy.solver.quiz.offMix')
                    ) : (
                      <PokerTerm term="gto_mix">
                        {loc('Solver comparison and spot brief', 'Сравнение с солвером и обзор спота', 'השוואה לסולבר וסקירת מצב')}
                      </PokerTerm>
                    )
                  }
                  label={t('strategy.solver.quiz.progress', {
                    current: formatNumber(hand.index + 1),
                    total: formatNumber(totalHands),
                  })}
                >
                  {coachMode === 'live_coach' && ans ? (
                    <>
                      <div className={styles.chipRow}>
                        <Chip>
                          <PokerNotation>
                            {evLossVal === 0
                              ? loc('EV vs solver baseline: 0 bb', 'EV против базы солвера: 0 bb', 'EV מול בסיס הסולבר: 0 bb')
                              : t('strategy.solver.quiz.evLoss', {
                                  loss: formatNumber(evLossVal, { maximumFractionDigits: 2 }),
                                })}
                          </PokerNotation>
                        </Chip>
                        {hand.options
                          .filter((o) => o.frequency >= 0.01 || o.label === ans.chosenLabel)
                          .map((opt) => (
                            <Chip key={`mix-${opt.label}`}>
                              <PokerNotation>
                                {`${localizeAction(opt.label)} ${formatNumber(Math.round(opt.frequency * 100))}%${opt.evBb !== null ? ` (${normalizeZero(opt.evBb)} bb)` : ''}`}
                              </PokerNotation>
                            </Chip>
                          ))}
                      </div>

                      {why && (
                        <p className={styles.planBody}>
                          {t(`strategy.explainer.${why.reasonId}` as never, why.params)}
                        </p>
                      )}

                      <div className={styles.verdictActions}>
                        <div className={styles.verdictSecondaryActions}>
                          <Button
                            variant="secondary"
                            onClick={() => {
                              playTableSound('confirm');
                              store.rewindCurrentHand();
                            }}
                          >
                            {t('training.solverTable.rewindBtn')}
                          </Button>
                          {why && (
                            <Button
                              variant="secondary"
                              onClick={() => {
                                playTableSound('confirm');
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
                          )}
                        </div>
                        <div className={styles.verdictPrimaryAction} data-tour="table-next">
                          <Button
                            variant="primary"
                            onClick={() => {
                              playTableSound('card');
                              store.nextHand();
                              emitTourEvent('table.next');
                            }}
                          >
                            {t('strategy.solver.quiz.nextBtn')}
                          </Button>
                        </div>
                      </div>
                    </>
                  ) : (
                    <div className={styles.spotSummary}>
                      <FactTileRow columns={3}>
                        <FactTile label={t('strategy.solver.potLabel')} value={hand.potBb} unit="bb" instant />
                        <FactTile label={t('strategy.solver.stackLabel')} value={hand.stackBb} unit="bb" instant />
                        <FactTile
                          label={<PokerTerm term="spr">SPR</PokerTerm>}
                          value={hand.stackBb / Math.max(1, hand.potBb)}
                          decimals={1}
                          instant
                        />
                      </FactTileRow>
                      <PanelSection
                        label={
                          <PokerTerm term="mdf">
                            {loc('Bet-size price & villain MDF', 'Цена ставок и MDF соперника', 'מחיר הימור ו-MDF יריב')}
                          </PokerTerm>
                        }
                      >
                        <div className={styles.chipRow}>
                          {hand.options
                            .filter((o) => o.kind === 'bet' || o.kind === 'all_in' || o.label.startsWith('Bet') || o.label.startsWith('All-in'))
                            .map((opt) => {
                              const pctMatch = opt.label.match(/(\d+(?:\.\d+)?)%/);
                              const betBb = opt.label.startsWith('All-in')
                                ? hand.stackBb
                                : pctMatch
                                  ? (hand.potBb * Number(pctMatch[1])) / 100
                                  : hand.potBb * 0.5;
                              const potOddsPct = (betBb / (hand.potBb + betBb * 2)) * 100;
                              const mdfPct = (hand.potBb / (hand.potBb + betBb)) * 100;
                              return (
                                <Chip key={`preview-${opt.label}`}>
                                  <PokerNotation>
                                    {`${localizeAction(opt.label)} · Call ${potOddsPct.toFixed(0)}% · MDF ${mdfPct.toFixed(0)}%`}
                                  </PokerNotation>
                                </Chip>
                              );
                            })}
                        </div>
                      </PanelSection>
                      <p className={styles.planBody}>
                        <PokerTerm term="position_oop_ip">
                          {heroIsIp
                            ? loc('You act last (In Position).', 'Вы ходите последним (В позиции).', 'אתה פועל אחרון (במיקום).')
                            : loc('You act first (Out of Position).', 'Вы ходите первым (Без позиции).', 'אתה פועל ראשון (מחוץ למיקום).')}
                        </PokerTerm>{' '}
                        {loc(
                          'Pick an action below to reveal the solver baseline frequencies, the EV comparison and a takeaway.',
                          'Выберите действие ниже, чтобы открыть частоты базы солвера, сравнение EV и вывод.',
                          'בחר פעולה למטה כדי לחשוף את תדירויות בסיס הסולבר, השוואת ה-EV ומסקנה.',
                        )}
                      </p>
                    </div>
                  )}
                </Panel>
              </div>
            </div>
            </>
          );
        })()
      ) : null}
    </div>
  );
}
