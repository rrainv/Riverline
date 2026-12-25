import { playTableSound } from '../../../domain/audio/tableAudio';
import { classifyBoardTexture } from '../../../domain/equity/boardTexture';
import {
  type SolverBetMenuPresetId,
} from '../../../domain/solver';
import { exportSpotSnapshotPng } from '../../kit/snapshot-card/exportSpotPng';
import {
  allVillainProfilesSignal,
  saveVillainProfile,
} from '../../../domain/profiles/villainProfiles';
import { formatNumber, loc, t } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { decodeSpotCode, encodeSpotCode } from '../../../domain/solver/spotCode';
import { parsePlayerHandInput, toggleRangeClass } from '../../../domain/shorthand';
import { getSharedEngineClient, PREFLOP_MATRIX_RANKS } from '../../../engine-api';
import { HeatGrid } from '../../kit/heat-grid/HeatGrid';
import { Button } from '../../kit/button/Button';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { FactTile, FactTileRow } from '../../kit/fact-tile/FactTile';
import { TextField } from '../../kit/input/TextField';
import { Panel, PanelSection } from '../../kit/panel/Panel';
import { PokerTerm } from '../../kit/hover-card/SmartHoverCard';
import { ProgressBar } from '../../kit/progress-bar/ProgressBar';
import { PlayingCard } from '../../kit/playing-card/PlayingCard';
import { Stepper } from '../../kit/stepper/Stepper';
import { formatCardGlyph } from '../equity/equityFormatters';
import styles from './StrategyRoom.module.css';
import { SolverEngineStrip } from './SolverEngineStrip';
import { localizeSolverLabel, type PostflopSolverModel } from './postflopSolverModel';

const READY_SPOTS = [
  { street: 'flop', board: ['As', '7d', '2c'], oop: 'AA, AKs, AQs, KQs, 77, QJs, 98s', ip: 'AJo, ATo, KJs, QJs, JJ, TT, 87s', potBb: 6, stackBb: 45 },
  { street: 'turn', board: ['Js', '9s', '5d', '2c'], oop: 'QQ, JJ, 99, AJs, KJs, QTs, AsKs, 87s', ip: 'AA, KK, TT, AJs, KQs, AsQs, Th9h', potBb: 16, stackBb: 42 },
  { street: 'river', board: ['Ks', 'Qd', '7c', '2h', '4s'], oop: 'QQ, JJ, TT, AQo, KJs', ip: 'KK, AA, AKs, QJs, 98s', potBb: 18, stackBb: 40 },
  { street: 'river', board: ['As', 'Kc', '8d', '3h', '6s'], oop: 'AA, KK, AKs, AQs, KQs, QJs', ip: 'QQ, JJ, TT, AQs, AJs, KJs, T9s', potBb: 24, stackBb: 76 },
  { street: 'river', board: ['Qc', '8h', '4d', '4s', '2c'], oop: 'AQo, KQo, JJ, TT, 99', ip: 'QQ, 88, AQs, KQs, JTs, 76s, 65s', potBb: 20, stackBb: 30 },
] as const;

/** The range as written, shown as the 13 by 13 grid. A click adds or removes a hand. */
function RangeGrid({ label, text, deadCards, onChange }: {
  readonly label: string;
  readonly text: string;
  readonly deadCards: readonly string[];
  readonly onChange: (next: string) => void;
}) {
  const parsed = parsePlayerHandInput(text, { engine: getSharedEngineClient(), deadCards: [...deadCards] });
  const inRange: ReadonlySet<string> = parsed.ok && parsed.kind === 'range' ? parsed.handClasses : new Set();
  const rows = PREFLOP_MATRIX_RANKS.map((rowRank, r) => ({
    id: rowRank,
    cells: PREFLOP_MATRIX_RANKS.map((colRank, c) => {
      const id = r === c ? `${rowRank}${colRank}` : r < c ? `${rowRank}${colRank}s` : `${colRank}${rowRank}o`;
      return {
        id,
        label: id,
        ariaLabel: `${label}: ${id}`,
        matrixState: inRange.has(id) ? ('yours' as const) : undefined,
      };
    }),
  }));
  return (
    <HeatGrid
      variant="matrix13"
      compact
      ariaLabel={label}
      rows={rows}
      onActivateCell={(cell) => onChange(toggleRangeClass(text, cell.id, inRange))}
    />
  );
}

