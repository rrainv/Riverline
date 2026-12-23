import { playTableSound } from '../../../domain/audio/tableAudio';
import { navigateTo } from '../../../domain/shellState';
import {
  type SolverExploitPresetId,
  type SolverLockBucketScopeId,
  type SolverMatrixFilterId,
  type SolverMatrixViewModeId,
} from '../../../domain/solver';
import {
  explainHandClassDecision,
} from '../../../engine-api';
import { addPinnedNote } from '../../../domain/notes/pinboardStore';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { AskTeacherMenu } from '../../kit/explanation-card/AskTeacherMenu';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { HeatGrid } from '../../kit/heat-grid/HeatGrid';
import { MixBar, type MixSegment, type MixSegmentTone } from '../../kit/mix-bar/MixBar';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { Stepper } from '../../kit/stepper/Stepper';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './StrategyRoom.module.css';
import { RANKS_DESC, localizeSolverLabel, type PostflopSolverModel } from './postflopSolverModel';

/** The solved tree, one node at a time. */
export function SolverNodePanel({ model }: { model: PostflopSolverModel }) {
  const { solver, quizStore, street, board, deadCards, evSummary, inspection, nodePath, selectedHandClass, matrixFilter, matrixViewMode, lockBucketScope, exploitPreset, nodeLocks, baselineGtoEv, canShowDiff, cellMap, gridRows, selectedCellCombos, selectedCellSummary, nodeLockOpen, setNodeLockOpen, customLockPcts, setCustomLockPcts, setMatrixMenu, matrixMenuFeedback, inRangeOnly, setInRangeOnly, hoveredHandClass, setHoveredHandClass } = model;
  if (!inspection) return null;
  return (
    <>
              <Panel
                tourAnchor="solver-result"
                title={t('strategy.solver.explorerHeading')}
                tier={{
                  tier: 'estimated',
                  detail: evSummary?.abstractionLabel ?? loc('River, solved', 'Ривер, решено', 'ריבר, נפתר'),
                }}
              >
                <div className={styles.rulesBar}>
                  <div className={styles.chipGroup}>
                    {nodePath.map((step, idx) => (
                      <ChipButton
                        key={`path-${step.nodeId}-${idx}`}
                        selected={idx === nodePath.length - 1}
                        onToggle={() => void solver.navigateToBreadcrumb(idx)}
                      >
                        {localizeSolverLabel(step.label)}
                      </ChipButton>
                    ))}
                  </div>
                </div>

                <PanelSection label={t('strategy.solver.actionsHeading')}>
                  <MixBar
                    wipeKey={inspection.nodeId}
                    segments={inspection.actions
                      .filter((act) => act.frequency > 0.005)
                      .map((act, idx): MixSegment => {
                        const tone: MixSegmentTone =
                          act.kind === 'fold'
                            ? 'fold'
                            : act.kind === 'check' || act.kind === 'call'
                              ? 'call'
                              : act.kind === 'all_in'
                                ? 'raise3'
                                : idx <= 1
                                  ? 'raise1'
                                  : 'raise2';
                        const pct = Math.round(act.frequency * 100);
                        return {
                          id: `solver-mix-${act.actionIndex}`,
                          pct: act.frequency * 100,
                          label: `${localizeSolverLabel(act.label)} ${pct}%`,
                          tone,
                        };
                      })}
                  />
                  <div className={styles.chipGroup}>
                    {inspection.actions.map((act) => (
                      <Button
                        key={`act-${act.actionIndex}`}
                        variant="secondary"
                        disabled={act.isTerminal}
                        onClick={() => void solver.navigateToChild(act.actionIndex)}
                      >
                        {`${localizeSolverLabel(act.label)}: ${formatNumber(Math.round(act.frequency * 100))}%`}
                      </Button>
                    ))}
                  </div>
                </PanelSection>

                <PanelSection label={t('strategy.solver.matrixHeading')}>
                  <div className={styles.rulesBar}>
                    <div className={styles.chipGroup}>
                      {(
                        [
                          ['all', 'strategy.solver.filter.all'],
                          ['bet_raise', 'strategy.solver.filter.betRaise'],
                          ['check_call', 'strategy.solver.filter.checkCall'],
                          ['fold', 'strategy.solver.filter.fold'],
                          ['close_calls', 'strategy.solver.filter.closeCalls'],
                        ] as const
                      ).map(([fid, key]) => (
                        <ChipButton
                          key={fid}
                          selected={matrixFilter === fid}
                          onToggle={() => {
                            solver.matrixFilterSignal.value = fid as SolverMatrixFilterId;
                          }}
                        >
                          {t(key)}
                        </ChipButton>
                      ))}
                      <ChipButton
                        selected={inRangeOnly}
                        onToggle={() => setInRangeOnly((prev) => !prev)}
                      >
                        {loc(
                          `In-range only (${cellMap.size})`,
                          `Только в диапазоне (${cellMap.size})`,
                          `בטווח בלבד (${cellMap.size})`,
                        )}
                      </ChipButton>
                    </div>
                    {canShowDiff && (
                      <SegmentedControl<SolverMatrixViewModeId>
                        ariaLabel={t('strategy.solver.matrixHeading')}
                        value={matrixViewMode}
                        onChange={(v) => {
                          solver.matrixViewModeSignal.value = v;
                        }}
                        options={[
                          { value: 'mix', label: t('strategy.solver.viewMode.mix') },
                          { value: 'diff_vs_gto', label: t('strategy.solver.viewMode.diffVsGto') },
                        ]}
                      />
                    )}
                  </div>

                  <div
                    dir="ltr"
                    onMouseOver={(e) => {
                      const targetEl = e.target as HTMLElement | null;
                      const cellBtn = targetEl?.closest('button, [role="gridcell"]') as HTMLElement | null;
                      if (!cellBtn) return;
                      const aria = cellBtn.getAttribute('aria-label') ?? '';
                      const ariaPrefix = aria.split(':')[0]?.trim() ?? '';
                      if (/^[AKQJT2-9]{2}[so]?$/.test(ariaPrefix)) {
                        if (hoveredHandClass !== ariaPrefix) setHoveredHandClass(ariaPrefix);
                      }
                    }}
                    onMouseLeave={() => setHoveredHandClass(null)}
                    onContextMenu={(e) => {
                      const targetEl = e.target as HTMLElement | null;
                      const cellBtn = targetEl?.closest('button, [role="gridcell"]') as HTMLElement | null;
                      let detected: string | null = cellBtn?.getAttribute('data-cell-id') ?? null;
                      if (!detected && cellBtn) {
                        const aria = cellBtn.getAttribute('aria-label') ?? '';
                        const ariaPrefix = aria.split(':')[0]?.trim() ?? '';
                        if (/^[AKQJT2-9]{2}[so]?$/.test(ariaPrefix)) {
                          detected = ariaPrefix;
                        }
                      }
                      if (!detected && cellBtn) {
                        const txt = cellBtn.textContent?.trim() ?? '';
                        const m = txt.match(/^([AKQJT2-9]{2}[so]?)/);
                        if (m?.[1]) detected = m[1];
                      }
                      const handClass = detected ?? selectedHandClass;
                      if (!handClass) return;
                      e.preventDefault();
                      solver.selectedHandClassSignal.value = handClass;
                      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
                      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
                      const x = Math.max(12, Math.min(e.clientX, vw - 230));
                      const y = Math.max(12, Math.min(e.clientY, vh - 170));
                      setMatrixMenu({ handClass, x, y });
                    }}
                  >
                    <HeatGrid
                      variant="matrix13"
                      ariaLabel={t('strategy.solver.matrixHeading')}
                      rows={gridRows}
                      activeId={selectedHandClass}
                      onActivateCell={(cell) => {
                        solver.selectedHandClassSignal.value = cell.id;
                        setMatrixMenu(null);
                      }}
                    />
                  </div>
                  <div className={styles.matrixColorKey} role="note" aria-label={t('strategy.solver.matrixHeading')}>
                    <span className={styles.matrixColorKeyItem}>
                      <span className={`${styles.matrixColorSwatch} ${styles.swatchBetRaise}`} aria-hidden="true" />
                      <span>{loc('Bet / Raise', 'Бет / Рейз', 'הימור / העלאה')}</span>
                    </span>
                    <span className={styles.matrixColorKeyItem}>
                      <span className={`${styles.matrixColorSwatch} ${styles.swatchCheckCall}`} aria-hidden="true" />
                      <span>{loc('Check / Call', 'Чек / Колл', 'צ׳ק / השוואה')}</span>
                    </span>
                    <span className={styles.matrixColorKeyItem}>
                      <span className={`${styles.matrixColorSwatch} ${styles.swatchFold}`} aria-hidden="true" />
                      <span>{loc('Fold', 'Фолд', 'קיפול')}</span>
                    </span>
                    <span className={styles.matrixColorKeyItem}>
                      <span className={`${styles.matrixColorSwatch} ${styles.swatchClose}`} aria-hidden="true" />
                      <span>{loc('Close ~', 'Близко ~', 'קרוב ~')}</span>
                    </span>
                  </div>
                  {hoveredHandClass && (() => {
                    const hCell = cellMap.get(hoveredHandClass);
                    if (!hCell) return null;
                    const hCombos = inspection.combosByHandClass[hoveredHandClass] ?? [];
                    const suitCounts: Record<string, number> = { s: 0, h: 0, d: 0, c: 0 };
                    for (const bc of board) {
                      const s = bc.slice(-1).toLowerCase();
                      if (suitCounts[s] !== undefined) suitCounts[s] += 1;
                    }
                    const flushSuit = Object.entries(suitCounts).find(([, n]) => n >= 2)?.[0] ?? null;
                    const flushGlyph =
                      flushSuit === 's' ? '♠' : flushSuit === 'h' ? '♥' : flushSuit === 'd' ? '♦' : flushSuit === 'c' ? '♣' : null;
                    const mixSummary = Object.entries(hCell.actionFrequencies)
                      .filter(([, f]) => f >= 0.02)
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 3)
                      .map(([lbl, f]) => `${localizeSolverLabel(lbl)} ${Math.round(f * 100)}%`)
                      .join(' · ');
                    return (
                      <div className={styles.rulesBar} role="status" aria-live="polite">
                        <div className={styles.chipGroup}>
                          <Chip>
                            <PokerNotation>{`X-Ray · ${hCell.handClass}`}</PokerNotation>
                          </Chip>
                          <Chip>
                            <PokerNotation>{`EV ${hCell.evBb} bb`}</PokerNotation>
                          </Chip>
                          <Chip>{mixSummary}</Chip>
                          {flushSuit && flushGlyph && hCombos.some((c) => c.cards.some((card) => card.endsWith(flushSuit))) && (
                            <Chip>
                              {loc(
                                `Blocks ${flushGlyph} flush`,
                                `Блокирует ${flushGlyph} флеш`,
                                `חוסם פלאש ${flushGlyph}`,
                              )}
                            </Chip>
                          )}
                          <Chip>
                            <PokerNotation>{`${hCombos.length} combos`}</PokerNotation>
                          </Chip>
                        </div>
                      </div>
                    );
                  })()}
                  {matrixMenuFeedback && (
                    <p className={styles.matrixContextFeedback} role="status">
                      {matrixMenuFeedback}
                    </p>
                  )}
                </PanelSection>

                {selectedCellSummary && (
                  <PanelSection label={t('strategy.solver.comboInspectorHeading', { hand: selectedCellSummary.handClass })}>
                    <div className={styles.chipGroup}>
                      <Chip>
                        <PokerNotation>{`EV ${selectedCellSummary.evBb} bb`}</PokerNotation>
                      </Chip>
                      {selectedCellSummary.isCloseCall && (
                        <Chip>{t('strategy.solver.closeCallBadge')}</Chip>
                      )}
                      <Button
                        variant="secondary"
                        onClick={() => {
                          const domFreq = Math.round(
                            (selectedCellSummary.actionFrequencies[selectedCellSummary.dominantActionLabel] ?? 0.5) * 100,
                          );
                          const why = explainHandClassDecision({
                            handClass: selectedCellSummary.handClass,
                            position: inspection.player === 0 ? 'OOP' : 'IP',
                            stackBb: solver.effectiveStackBbSignal.value,
                            dominantAction: selectedCellSummary.dominantActionLabel,
                            dominantPct: domFreq,
                            isCloseCall: selectedCellSummary.isCloseCall,
                            street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
                          });
                          addPinnedNote({
                            title: `${selectedCellSummary.handClass} · ${board.join(' ')}`,
                            body: t(`strategy.explainer.${why.reasonId}` as never, why.params),
                            sourceRoom: 'solver',
                            handClass: selectedCellSummary.handClass,
                          });
                        }}
                      >
                        {t('pinboard.pinBtn')}
                      </Button>
                    </div>
                    {(() => {
                      const domFreq = Math.round(
                        (selectedCellSummary.actionFrequencies[selectedCellSummary.dominantActionLabel] ?? 0.5) * 100,
                      );
                      const why = explainHandClassDecision({
                        handClass: selectedCellSummary.handClass,
                        position: inspection.player === 0 ? 'OOP' : 'IP',
                        stackBb: solver.effectiveStackBbSignal.value,
                        dominantAction: selectedCellSummary.dominantActionLabel,
                        dominantPct: domFreq,
                        isCloseCall: selectedCellSummary.isCloseCall,
                        street: board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop',
                      });
                      return (
                        <p className={styles.panelDesc}>
                          {t(`strategy.explainer.${why.reasonId}` as never, why.params)}
                        </p>
                      );
                    })()}
                    <div className={styles.colStack}>
                      {(() => {
                        const grouped = new Map<
                          string,
                          {
                            readonly cardsList: string[];
                            readonly evBb: number;
                            readonly isCloseCall: boolean;
                            readonly mixText: string;
                          }
                        >();
                        for (const c of selectedCellCombos) {
                          const mixText = Object.entries(c.actionFrequencies)
                            .filter(([, f]) => f > 0.01)
                            .map(
                              ([lbl, f]) =>
                                `${localizeSolverLabel(lbl)} ${formatNumber(Math.round(f * 100))}%`,
                            )
                            .join(' · ');
                          const key = `${c.evBb.toFixed(2)}|${mixText}|${c.isCloseCall ? 1 : 0}`;
                          const existing = grouped.get(key);
                          const glyph = c.cards.map(formatCardGlyph).join('');
                          if (existing) {
                            existing.cardsList.push(glyph);
                          } else {
                            grouped.set(key, {
                              cardsList: [glyph],
                              evBb: c.evBb,
                              isCloseCall: c.isCloseCall,
                              mixText,
                            });
                          }
                        }
                        return [...grouped.entries()].map(([key, g]) => (
                          <div key={key} className={styles.rulesBar}>
                            <PokerNotation>
                              {`${g.cardsList.join(' ')} · EV ${g.evBb}bb${g.isCloseCall ? ' (~)' : ''}`}
                            </PokerNotation>
                            {g.mixText}
                          </div>
                        ));
                      })()}
                    </div>
                  </PanelSection>
                )}

                <div className={styles.chipGroup}>
                  <Button
                    variant="primary"
                    onClick={() => {
                      playTableSound('card');
                      quizStore.startNodeQuiz({
                        inspection,
                        board,
                        potBb: inspection.potBb || solver.potBbSignal.value,
                        stackBb: solver.effectiveStackBbSignal.value,
                        lineSummary: nodePath.map((s) => localizeSolverLabel(s.label)).join(' -> '),
                      });
                    }}
                  >
                    {t('strategy.solver.quiz.launchBtn')}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      playTableSound('card');
                      void import('../../../domain/training').then((m) => {
                        m.queueSandboxSpot({
                          handClass: selectedHandClass ?? 'AKs',
                          board: [...board],
                          potBb: inspection.potBb || solver.potBbSignal.value,
                          stackBb: solver.effectiveStackBbSignal.value,
                          position: inspection.player === 0 ? 'BB' : 'BTN',
                        });
                        m.getSharedTrainingStore().setActiveView('sandbox');
                        navigateTo('training');
                      });
                    }}
                  >
                    {loc('Play this spot', 'Сыграть этот спот', 'שחק את הספוט')}
                  </Button>
                  <ChipButton
                    selected={nodeLockOpen || nodeLocks.length > 0}
                    onToggle={() => setNodeLockOpen((v) => !v)}
                  >
                    {nodeLocks.length > 0
                      ? loc(`Locked actions (${nodeLocks.length})`, `Закреплённые действия (${nodeLocks.length})`, `פעולות נעולות (${nodeLocks.length})`)
                      : nodeLockOpen
                        ? loc('Hide opponent mistakes', 'Скрыть ошибки соперника', 'הסתר טעויות יריב')
                        : loc('Opponent mistakes', 'Ошибки соперника', 'טעויות יריב')}
                  </ChipButton>
                </div>

                {(nodeLockOpen || nodeLocks.length > 0) && (
                  <PanelSection label={t('strategy.solver.exploit.heading')}>
                  {exploitPreset !== 'gto' && (
                    <p className={styles.panelDesc}>
                      {exploitPreset === 'calling_station'
                        ? loc(
                            'Exploit note: against a calling station, cut pure bluffs and widen thin value bets because fold equity collapses.',
                            'Эксплойт: против коллера уберите чистые блефы и расширьте тонкое валью, так как фолд-эквити падает.',
                            'ניצול: מול קולינג סטיישן צמצם בלופים נקיים והרחב הימורי ערך דקים כי הפולד-אקוויטי נמוך.',
                          )
                        : exploitPreset === 'nit'
                          ? loc(
                              'Exploit note: against a tight player who over-folds, widen bluffs with key blockers and fold marginal bluff-catchers vs big bets.',
                              'Эксплойт: против нита расширьте блефы с ключевыми блокерами и чаще фолдите средние блеф-кетчеры против крупных ставок.',
                              'ניצול: מול שחקן הדוק הרחב בלופים עם בלוקרים מרכזיים וקפל יותר בלוף-קאצ׳רים גבוליים מול הימורים גדולים.',
                            )
                          : exploitPreset === 'maniac'
                            ? loc(
                                'Exploit note: against an overly aggressive opponent, trap more strong hands and call down wider with bluff-catchers.',
                                'Эксплойт: против агрессивного оппонента чаще слоуплейте сильные руки и шире коллируйте с блеф-кетчерами.',
                                'ניצול: מול יריב אגרסיבי מדי בצע יותר טראפינג עם ידיים חזקות והשווה רחב יותר עם בלוף-קאצ׳רים.',
                              )
                            : loc(
                                'Exploit note: tuned for a typical recreational pool that under-bluffs rivers and over-calls flops.',
                                'Эксплойт: подстройка под типичный рекреационный пул, который недоблефовывает ривер и перекалывает флоп.',
                                'ניצול: מותאם לפול חובבני טיפוסי שנוטה להשוות יותר מדי בפלופ ולבלף פחות מדי בריבר.',
                              )}
                    </p>
                  )}
                  <div className={styles.chipGroup}>
                    {(
                      [
                        ['gto', 'strategy.solver.exploit.gto'],
                        ['realistic_rec', 'strategy.solver.exploit.realisticRec'],
                        ['calling_station', 'strategy.solver.exploit.station'],
                        ['nit', 'strategy.solver.exploit.nit'],
                        ['maniac', 'strategy.solver.exploit.maniac'],
                      ] as const
                    ).map(([pid, key]) => (
                      <ChipButton
                        key={pid}
                        selected={exploitPreset === pid}
                        onToggle={() => void solver.applyExploitPreset(pid as SolverExploitPresetId)}
                      >
                        {t(key)}
                      </ChipButton>
                    ))}
                    {nodeLocks.length > 0 && (
                      <Button variant="secondary" onClick={() => void solver.clearNodeLocks()}>
                        {t('strategy.solver.exploit.clear')}
                      </Button>
                    )}
                    {nodeLocks.length > 0 && baselineGtoEv && evSummary && (
                      <Chip>
                        <PokerNotation>
                          {t('strategy.solver.exploit.deltaEv', {
                            delta: `${evSummary.oopEvBb - baselineGtoEv.oopEvBb >= 0 ? '+' : ''}${formatNumber(Math.round((evSummary.oopEvBb - baselineGtoEv.oopEvBb) * 100) / 100)}`,
                          })}
                        </PokerNotation>
                      </Chip>
                    )}
                  </div>

                  <div className={styles.chipGroup}>
                    {(
                      [
                        ['all', 'strategy.solver.exploit.bucketAll'],
                        ['strong', 'strategy.solver.exploit.bucketStrong'],
                        ['medium', 'strategy.solver.exploit.bucketMedium'],
                        ['weak', 'strategy.solver.exploit.bucketWeak'],
                      ] as const
                    ).map(([bid, key]) => (
                      <ChipButton
                        key={bid}
                        selected={lockBucketScope === bid}
                        onToggle={() => {
                          solver.lockBucketScopeSignal.value = bid as SolverLockBucketScopeId;
                        }}
                      >
                        {t(key)}
                      </ChipButton>
                    ))}
                  </div>

                  <div className={styles.rulesControls}>
                    {inspection.actions.map((act, idx) => (
                      <Stepper
                        key={`lock-pct-${act.actionIndex}`}
                        label={localizeSolverLabel(act.label)}
                        ariaLabel={localizeSolverLabel(act.label)}
                        value={customLockPcts[idx] ?? Math.round(act.frequency * 100)}
                        onChange={(v) => {
                          setCustomLockPcts((prev) => {
                            const next = inspection.actions.map((a, i) => prev[i] ?? Math.round(a.frequency * 100));
                            next[idx] = v;
                            return next;
                          });
                        }}
                        min={0}
                        max={100}
                        step={5}
                        unit="%"
                      />
                    ))}
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const raw = inspection.actions.map((a, i) => customLockPcts[i] ?? Math.round(a.frequency * 100));
                        const total = raw.reduce((s, v) => s + Math.max(0, v), 0);
                        const weights =
                          total > 0
                            ? raw.map((v) => Math.max(0, v) / total)
                            : inspection.actions.map(() => 1 / Math.max(1, inspection.actions.length));
                        void solver.setCustomNodeLock(inspection.nodeId, weights, lockBucketScope);
                      }}
                    >
                      {t('strategy.solver.exploit.applyCustomBtn')}
                    </Button>
                  </div>
                  </PanelSection>
                )}

                {inspection && inspection.actions.length > 0 && (() => {
                  const sortedActs = [...inspection.actions].sort((a, b) => b.frequency - a.frequency);
                  const topAct = sortedActs[0]!;
                  const potBbVal = solver.potBbSignal.value;
                  const stackBbVal = solver.effectiveStackBbSignal.value;
                  return (
                    <PanelSection label={loc('Ask the Teacher', 'Спросить тренера', 'שאל את המאמן')}>
                      <AskTeacherMenu
                        facts={{
                          street: street === 'flop' ? 'flop' : street === 'turn' ? 'turn' : 'river',
                          heroHand: selectedHandClass ?? (inspection.player === 0 ? 'OOP range' : 'IP range'),
                          potBb: potBbVal,
                          spr: potBbVal > 0 ? stackBbVal / potBbVal : undefined,
                          chosenAction: localizeSolverLabel(topAct.label),
                          bestAction: localizeSolverLabel(topAct.label),
                          measuredErrorBb: (evSummary?.exploitabilityPctPot ?? 0.5) * potBbVal * 0.01,
                          tier: 'estimated',
                          bestActionFreqPct: topAct.frequency * 100,
                        }}
                      />
                    </PanelSection>
                  );
                })()}

                {board.length === 4 && (
                  <PanelSection
                    label={loc(
                      'River explorer ribbon (click any card to solve river)',
                      'Лента риверов (нажмите на карту для расчёта)',
                      'סרט ריברים (לחץ על קלף לפתרון ריבר)',
                    )}
                  >
                    <div className={styles.chipGroup} dir="ltr">
                      {RANKS_DESC.flatMap((r) =>
                        (['s', 'h', 'd', 'c'] as const).map((s) => `${r}${s}`),
                      )
                        .filter((c) => !deadCards.includes(c))
                        .map((card) => (
                          <ChipButton
                            key={`ribbon-${card}`}
                            selected={false}
                            onToggle={() => solver.openRiverRunout(card)}
                          >
                            <PokerNotation>{formatCardGlyph(card)}</PokerNotation>
                          </ChipButton>
                        ))}
                    </div>
                  </PanelSection>
                )}

                {evSummary?.riverRunouts && evSummary.riverRunouts.length > 0 && (
                  <PanelSection label={t('strategy.solver.runoutImpactHeading')}>
                    <div className={styles.colStack}>
                      {evSummary.riverRunouts.slice(0, 6).map((r) => (
                        <div key={`runout-${r.riverCard}`} className={styles.rulesBar}>
                          <PokerNotation>
                            {`${formatCardGlyph(r.riverCard)} · OOP ${r.oopEvBb} bb (${r.oopDeltaBb >= 0 ? '+' : ''}${r.oopDeltaBb} bb)`}
                          </PokerNotation>
                          <Button
                            variant="secondary"
                            onClick={() => solver.openRiverRunout(r.riverCard)}
                          >
                            {t('strategy.solver.openRiverBtn')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </PanelSection>
                )}
              </Panel>
    </>
  );
}
