import { playTableSound } from '../../../domain/audio/tableAudio';
import { navigateTo } from '../../../domain/shellState';
import {
  type SolverExploitPresetId,
  type SolverLockBucketScopeId,
  type SolverMatrixFilterId,
  type SolverMatrixViewModeId,
} from '../../../domain/solver';
import { summarizeNodeRangeComposition, type NodeCompositionBucketId } from '../../../domain/solver/rangeEvolution';
import { RARE_LINE_SHARE } from '../../../engine-api';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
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
  const { solver, quizStore, board, deadCards, evSummary, inspection, nodePath, selectedHandClass, matrixFilter, matrixViewMode, lockBucketScope, exploitPreset, nodeLocks, baselineGtoEv, canShowDiff, cellMap, gridRows, nodeLockOpen, setNodeLockOpen, customLockPcts, setCustomLockPcts, setMatrixMenu, matrixMenuFeedback, inRangeOnly, setInRangeOnly, hoveredHandClass, setHoveredHandClass, selectedCellCombos } = model;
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
                {evSummary?.outsideTraining && <p className={styles.panelDesc}>{t('strategy.solver.outsideTraining')}</p>}
                {((inspection.lineShare !== undefined && inspection.lineShare < RARE_LINE_SHARE) ||
                  (selectedCellCombos.length > 0 && selectedCellCombos.every((c) => c.rare))) && (
                  <p className={styles.panelDesc}>{t('strategy.solver.rareLine')}</p>
                )}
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
                  {solver.locksApplySignal.value && (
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
                  )}
                  {solver.streetSignal.value === 'river' && (
                    <ChipButton
                      selected={solver.simplifyReportSignal.value !== null}
                      onToggle={() => solver.runSingleSizeSimplification()}
                    >
                      {solver.simplifyRunningSignal.value
                        ? loc('Simplifying...', 'Упрощение...', 'מפשט...')
                        : loc('Simplify to 1 size', 'Упростить до 1 сайзинга', 'פשט לגודל הימור אחד')}
                    </ChipButton>
                  )}
                </div>

                {solver.rangeAdvantageSignal.value && (
                  <PanelSection label={loc('Range & nut advantage', 'Преимущество диапазона и натсов', 'יתרון טווח ונאטס')}>
                    <div className={styles.chipGroup}>
                      <Chip>
                        <PokerNotation>
                          {`${loc('Range eq', 'Эквити', 'אקוויטי')}: OOP ${formatNumber(Math.round(solver.rangeAdvantageSignal.value.oopRangeEquityPct))}% · IP ${formatNumber(Math.round(solver.rangeAdvantageSignal.value.ipRangeEquityPct))}%`}
                        </PokerNotation>
                      </Chip>
                      <Chip>
                        <PokerNotation>
                          {`${loc('Top 10% nuts', 'Топ 10% натсов', '10% נאטס')}: OOP ${formatNumber(Math.round(solver.rangeAdvantageSignal.value.oopNutSharePct))}% · IP ${formatNumber(Math.round(solver.rangeAdvantageSignal.value.ipNutSharePct))}%`}
                        </PokerNotation>
                      </Chip>
                    </div>
                  </PanelSection>
                )}

                {board.length >= 3 && (() => {
                  const comp = summarizeNodeRangeComposition(inspection, board);
                  if (comp.length === 0) return null;
                  const bucketLabel = (id: NodeCompositionBucketId) => {
                    switch (id) {
                      case 'sets_plus': return loc('Sets+', 'Сеты+', 'סטים+');
                      case 'two_pair': return loc('Two pair', 'Две пары', 'זוגיים');
                      case 'top_overpair': return loc('Top/Overpair', 'Топ/Оверпара', 'טופ/אובר');
                      case 'mid_weak_pair': return loc('Mid/Weak pair', 'Сред./слаб. пара', 'זוג בינוני/חלש');
                      case 'draws': return loc('Draws', 'Дро', 'דרואים');
                      case 'air': return loc('Air', 'Воздух', 'אוויר');
                    }
                  };
                  return (
                    <PanelSection
                      label={loc(
                        'Range composition at this node',
                        'Состав диапазона в этом узле',
                        'הרכב הטווח בצומת זה',
                      )}
                    >
                      <div className={styles.chipGroup}>
                        {comp.map((b) => (
                          <Chip key={`comp-${b.id}`}>
                            <PokerNotation>
                              {`${bucketLabel(b.id)} ${formatNumber(Math.round(b.sharePct))}% · ${loc('Bet/Raise', 'Бет/Рейз', 'הימור/העלאה')} ${formatNumber(b.betRaisePct)}%`}
                            </PokerNotation>
                          </Chip>
                        ))}
                      </div>
                    </PanelSection>
                  );
                })()}

                {solver.simplifyReportSignal.value && (
                  <PanelSection label={loc('1-size simplification cost vs full mix', 'Цена упрощения до 1 сайзинга', 'עלות פישוט לגודל אחד מול המיקס המלא')}>
                    <div className={styles.chipGroup}>
                      {solver.simplifyReportSignal.value.options.map((opt) => (
                        <Chip key={opt.betSizePctPot}>
                          <PokerNotation>
                            {`${Math.round(opt.betSizePctPot * 100)}% pot: -${formatNumber(Math.round(opt.evLossPctPot * 100) / 100)}% pot`}
                          </PokerNotation>
                        </Chip>
                      ))}
                    </div>
                  </PanelSection>
                )}

                {solver.locksApplySignal.value && (nodeLockOpen || nodeLocks.length > 0) && (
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
                            : exploitPreset === 'under_bluffs'
                              ? loc(
                                  'Exploit note: against an opponent who under-bluffs, fold medium bluff-catchers to big bets and value-bet thinner when checked to.',
                                  'Эксплойт: против оппонента, который редко блефует, фолдите средние блеф-кетчеры на крупные ставки и тоньше ставьте на валью после чека.',
                                  'ניצול: מול יריב שמבלף מעט מדי, קפל בלוף-קאצ׳רים בינוניים מול הימורים גדולים והמר לערך דק יותר אחרי צ׳ק.',
                                )
                              : exploitPreset === 'never_raises'
                                ? loc(
                                    'Exploit note: against a passive opponent who never raises, bet thinner for value and realize equity cleanly without fearing check-raises.',
                                    'Эксплойт: против пассивного оппонента, который не рейзит, ставьте тоньше на валью и спокойно реализуйте эквити без страха чек-рейза.',
                                    'ניצול: מול יריב פסיבי שלא מעלה, המר לערך דק יותר וממש אקוויטי בלי לחשוש מצ׳ק-רייז.',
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
                        ['under_bluffs', 'strategy.solver.exploit.underBluffs'],
                        ['never_raises', 'strategy.solver.exploit.neverRaises'],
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

                {board.length === 4 && (() => {
                  const heatmap = solver.runoutHeatmapSignal.value;
                  const suits = [
                    { code: 's', glyph: '♠' },
                    { code: 'h', glyph: '♥' },
                    { code: 'd', glyph: '♦' },
                    { code: 'c', glyph: '♣' },
                  ] as const;
                  const blockedSet = new Set([...board, ...deadCards]);
                  const runoutRows = suits.map((s) => ({
                    id: `suit-${s.code}`,
                    cells: RANKS_DESC.map((r) => {
                      const card = `${r}${s.code}`;
                      const isBlocked = blockedSet.has(card);
                      const entry = heatmap?.entriesByCard[card];
                      const deltaText = entry
                        ? `${entry.oopDeltaBb >= 0 ? '+' : ''}${formatNumber(entry.oopDeltaBb, { maximumFractionDigits: 1 })}`
                        : undefined;
                      return {
                        id: card,
                        label: `${r}${s.glyph}`,
                        subLabel: isBlocked ? undefined : deltaText,
                        ariaLabel: isBlocked
                          ? `${formatCardGlyph(card)} (${loc('on board or dead', 'на борде или мёртвая', 'על הלוח או מת')})`
                          : entry
                            ? `${formatCardGlyph(card)} OOP ${entry.oopDeltaBb >= 0 ? '+' : ''}${entry.oopDeltaBb} bb`
                            : formatCardGlyph(card),
                        tone: isBlocked ? ('struck' as const) : (entry?.tone ?? ('neutral' as const)),
                        struck: isBlocked,
                        disabled: isBlocked,
                      };
                    }),
                  }));

                  return (
                    <PanelSection label={t('strategy.solver.runoutImpactHeading')}>
                      <p className={styles.panelDesc}>
                        {heatmap?.source === 'equilibrium'
                          ? loc(
                              'OOP EV shift by river card (bb vs turn average). Click any live card to solve that river.',
                              'Сдвиг EV OOP по карте ривера (бб к среднему по тёрну). Нажмите на карту для расчёта ривера.',
                              'שינוי EV של OOP לפי קלף ריבר (בב׳ מול ממוצע הטרן). לחץ על קלף חי לפתרון הריבר.',
                            )
                          : loc(
                              'Showdown equity shift for OOP by river card (bb vs turn average). Click any live card to solve that river.',
                              'Сдвиг эквити OOP на вскрытии по карте ривера (бб к среднему по тёрну). Нажмите на карту для расчёта ривера.',
                              'שינוי אקוויטי של OOP בשואודאון לפי קלף ריבר (בב׳ מול ממוצע הטרן). לחץ על קלף חי לפתרון הריבר.',
                            )}
                      </p>
                      <HeatGrid
                        variant="runout"
                        compact
                        ariaLabel={t('strategy.solver.runoutImpactHeading')}
                        rows={runoutRows}
                        onActivateCell={(cell) => {
                          if (!cell.disabled && !cell.struck) {
                            void solver.openRiverRunout(cell.id);
                          }
                        }}
                        legend={[
                          {
                            key: 'oop-good',
                            label: loc('Good for OOP', 'Выгодно OOP', 'טוב ל-OOP'),
                            tone: 'okHigh',
                          },
                          {
                            key: 'neutral',
                            label: loc('Neutral', 'Нейтрально', 'ניטרלי'),
                            tone: 'neutral',
                          },
                          {
                            key: 'ip-good',
                            label: loc('Good for IP', 'Выгодно IP', 'טוב ל-IP'),
                            tone: 'overHigh',
                          },
                        ]}
                      />
                      {heatmap && (heatmap.bestForOop.length > 0 || heatmap.bestForIp.length > 0) && (
                        <div className={styles.rulesBar}>
                          <div className={styles.chipGroup}>
                            <Chip>{loc('Best OOP', 'Лучшие OOP', 'הכי טוב ל-OOP')}</Chip>
                            {heatmap.bestForOop.map((r) => (
                              <ChipButton
                                key={`best-oop-${r.card}`}
                                selected={false}
                                onToggle={() => void solver.openRiverRunout(r.card)}
                              >
                                <PokerNotation>
                                  {`${formatCardGlyph(r.card)} ${r.oopDeltaBb >= 0 ? '+' : ''}${formatNumber(r.oopDeltaBb, { maximumFractionDigits: 1 })} bb`}
                                </PokerNotation>
                              </ChipButton>
                            ))}
                          </div>
                          <div className={styles.chipGroup}>
                            <Chip>{loc('Best IP', 'Лучшие IP', 'הכי טוב ל-IP')}</Chip>
                            {heatmap.bestForIp.map((r) => (
                              <ChipButton
                                key={`best-ip-${r.card}`}
                                selected={false}
                                onToggle={() => void solver.openRiverRunout(r.card)}
                              >
                                <PokerNotation>
                                  {`${formatCardGlyph(r.card)} ${r.oopDeltaBb >= 0 ? '+' : ''}${formatNumber(r.oopDeltaBb, { maximumFractionDigits: 1 })} bb`}
                                </PokerNotation>
                              </ChipButton>
                            ))}
                          </div>
                        </div>
                      )}
                    </PanelSection>
                  );
                })()}
              </Panel>
    </>
  );
}