/** The spot to solve: board, ranges, sizes and the run controls. */
export function SolverConfigPanel({ model }: { model: PostflopSolverModel }) {
  const { solver, street, board, deadCards, pendingConf, status, progress, evSummary, inspection, selectedCellSummary, solverTeacher, setBoardPickerSlot, setDeadPickerOpen, advancedOpen, setAdvancedOpen, spotShareMsg, setSpotShareMsg, importCodeOpen, setImportCodeOpen, importCodeDraft, setImportCodeDraft, rangePresetTarget, setRangePresetTarget, saveRangeOpen, setSaveRangeOpen, saveRangeName, setSaveRangeName, explHistory, onDrillTexture } = model;
  return (
    <>
            {pendingConf && (
              <Panel
                title={t('strategy.solver.confirmHeading', { room: pendingConf.sourceRoomLabel })}
                tier={{ tier: 'estimated', detail: t('strategy.solver.confirmTier') }}
              >
                <p className={styles.panelDesc}>
                  <PokerNotation>{pendingConf.summaryLine}</PokerNotation>
                </p>
                <div className={styles.rulesControls}>
                  <Button variant="primary" onClick={() => void solver.confirmAndSolve()}>
                    {t('strategy.solver.confirmSolveBtn')}
                  </Button>
                  <Button variant="secondary" onClick={() => solver.dismissConfirmation()}>
                    {t('strategy.solver.editFirstBtn')}
                  </Button>
                </div>
              </Panel>
            )}

            <Panel
              title={<PokerTerm term="dcfr">{t('strategy.solver.workbenchHeading')}</PokerTerm>}
              tier={{
                tier: 'estimated',
                detail:
                  evSummary?.exploitabilityPctPot !== null && evSummary?.exploitabilityPctPot !== undefined
                    ? t('strategy.solver.tierDetail', {
                        pct: formatNumber(evSummary.exploitabilityPctPot, { maximumFractionDigits: 2 }),
                      })
                    : t(status === 'solved' ? 'strategy.solver.status.solved' : 'strategy.solver.idleTier'),
              }}
            >
              <PanelSection label={t('strategy.solver.templatesLabel')}>
                <div className={styles.chipGroup} data-tour="solver-templates">
                  {READY_SPOTS.map((spot) => (
                    <ChipButton
                      key={spot.board.join('')}
                      selected={spot.board.join('') === board.join('')}
                      onToggle={() => {
                        solver.streetSignal.value = spot.street;
                        solver.boardSignal.value = [...spot.board];
                        solver.oopRangeTextSignal.value = spot.oop;
                        solver.ipRangeTextSignal.value = spot.ip;
                        solver.potBbSignal.value = spot.potBb;
                        solver.effectiveStackBbSignal.value = spot.stackBb;
                      }}
                    >
                      <PokerNotation>{spot.board.map(formatCardGlyph).join(' ')}</PokerNotation>
                    </ChipButton>
                  ))}
                </div>
              </PanelSection>
              <div className={styles.rulesControls}>
                <SegmentedControl<'flop' | 'turn' | 'river'>
                  ariaLabel={t('strategy.solver.streetAria')}
                  value={street}
                  onChange={(s) => {
                    solver.streetSignal.value = s;
                    if (s !== 'river') {
                      solver.riverPlayersSignal.value = 2;
                    }
                    if (s === 'flop' && board.length > 3) {
                      solver.boardSignal.value = board.slice(0, 3);
                    } else if (s === 'turn' && board.length > 4) {
                      solver.boardSignal.value = board.slice(0, 4);
                    }
                  }}
                  options={[
                    { value: 'flop', label: t('recorder.street.flop') },
                    { value: 'turn', label: t('recorder.street.turn') },
                    { value: 'river', label: t('recorder.street.river') },
                  ]}
                />
                {street === 'river' && (
                  <SegmentedControl<'2p' | '3p'>
                    ariaLabel={loc('Players in river spot', 'Игроки в споте на ривере', 'שחקנים בספוט ריבר')}
                    value={solver.riverPlayersSignal.value === 3 ? '3p' : '2p'}
                    onChange={(p) => {
                      solver.riverPlayersSignal.value = p === '3p' ? 3 : 2;
                    }}
                    options={[
                      { value: '2p', label: loc('2P', '2 игр.', '2 שחק׳') },
                      { value: '3p', label: loc('3P', '3 игр.', '3 שחק׳') },
                    ]}
                  />
                )}
                {street === 'turn' && (
                  <SegmentedControl<'fast' | 'exact'>
                    ariaLabel={t('strategy.solver.turnAccuracyAria')}
                    value={solver.turnAccuracySignal.value}
                    onChange={(acc) => {
                      solver.turnAccuracySignal.value = acc;
                    }}
                    options={[
                      { value: 'fast', label: t('strategy.solver.turnAccuracyFast') },
                      { value: 'exact', label: t('strategy.solver.turnAccuracyExact') },
                    ]}
                  />
                )}
                <Stepper
                  label={t('strategy.solver.potLabel')}
                  ariaLabel={t('strategy.solver.potLabel')}
                  value={solver.potBbSignal.value}
                  onChange={(v) => {
                    solver.potBbSignal.value = v;
                  }}
                  min={1}
                  max={500}
                  step={0.5}
                  unit="bb"
                />
                <Stepper
                  label={t('strategy.solver.stackLabel')}
                  ariaLabel={t('strategy.solver.stackLabel')}
                  value={solver.effectiveStackBbSignal.value}
                  onChange={(v) => {
                    solver.effectiveStackBbSignal.value = v;
                  }}
                  min={1}
                  max={500}
                  step={0.5}
                  unit="bb"
                />
              </div>

              {/* Live Felt Mini-Table Hero */}
              <div
                className={
                  status === 'running'
                    ? `${styles.solverHeroFelt} ${styles.solverHeroFeltRunning}`
                    : styles.solverHeroFelt
                }
              >
                <div className={styles.solverHeroSeats}>
                  <PokerTerm term="position_oop_ip">
                    <span
                      className={
                        inspection?.player === 0
                          ? `${styles.solverSeatPill} ${styles.solverSeatActive}`
                          : styles.solverSeatPill
                      }
                    >
                      {loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)')}
                    </span>
                  </PokerTerm>
                  <div className={styles.solverHeroCenter}>
                    <div className={styles.solverHeroPotRow}>
                      <span className={styles.solverPotChip}>
                        {t('strategy.solver.potLabel')}:{' '}
                        <PokerNotation>{`${formatNumber(inspection?.potBb || solver.potBbSignal.value)} bb`}</PokerNotation>
                      </span>
                      <span className={styles.solverStackChip}>
                        {t('strategy.solver.stackLabel')}:{' '}
                        <PokerNotation>{`${formatNumber(solver.effectiveStackBbSignal.value)} bb`}</PokerNotation>
                      </span>
                    </div>
                    <div className={styles.solverFeltCards} dir="ltr">
                      {Array.from({ length: street === 'flop' ? 3 : street === 'turn' ? 4 : 5 }).map((_, idx) => {
                        const card = board[idx];
                        return (
                          <button
                            key={`board-slot-${idx}`}
                            type="button"
                            className={styles.solverCardSlotBtn}
                            aria-label={t('equity.board.slotTitle', { slot: idx + 1 })}
                            onClick={() => setBoardPickerSlot(idx)}
                          >
                            {card ? (
                              <PlayingCard card={card} size="large" />
                            ) : (
                              <span className={styles.solverEmptySlot}>+</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <PokerTerm term="position_oop_ip" align="end">
                    <span
                      className={
                        inspection?.player === 1
                          ? `${styles.solverSeatPill} ${styles.solverSeatActive}`
                          : styles.solverSeatPill
                      }
                    >
                      {loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)')}
                    </span>
                  </PokerTerm>
                </div>
              </div>

              <div className={styles.rangePair}>
                <div className={styles.rangeFieldGroup}>
                  <span className={styles.rangeFieldLabel}>
                    <PokerTerm term="position_oop_ip">
                      {t('strategy.solver.oopRangeLabel')}
                    </PokerTerm>
                  </span>
                  <TextField
                    ariaLabel={t('strategy.solver.oopRangeLabel')}
                    value={solver.oopRangeTextSignal.value}
                    placeholder="QQ, JJ, TT, AQo, KJs"
                    ltrInput
                    onValueChange={(v) => {
                      solver.oopRangeTextSignal.value = v;
                    }}
                  />
                </div>
                <div className={styles.rangeFieldGroup}>
                  <span className={styles.rangeFieldLabel}>
                    <PokerTerm term="position_oop_ip">
                      {t('strategy.solver.ipRangeLabel')}
                    </PokerTerm>
                  </span>
                  <TextField
                    ariaLabel={t('strategy.solver.ipRangeLabel')}
                    value={solver.ipRangeTextSignal.value}
                    placeholder="KK, AA, AKs, QJs, 98s"
                    ltrInput
                    onValueChange={(v) => {
                      solver.ipRangeTextSignal.value = v;
                    }}
                  />
                </div>
              </div>
              {street === 'river' && solver.riverPlayersSignal.value === 3 && (
                <div className={styles.rangeFieldGroup}>
                  <span className={styles.rangeFieldLabel}>
                    {loc('Middle player (P2) range', 'Диапазон среднего игрока (P2)', 'טווח שחקן אמצעי (P2)')}
                  </span>
                  <TextField
                    ariaLabel={loc('Middle player (P2) range', 'Диапазон среднего игрока (P2)', 'טווח שחקן אמצעי (P2)')}
                    value={solver.thirdRangeTextSignal.value}
                    placeholder="AA, KK, QQ, AKs, KQs, QJs, JTs"
                    ltrInput
                    onValueChange={(v) => {
                      solver.thirdRangeTextSignal.value = v;
                    }}
                  />
                </div>
              )}

              <div className={styles.solverActionRow} data-tour="solver-solve">
                {status === 'running' ? (
                  <Button variant="secondary" onClick={() => solver.cancelSolve()}>
                    {t('strategy.solver.cancelBtn')}
                  </Button>
                ) : (
                  <Button
                    variant={status === 'solved' || pendingConf ? 'secondary' : 'primary'}
                    onClick={() => {
                      playTableSound('card');
                      void solver.confirmAndSolve();
                    }}
                  >
                    {t('strategy.solver.solveBtn')}
                  </Button>
                )}
                <Button variant="secondary" onClick={() => setAdvancedOpen((prev) => !prev)}>
                  {advancedOpen
                    ? loc('Hide options', 'Скрыть', 'הסתר')
                    : loc('Options', 'Настройки', 'אפשרויות')}
                </Button>
              </div>

              <div className={`${styles.rangePair} ${styles.rangeGrids}`}>
                  <RangeGrid
                    label={t('strategy.solver.oopRangeLabel')}
                    text={solver.oopRangeTextSignal.value}
                    deadCards={board}
                    onChange={(v) => {
                      solver.oopRangeTextSignal.value = v;
                    }}
                  />
                  <RangeGrid
                    label={t('strategy.solver.ipRangeLabel')}
                    text={solver.ipRangeTextSignal.value}
                    deadCards={board}
                    onChange={(v) => {
                      solver.ipRangeTextSignal.value = v;
                    }}
                  />
              </div>

              {advancedOpen && (
                <div className={styles.solverAdvancedBox}>
                  <div className={styles.rulesControls}>
                <SegmentedControl<SolverBetMenuPresetId>
                  ariaLabel={t('strategy.solver.menuAria')}
                  value={solver.betMenuPresetSignal.value}
                  onChange={(m) => {
                    solver.betMenuPresetSignal.value = m;
                  }}
                  options={[
                    { value: 'lean', label: t('strategy.solver.menu.lean') },
                    { value: 'standard', label: t('strategy.solver.menu.standard') },
                    { value: 'rich', label: t('strategy.solver.menu.rich') },
                  ]}
                />
                    <Stepper
                      label={t('strategy.solver.rakePctLabel')}
                      ariaLabel={t('strategy.solver.rakePctLabel')}
                      value={solver.rakePctSignal.value}
                      onChange={(v) => {
                        solver.rakePctSignal.value = v;
                      }}
                      min={0}
                      max={15}
                      step={0.5}
                      unit="%"
                    />
                    <Stepper
                      label={t('strategy.solver.rakeCapLabel')}
                      ariaLabel={t('strategy.solver.rakeCapLabel')}
                      value={solver.rakeCapBbSignal.value}
                      onChange={(v) => {
                        solver.rakeCapBbSignal.value = v;
                      }}
                      min={0}
                      max={20}
                      step={0.5}
                      unit="bb"
                    />
                    {street !== 'flop' && (
                      <>
                        <Stepper
                          label={loc('OOP Bubble Factor', 'Баббл-фактор OOP', 'מקדם בועה OOP')}
                          ariaLabel={loc('OOP Bubble Factor', 'Баббл-фактор OOP', 'מקדם בועה OOP')}
                          value={solver.oopBubbleFactorSignal.value}
                          onChange={(v) => {
                            solver.oopBubbleFactorSignal.value = Math.round(v * 10) / 10;
                          }}
                          min={1}
                          max={3}
                          step={0.1}
                          unit="x"
                        />
                        <Stepper
                          label={loc('IP Bubble Factor', 'Баббл-фактор IP', 'מקדם בועה IP')}
                          ariaLabel={loc('IP Bubble Factor', 'Баббл-фактор IP', 'מקדם בועה IP')}
                          value={solver.ipBubbleFactorSignal.value}
                          onChange={(v) => {
                            solver.ipBubbleFactorSignal.value = Math.round(v * 10) / 10;
                          }}
                          min={1}
                          max={3}
                          step={0.1}
                          unit="x"
                        />
                      </>
                    )}
                    <Button variant="secondary" onClick={() => solver.syncFromGameSettings()}>
                      {t('strategy.solver.syncGameSettingsBtn')}
                    </Button>
                    {onDrillTexture && board.length >= 3 && (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          const tags = classifyBoardTexture(board.slice(0, 3));
                          const tex = tags.includes('monotone')
                            ? 'monotone'
                            : tags.includes('paired')
                              ? 'paired'
                              : tags.includes('connected')
                                ? 'wet'
                                : 'dry';
                          onDrillTexture(tex);
                        }}
                      >
                        {t('training.drill.drill10Btn')}
                      </Button>
                    )}
                  </div>
                  <div className={styles.solverDeadRow}>
                    {deadCards.map((dc) => (
                      <button
                        key={`dead-${dc}`}
                        type="button"
                        className={styles.solverDeadCardBtn}
                        aria-label={t('strategy.solver.removeDeadAria', { card: dc })}
                        onClick={() => solver.removeDeadCard(dc)}
                      >
                        <PlayingCard card={dc} size="mini" />
                      </button>
                    ))}
                    <Button variant="secondary" onClick={() => setDeadPickerOpen(true)}>
                      {t('strategy.solver.addDeadCardBtn')}
                    </Button>
                  </div>
                <div className={styles.chipGroup}>
                  <SegmentedControl<'oop' | 'ip'>
                    ariaLabel={loc('Which range', 'Какой диапазон', 'איזה טווח')}
                    value={rangePresetTarget}
                    onChange={(v) => setRangePresetTarget(v)}
                    options={[
                      { value: 'oop', label: loc('First (OOP)', 'Первый (OOP)', 'ראשון (OOP)') },
                      { value: 'ip', label: loc('Last (IP)', 'Последний (IP)', 'אחרון (IP)') },
                    ]}
                  />
                  {allVillainProfilesSignal.value.slice(0, 8).map((prof) => (
                      <ChipButton
                        key={prof.id}
                        selected={false}
                        onToggle={() => {
                          playTableSound('confirm');
                          if (rangePresetTarget === 'oop') {
                            solver.oopRangeTextSignal.value = prof.rangeText;
                          } else {
                            solver.ipRangeTextSignal.value = prof.rangeText;
                          }
                        }}
                      >
                        <PokerNotation>{prof.name}</PokerNotation>
                      </ChipButton>
                  ))}
                  <ChipButton
                    selected={saveRangeOpen}
                    onToggle={() => {
                      setSaveRangeOpen((prev) => !prev);
                      setSaveRangeName('');
                    }}
                  >
                    {loc('+ Save range', '+ Сохранить диапазон', '+ שמור טווח')}
                  </ChipButton>
                </div>
                {saveRangeOpen && (
                  <div className={styles.solverShareRow}>
                    <TextField
                      ariaLabel={loc('Name for this range', 'Название диапазона', 'שם לטווח')}
                      value={saveRangeName}
                      placeholder={loc('Name for this range', 'Название диапазона', 'שם לטווח')}
                      onValueChange={setSaveRangeName}
                    />
                    <Button
                      variant="primary"
                      onClick={() => {
                        const rangeVal =
                          rangePresetTarget === 'oop'
                            ? solver.oopRangeTextSignal.value
                            : solver.ipRangeTextSignal.value;
                        if (saveRangeName.trim() && rangeVal.trim()) {
                          saveVillainProfile(saveRangeName.trim(), rangeVal.trim());
                          setSaveRangeOpen(false);
                          setSaveRangeName('');
                        }
                      }}
                    >
                      {loc('Save preset', 'Сохранить', 'שמור')}
                    </Button>
                  </div>
                )}
                  <div className={styles.rulesControls}>
                <Button
                  variant="secondary"
                  onClick={() => {
                    try {
                      const code = encodeSpotCode({
                        street: solver.streetSignal.value,
                        board: solver.boardSignal.value,
                        potBb: solver.potBbSignal.value,
                        effectiveStackBb: solver.effectiveStackBbSignal.value,
                        oopRange: solver.oopRangeTextSignal.value,
                        ipRange: solver.ipRangeTextSignal.value,
                      });
                      void navigator.clipboard?.writeText(code)?.catch(() => {});
                      setSpotShareMsg(loc('Copied', 'Скопировано', 'הועתק'));
                      window.setTimeout(() => setSpotShareMsg(null), 2600);
                    } catch {
                      setSpotShareMsg(loc('Copy failed', 'Ошибка', 'שגיאה'));
                    }
                  }}
                >
                  {spotShareMsg ?? loc('Share', 'Поделиться', 'שתף')}
                </Button>
                {inspection && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      const actions = inspection.actions
                        .filter((a) => a.frequency > 0.01)
                        .map((a) => ({
                          label: localizeSolverLabel(a.label),
                          pct: a.frequency * 100,
                          tone: (a.kind === 'fold'
                            ? 'fold'
                            : a.kind === 'check' || a.kind === 'call'
                              ? 'check'
                              : a.kind === 'all_in'
                                ? 'raise'
                                : 'bet') as 'raise' | 'bet' | 'check' | 'fold',
                        }));
                      void exportSpotSnapshotPng({
                        title: loc(`${inspection.player === 0 ? 'OOP' : 'IP'} to act`, `Ход: ${inspection.player === 0 ? 'OOP' : 'IP'}`, `תור: ${inspection.player === 0 ? 'OOP' : 'IP'}`),
                        subtitle: loc(`Pot ${solver.potBbSignal.value} bb · Stack ${solver.effectiveStackBbSignal.value} bb`, `Банк ${solver.potBbSignal.value} bb · Стек ${solver.effectiveStackBbSignal.value} bb`, `קופה ${solver.potBbSignal.value} bb · סטאק ${solver.effectiveStackBbSignal.value} bb`),
                        tierLabel:
                          evSummary?.exploitabilityPctPot != null
                            ? `Estimated (${evSummary.exploitabilityPctPot.toFixed(2)}% pot)`
                            : 'Estimated',
                        board,
                        heroHand: selectedCellSummary?.handClass,
                        potLabel: `Pot ${solver.potBbSignal.value} bb · SPR ${(
                          solver.effectiveStackBbSignal.value / Math.max(1, solver.potBbSignal.value)
                        ).toFixed(1)}`,
                        caption: solverTeacher.message,
                        actions,
                        fileName: `riverline-spot-${board.join('') || 'board'}.png`,
                      }).then((ok) => {
                        if (ok) {
                          setSpotShareMsg(loc('PNG saved', 'PNG сохранён', 'PNG נשמר'));
                          window.setTimeout(() => setSpotShareMsg(null), 2600);
                        }
                      });
                    }}
                  >
                    {loc('PNG', 'PNG', 'PNG')}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  onClick={() => {
                    setImportCodeOpen((prev) => !prev);
                    setImportCodeDraft('');
                  }}
                >
                  {importCodeOpen
                    ? loc('Cancel', 'Отмена', 'ביטול')
                    : loc('Load', 'Загрузить', 'טען')}
                </Button>
                  </div>
              {importCodeOpen && (
                <div className={styles.solverShareRow}>
                  <TextField
                    ariaLabel={loc('Paste a spot code', 'Вставьте код спота', 'הדביקו קוד ספוט')}
                    value={importCodeDraft}
                    placeholder={loc('Paste an RL1: spot code from a friend', 'Вставьте код RL1: от друга', 'הדביקו קוד RL1: מחבר')}
                    ltrInput
                    onValueChange={setImportCodeDraft}
                  />
                  <Button
                    variant="primary"
                    onClick={() => {
                      const decoded = decodeSpotCode(importCodeDraft);
                      if (!decoded.ok) {
                        setSpotShareMsg(
                          decoded.error === 'bad_board'
                            ? loc('That code has an invalid board', 'В коде неверный борд', 'בקוד יש לוח לא תקין')
                            : decoded.error === 'bad_numbers'
                              ? loc('Pot or stack is out of range', 'Банк или стек вне диапазона', 'הקופה או הסטאק מחוץ לטווח')
                              : decoded.error === 'bad_ranges'
                                ? loc('That code has an empty or oversized range', 'В коде пустой или слишком длинный диапазон', 'בקוד יש טווח ריק או ארוך מדי')
                                : loc('Not a spot code', 'Это не код спота', 'זה לא קוד ספוט'),
                        );
                        return;
                      }
                      const { spot } = decoded;
                      solver.streetSignal.value = spot.street;
                      solver.boardSignal.value = [...spot.board];
                      solver.potBbSignal.value = spot.potBb;
                      solver.effectiveStackBbSignal.value = spot.effectiveStackBb;
                      solver.oopRangeTextSignal.value = spot.oopRange;
                      solver.ipRangeTextSignal.value = spot.ipRange;
                      setImportCodeOpen(false);
                      setImportCodeDraft('');
                      setSpotShareMsg(loc('Spot loaded', 'Спот загружен', 'הספוט נטען'));
                      window.setTimeout(() => setSpotShareMsg(null), 2600);
                    }}
                  >
                    {loc('Load', 'Загрузить', 'טען')}
                  </Button>
                </div>
              )}

                  <SolverEngineStrip model={model} />
                </div>
              )}

              {progress && (
                <div className={styles.solverProgressWrap}>
                  {status === 'running' && (
                    <ProgressBar
                      fraction={progress.maxIterations > 0 ? progress.iteration / progress.maxIterations : null}
                      label={t('strategy.solver.status.running')}
                    />
                  )}
                  <p className={styles.panelDesc}>
                    {t(`strategy.solver.status.${status}` as never)}
                    {' · '}
                    {t('strategy.solver.seconds', { s: formatNumber(Math.max(0.1, progress.elapsedMs / 1000), { maximumFractionDigits: 1 }) })}
                    {status === 'running' && progress.secondsLeft != null && (
                      <>
                        {' · '}
                        {t('review.baseline.street.timeLeft', { seconds: formatNumber(Math.max(1, Math.round(progress.secondsLeft))) })}
                      </>
                    )}
                    {progress.exploitabilityPctPot !== null && (
                      <>
                        {' · '}
                        {t('strategy.solver.within', { pct: formatNumber(progress.exploitabilityPctPot, { maximumFractionDigits: 2 }) })}
                      </>
                    )}
                  </p>
                  {status === 'running' && explHistory.length >= 2 && (() => {
                    const maxPct = Math.max(0.5, ...explHistory.map((p) => p.pct));
                    const w = 220;
                    const h = 34;
                    const pts = explHistory.map((p, idx) => {
                      const x = (idx / Math.max(1, explHistory.length - 1)) * w;
                      const y = h - 4 - Math.min(1, p.pct / maxPct) * (h - 8);
                      return `${x.toFixed(1)},${y.toFixed(1)}`;
                    });
                    const last = pts[pts.length - 1]!.split(',');
                    return (
                      <svg
                        className={styles.solverSparkline}
                        viewBox={`0 0 ${w} ${h}`}
                        preserveAspectRatio="none"
                        aria-label={loc('How close the solve is, over time', 'Точность решения по ходу счёта', 'דיוק הפתרון לאורך הזמן')}
                      >
                        <polyline
                          fill="none"
                          stroke="var(--accent)"
                          stroke-width="2"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          points={pts.join(' ')}
                        />
                        <circle
                          cx={last[0]}
                          cy={last[1]}
                          r="3"
                          fill="var(--ok)"
                        />
                      </svg>
                    );
                  })()}
                </div>
              )}

              {solver.errorMessageSignal.value && (
                <p className={styles.panelDesc}>{solver.errorMessageSignal.value}</p>
              )}

              {evSummary && (() => {
                const rootPotBb = solver.potBbSignal.value;
                const expectedRakeBb = Math.max(
                  0,
                  Math.round((rootPotBb - (evSummary.oopEvBb + evSummary.ipEvBb)) * 100) / 100,
                );
                const showRakeTile = solver.rakePctSignal.value > 0 && expectedRakeBb > 0.005;
                const tileCount = evSummary.riverCardsEvaluated ? 4 : 3;
                const bb = (value: number) => `${value.toFixed(2)} bb`;
                const shares = `OOP ${bb(evSummary.oopEvBb)} + IP ${bb(evSummary.ipEvBb)}`;
                const potIsShares = loc(`Pot ${bb(rootPotBb)} = ${shares}`, `Банк ${bb(rootPotBb)} = ${shares}`, `קופה ${bb(rootPotBb)} = ${shares}`);
                return (
                  <FactTileRow columns={tileCount === 4 ? 4 : 3}>
                    <FactTile label={t('strategy.solver.oopEvLabel')} value={evSummary.oopEvBb} decimals={2} unit="bb" instant />
                    <FactTile label={t('strategy.solver.ipEvLabel')} value={evSummary.ipEvBb} decimals={2} unit="bb" instant />
                    {showRakeTile ? (
                      <FactTile
                        label={loc('Expected rake', 'Ожидаемый рейк', 'רייק צפוי')}
                        value={expectedRakeBb}
                        decimals={2}
                        unit="bb"
                        note={`${formatNumber(solver.rakePctSignal.value)}% · ${formatNumber(solver.rakeCapBbSignal.value)} bb`}
                        derivation={`${potIsShares} + ${loc('rake', 'рейк', 'רייק')} ${bb(expectedRakeBb)}`}
                        instant
                      />
                    ) : (
                      <FactTile
                        label={t('strategy.solver.potLabel')}
                        value={rootPotBb}
                        decimals={2}
                        unit="bb"
                        derivation={potIsShares}
                        instant
                      />
                    )}
                    {evSummary.riverCardsEvaluated ? (
                      <FactTile label={t('strategy.solver.riversEvaluatedLabel')} value={evSummary.riverCardsEvaluated} instant />
                    ) : null}
                  </FactTileRow>
                );
              })()}
            </Panel>
    </>
  );
}
