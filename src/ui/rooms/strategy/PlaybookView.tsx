import { useMemo, useState } from 'preact/hooks';
import {
  explainHandClassDecision,
  PREFLOP_HAND_CLASSES,
  PREFLOP_MATRIX_RANKS,
  TOURNAMENT_STRUCTURE_PRESETS,
  type PreflopPoolStyle,
} from '../../../engine-api';
import { addPinnedNote } from '../../../domain/notes/pinboardStore';
import {
  createPlaybookStore,
  type PlaybookHandGroupId,
  type PlaybookTabId,
  type StrategyStore,
} from '../../../domain/strategy';
import { navigateTo } from '../../../domain/shellState';
import { formatNumber, t, loc } from '../../../i18n';
import { PokerNotation } from '../../../i18n/PokerNotation';
import { Button } from '../../kit/button/Button';
import { Chip } from '../../kit/chip/Chip';
import { ChipButton, SegmentedControl } from '../../kit/choice/Choice';
import { FactTile } from '../../kit/fact-tile/FactTile';
import { HeatGrid, type HeatGridRow, type MatrixCellState } from '../../kit/heat-grid/HeatGrid';
import { Stepper } from '../../kit/stepper/Stepper';
import { MixBar, type MixSegment } from '../../kit/mix-bar/MixBar';
import { Panel } from '../../kit/panel/Panel';
import styles from './PlaybookView.module.css';

export interface PlaybookViewProps {
  readonly store: StrategyStore;
}

const POSTFLOP_QA_IDS = ['dry_top_pair', 'wet_check_raise', 'multiway_cbet', 'limpers_pot'] as const;

function poolLabel(pool: PreflopPoolStyle): string {
  if (pool === 'loose_calling') return t('settings.game.pool.looseCalling');
  if (pool === 'tight_passive') return t('settings.game.pool.tightPassive');
  return t('settings.game.pool.standard');
}

function actionLabelForPrimary(primary: 'raise' | 'jam' | 'call' | 'fold'): string {
  if (primary === 'jam') return t('strategy.playbook.action.jam');
  if (primary === 'raise') return t('strategy.solver.action.raise');
  if (primary === 'call') return t('strategy.solver.action.call');
  return t('strategy.solver.action.fold');
}

export function PlaybookView({ store }: PlaybookViewProps) {
  const playbook = useMemo(() => createPlaybookStore(), []);
  const [seedNotice, setSeedNotice] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [noteTab, setNoteTab] = useState<'why' | 'pitfall' | 'pool'>('why');

  const preset = playbook.presetSignal.value;
  const level = playbook.currentLevelSignal.value;
  const effectiveBb = playbook.effectiveBbSignal.value;
  const autoGear = playbook.autoGearSignal.value;
  const startingPotBb = playbook.startingPotBbSignal.value;
  const poolStyle = playbook.poolStyleSignal.value;
  const activeTab = playbook.activeTabSignal.value;
  const position = playbook.positionSignal.value;
  const selectedHandClass = playbook.selectedHandClassSignal.value;
  const highlightedGroup = playbook.highlightedGroupSignal.value;
  const snapshot = playbook.matrixSnapshotSignal.value;

  const icmResult = playbook.icmResultSignal.value;
  const bubbleFactor = playbook.bubbleFactorSignal.value;
  const icmStacks = playbook.icmStacksSignal.value;

  const highlightedIds = useMemo(() => {
    if (!highlightedGroup) return undefined;
    const set = new Set<string>();
    for (const hc of PREFLOP_HAND_CLASSES) {
      if (snapshot.cells[hc]?.group === highlightedGroup) {
        set.add(hc);
      }
    }
    return set;
  }, [highlightedGroup, snapshot]);

  const gridRows = useMemo<readonly HeatGridRow[]>(() => {
    return PREFLOP_MATRIX_RANKS.map((rLabel, r) => ({
      id: `pb-row-${rLabel}`,
      cells: PREFLOP_MATRIX_RANKS.map((_cLabel, c) => {
        const idx = r * 13 + c;
        const hc = PREFLOP_HAND_CLASSES[idx]!;
        const cell = snapshot.cells[hc];
        const actPct = (cell?.primaryPct ?? 0) + (cell?.callPct ?? 0);
        const matrixState: MatrixCellState =
          actPct >= 75 ? 'match' : actPct >= 35 ? 'yours' : actPct >= 10 ? 'baseline' : 'unknown';
        return {
          id: hc,
          label: hc,
          subLabel: actPct > 0 ? `${actPct}%` : undefined,
          ariaLabel: `${hc}: ${actPct}%`,
          matrixState,
        };
      }),
    }));
  }, [snapshot]);

  const selectedCell = snapshot.cells[selectedHandClass] ?? snapshot.cells.AA!;
  const selectedGroupKey: PlaybookHandGroupId =
    selectedCell.group === 'other' ? 'broadways' : selectedCell.group;
  const activeGroupKey = highlightedGroup ?? selectedGroupKey;
  const localizedSourceLabel = t(snapshot.sourceKey as never, {
    ...snapshot.sourceParams,
    ...(snapshot.sourceParams.pool
      ? { pool: poolLabel(snapshot.sourceParams.pool as PreflopPoolStyle) }
      : {}),
  });
  const localizedPoolNote = t(snapshot.poolNoteKey as never, snapshot.poolNoteParams);

  const mixSegments = useMemo<MixSegment[]>(() => {
    const segs: MixSegment[] = [];
    if (selectedCell.foldPct > 0) {
      segs.push({ id: 'fold', label: t('strategy.solver.action.fold'), pct: selectedCell.foldPct, tone: 'fold' });
    }
    if (selectedCell.callPct > 0) {
      segs.push({ id: 'call', label: t('strategy.solver.action.call'), pct: selectedCell.callPct, tone: 'call' });
    }
    if (selectedCell.primaryPct > 0) {
      segs.push({
        id: 'primary',
        label: selectedCell.primaryLabel === 'jam' ? t('strategy.playbook.action.jam') : t('strategy.solver.action.raise'),
        pct: selectedCell.primaryPct,
        tone: 'raise2',
      });
    }
    return segs;
  }, [selectedCell]);

  const tabOptions: Array<{ value: PlaybookTabId; label: string }> = [
    { value: 'deep', label: t('strategy.playbook.tab.deep') },
    { value: 'middle', label: t('strategy.playbook.tab.middle') },
    { value: 'bridge', label: t('strategy.playbook.tab.bridge') },
    { value: 'push_fold', label: t('strategy.playbook.tab.push_fold') },
    { value: 'postflop', label: t('strategy.playbook.tab.postflop') },
    { value: 'bubble', label: t('strategy.playbook.tab.bubble') },
  ];

  const poolOptions: Array<{ value: PreflopPoolStyle; label: string }> = [
    { value: 'standard', label: t('settings.game.pool.standard') },
    { value: 'loose_calling', label: t('settings.game.pool.looseCalling') },
    { value: 'tight_passive', label: t('settings.game.pool.tightPassive') },
  ];

  const positions = ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'];

  const handleSeedSpotMap = async () => {
    const count = await store.seedStarterProfile('pagum_mtt', false);
    setSeedNotice(t('strategy.playbook.seededNotice', { count }));
  };

  return (
    <div className={styles.playbook}>
      <div className={styles.hudBar}>
        <div className={styles.hudLeft}>
          <span className={styles.hudPreset}>{preset.name}</span>
          <span className={styles.bbBig}>
            <PokerNotation>{`${formatNumber(effectiveBb)} BB`}</PokerNotation>
          </span>
          <div className={styles.levelRow}>
            <Button variant="secondary" onClick={() => playbook.stepLevel(-1)}>
              {t('strategy.playbook.levelDown')}
            </Button>
            <Chip>
              <PokerNotation>
                {t('strategy.playbook.levelLabel', {
                  level: level.level,
                  sb: formatNumber(level.sb),
                  bb: formatNumber(level.bb),
                  ante: formatNumber(level.bbAnte),
                })}
              </PokerNotation>
            </Chip>
            <Button variant="secondary" onClick={() => playbook.stepLevel(1)}>
              {t('strategy.playbook.levelUp')}
            </Button>
          </div>
          <ChipButton selected={setupOpen} onToggle={() => setSetupOpen((v) => !v)}>
            {loc(`Setup · ${poolLabel(poolStyle)}`, `Настройки · ${poolLabel(poolStyle)}`, `הגדרות · ${poolLabel(poolStyle)}`)}
          </ChipButton>
        </div>

        <SegmentedControl
          ariaLabel={t('strategy.playbook.title')}
          options={tabOptions}
          value={activeTab}
          onChange={(val) => playbook.setTab(val as PlaybookTabId)}
        />
      </div>

      {setupOpen && (
        <div className={styles.hudSetupDrawer}>
          <div className={styles.gearBar}>
            {TOURNAMENT_STRUCTURE_PRESETS.map((p) => (
              <ChipButton
                key={p.id}
                selected={preset.id === p.id}
                onToggle={() => playbook.selectPreset(p.id)}
              >
                {p.name}
              </ChipButton>
            ))}
            <SegmentedControl
              ariaLabel={t('strategy.playbook.poolLabel')}
              options={poolOptions}
              value={poolStyle}
              onChange={(val) => {
                playbook.poolStyleSignal.value = val as PreflopPoolStyle;
              }}
            />
          </div>

          <div className={styles.contextStrip}>
            <div className={styles.fieldCol}>
              <span className={styles.fieldLabel}>{t('strategy.playbook.stackLabel')}</span>
              <Stepper
                ariaLabel={t('strategy.playbook.stackLabel')}
                value={playbook.stackChipsSignal.value}
                min={500}
                max={5_000_000}
                step={Math.max(500, level.bb)}
                onChange={(v) => playbook.setStackChips(v)}
              />
            </div>

            <div className={styles.fieldCol}>
              <span className={styles.fieldLabel}>{t('strategy.playbook.bbLabel')}</span>
              <Stepper
                ariaLabel={t('strategy.playbook.bbLabel')}
                value={playbook.bigBlindChipsSignal.value}
                min={10}
                max={200_000}
                step={Math.max(50, Math.round(level.bb * 0.25))}
                onChange={(v) => playbook.setBigBlindChips(v)}
              />
            </div>

            <div className={styles.bbReadout}>
              <Chip>{t(`strategy.playbook.tab.${autoGear.id}` as never)}</Chip>
              <Chip>
                <PokerNotation>{t('strategy.playbook.startingPot', { pot: formatNumber(startingPotBb) })}</PokerNotation>
              </Chip>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'postflop' ? (
        <Panel label={t('strategy.playbook.tab.postflop')} title={t('strategy.playbook.postflop.title')}>
          <div className={styles.colStack}>
            {POSTFLOP_QA_IDS.map((qaId, idx) => (
              <details key={qaId} className={styles.qaDetails} open={idx === 0}>
                <summary className={styles.qaSummary}>
                  {t(`strategy.playbook.postflop.qa.${qaId}.q` as never)}
                </summary>
                <div className={styles.qaBody}>
                  <div className={styles.wellCard}>
                    <h4 className={styles.wellTitle}>{t('strategy.playbook.doThis')}</h4>
                    <p className={styles.wellBody}>
                      {t(`strategy.playbook.postflop.qa.${qaId}.doThis` as never)}
                    </p>
                  </div>
                  <div className={styles.wellCard}>
                    <h4 className={styles.wellTitle}>{t('strategy.playbook.whyGroup')}</h4>
                    <p className={styles.wellSub}>
                      {t(`strategy.playbook.postflop.qa.${qaId}.why` as never)}
                    </p>
                  </div>
                  <div className={styles.pitfallCard}>
                    <h4 className={styles.wellTitle}>{t('strategy.playbook.commonPitfall')}</h4>
                    <p className={styles.wellSub}>
                      {t(`strategy.playbook.postflop.qa.${qaId}.pitfall` as never)}
                    </p>
                  </div>
                </div>
              </details>
            ))}
          </div>
        </Panel>
      ) : activeTab === 'bubble' ? (
        <div className={styles.splitGrid}>
          <Panel
            label={t('strategy.playbook.tab.bubble')}
            title={t('strategy.playbook.icm.title')}
            tier={{
              tier: icmResult.tier,
              detail: icmResult.exact
                ? t('strategy.playbook.icm.tierExact')
                : t('strategy.playbook.icm.tierMc'),
            }}
          >
            <div className={styles.colStack}>
              <div className={styles.gearBar}>
                <ChipButton
                  selected={icmStacks.length === 4}
                  onToggle={() => playbook.setIcmPayoutPreset('sng_3')}
                >
                  {t('strategy.playbook.icm.preset.sng_3')}
                </ChipButton>
                <ChipButton
                  selected={icmStacks.length === 6 && playbook.icmPayoutsSignal.value.length === 4}
                  onToggle={() => playbook.setIcmPayoutPreset('bubble_4')}
                >
                  {t('strategy.playbook.icm.preset.bubble_4')}
                </ChipButton>
                <ChipButton
                  selected={icmStacks.length === 6 && playbook.icmPayoutsSignal.value.length === 6}
                  onToggle={() => playbook.setIcmPayoutPreset('pagum_ft')}
                >
                  {t('strategy.playbook.icm.preset.pagum_ft')}
                </ChipButton>
              </div>

              <div className={styles.contextStrip}>
                <div className={styles.fieldCol}>
                  <span className={styles.fieldLabel}>{t('strategy.playbook.icm.potChips')}</span>
                  <Stepper
                    ariaLabel={t('strategy.playbook.icm.potChips')}
                    value={playbook.icmPotChipsSignal.value}
                    min={1_000}
                    max={2_000_000}
                    step={5_000}
                    onChange={(v) => {
                      playbook.icmPotChipsSignal.value = v;
                    }}
                  />
                </div>
                <div className={styles.fieldCol}>
                  <span className={styles.fieldLabel}>{t('strategy.playbook.icm.callChips')}</span>
                  <Stepper
                    ariaLabel={t('strategy.playbook.icm.callChips')}
                    value={playbook.icmCallChipsSignal.value}
                    min={1_000}
                    max={2_000_000}
                    step={5_000}
                    onChange={(v) => {
                      playbook.icmCallChipsSignal.value = v;
                    }}
                  />
                </div>
              </div>

              <table className={styles.icmTable}>
                <thead>
                  <tr>
                    <th>{t('strategy.playbook.icm.seatHeader')}</th>
                    <th>{t('strategy.playbook.icm.stackHeader')}</th>
                    <th>{t('strategy.playbook.icm.chipEvHeader')}</th>
                    <th>{t('strategy.playbook.icm.icmEvHeader')}</th>
                  </tr>
                </thead>
                <tbody>
                  {icmStacks.map((st, idx) => (
                    <tr key={idx}>
                      <td>
                        {idx === playbook.icmHeroIndexSignal.value
                          ? t('strategy.playbook.icm.seatHero', { seat: idx + 1 })
                          : idx === playbook.icmVillainIndexSignal.value
                            ? t('strategy.playbook.icm.seatVillain', { seat: idx + 1 })
                            : t('strategy.playbook.icm.seatOther', { seat: idx + 1 })}
                      </td>
                      <td>
                        <Stepper
                          ariaLabel={t('strategy.playbook.icm.seatStackAria', { seat: idx + 1 })}
                          value={st}
                          min={0}
                          max={2_000_000}
                          step={5_000}
                          onChange={(v) => playbook.setIcmStack(idx, v)}
                        />
                      </td>
                      <td>{`${formatNumber(Math.round((icmResult.chipEvEquities[idx] ?? 0) * 10) / 10)}%`}</td>
                      <td>{`${formatNumber(Math.round((icmResult.equities[idx] ?? 0) * 10) / 10)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel label={t('strategy.playbook.icm.bubbleFactor')} title={t('strategy.playbook.icm.impactTitle')}>
            <div className={styles.colStack}>
              <div className={styles.factRow}>
                <FactTile
                  label={t('strategy.playbook.icm.bubbleFactor')}
                  value={bubbleFactor.bubbleFactor}
                  decimals={2}
                  unit="x"
                />
                <FactTile
                  label={t('strategy.playbook.icm.chipEvReq')}
                  value={bubbleFactor.chipEvRequiredEquityPct}
                  decimals={1}
                  unit="%"
                />
                <FactTile
                  label={t('strategy.playbook.icm.icmReq')}
                  value={bubbleFactor.icmRequiredEquityPct}
                  decimals={1}
                  unit="%"
                />
                <FactTile
                  label={t('strategy.playbook.icm.riskPremium')}
                  value={bubbleFactor.riskPremiumPct}
                  decimals={1}
                  unit="%"
                />
              </div>
              <div className={styles.pitfallCard}>
                <h4 className={styles.wellTitle}>{t('strategy.playbook.commonPitfall')}</h4>
                <p className={styles.wellSub}>
                  {t('strategy.playbook.icm.bubblePitfall', {
                    premium: formatNumber(bubbleFactor.riskPremiumPct),
                  })}
                </p>
              </div>
            </div>
          </Panel>
        </div>
      ) : (
        <div className={styles.splitGrid}>
          <Panel
            label={localizedSourceLabel}
            title={t('strategy.playbook.activeTitle', {
              pos: position,
              pct: formatNumber(snapshot.summaryPct),
            })}
            tier={{ tier: snapshot.tier }}
          >
            <div className={styles.colStack}>
              <div className={styles.gearBar}>
                {positions.map((pos) => (
                  <ChipButton
                    key={pos}
                    selected={position === pos}
                    onToggle={() => playbook.setPosition(pos)}
                  >
                    <PokerNotation>{pos}</PokerNotation>
                  </ChipButton>
                ))}
                {activeTab === 'bridge' && (
                  <ChipButton
                    selected={playbook.situationSignal.value === 'bb_reshove'}
                    onToggle={() => {
                      playbook.setPosition('BB');
                      playbook.situationSignal.value = 'bb_reshove';
                    }}
                  >
                    {t('strategy.playbook.bbReshoveBtn')}
                  </ChipButton>
                )}
              </div>

              <HeatGrid
                variant="matrix13"
                ariaLabel={t('strategy.playbook.title')}
                rows={gridRows}
                activeId={selectedHandClass}
                highlightedIds={highlightedIds}
                onActivateCell={(cell) => {
                  playbook.selectedHandClassSignal.value = cell.id;
                }}
              />
            </div>
          </Panel>

          <Panel label={t('strategy.playbook.doThis')} title={selectedHandClass}>
            <div className={styles.colStack}>
              <MixBar segments={mixSegments} ariaLabel={selectedHandClass} />

              <div className={styles.wellCard}>
                <h4 className={styles.wellTitle}>{t('strategy.playbook.doThis')}</h4>
                <p className={styles.wellBody}>
                  <PokerNotation>{selectedHandClass}</PokerNotation>
                  {`: ${actionLabelForPrimary(selectedCell.primaryLabel)} (${selectedCell.primaryPct > 0 ? selectedCell.primaryPct : selectedCell.callPct > 0 ? selectedCell.callPct : selectedCell.foldPct}%)`}
                </p>
                {(() => {
                  const pct =
                    selectedCell.primaryPct > 0
                      ? selectedCell.primaryPct
                      : selectedCell.callPct > 0
                        ? selectedCell.callPct
                        : selectedCell.foldPct;
                  const why = explainHandClassDecision({
                    handClass: selectedHandClass,
                    position,
                    stackBb: effectiveBb,
                    dominantAction: selectedCell.primaryLabel,
                    dominantPct: pct,
                  });
                  return (
                    <p className={styles.wellSub}>
                      {t(`strategy.explainer.${why.reasonId}` as never, why.params)}
                    </p>
                  );
                })()}
              </div>

              <SegmentedControl<'why' | 'pitfall' | 'pool'>
                ariaLabel={loc('Notes', 'Заметки', 'הערות')}
                value={noteTab}
                onChange={(v) => setNoteTab(v)}
                options={[
                  { value: 'why', label: t('strategy.playbook.whyGroup') },
                  { value: 'pitfall', label: t('strategy.playbook.commonPitfall') },
                  { value: 'pool', label: t('strategy.playbook.poolShift') },
                ]}
              />

              {noteTab === 'why' && (
                <div className={styles.wellCard}>
                  <div className={styles.gearBar}>
                    {(['pairs', 'suited_aces', 'broadways', 'suited_connectors'] as const).map((gid) => (
                      <ChipButton
                        key={gid}
                        selected={highlightedGroup === gid}
                        onToggle={() => {
                          playbook.highlightedGroupSignal.value =
                            highlightedGroup === gid ? null : gid;
                        }}
                      >
                        {t(`strategy.playbook.group.${gid}`)}
                      </ChipButton>
                    ))}
                  </div>
                  <p className={styles.wellSub}>
                    {t(`strategy.playbook.group.${activeGroupKey}.why` as never)}
                  </p>
                </div>
              )}

              {noteTab === 'pitfall' && (
                <div className={styles.pitfallCard}>
                  <p className={styles.wellSub}>
                    {t(`strategy.playbook.group.${activeGroupKey}.pitfall` as never)}
                  </p>
                </div>
              )}

              {noteTab === 'pool' && (
                <div className={styles.wellCard}>
                  <p className={styles.wellSub}>{localizedPoolNote}</p>
                </div>
              )}

              <div className={styles.gearBar}>
                <Button variant="primary" onClick={() => void handleSeedSpotMap()}>
                  {t('strategy.playbook.seedToSpotMap')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    void store.pinHandRule({
                      rowId: 'first_in',
                      position: position === 'BB' ? 'BTN' : position,
                      handClass: selectedHandClass,
                      action: selectedCell.primaryLabel === 'fold' ? 'fold' : 'raise',
                    });
                    setSeedNotice(t('strategy.playbook.pinnedHandNotice', { hand: selectedHandClass }));
                  }}
                >
                  {t('strategy.playbook.pinHand', { hand: selectedHandClass })}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    void import('../../../domain/training').then((m) => {
                      m.queueSandboxSpot({
                        handClass: selectedHandClass,
                        stackBb: effectiveBb,
                        position,
                        poolStyle,
                        bbAnte: true,
                        bubbleFactor: 1.0,
                      });
                      m.getSharedTrainingStore().setActiveView('sandbox');
                      navigateTo('training');
                    });
                  }}
                >
                  {t('training.sandbox.openFromBridge')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    const pct =
                      selectedCell.primaryPct > 0
                        ? selectedCell.primaryPct
                        : selectedCell.callPct > 0
                          ? selectedCell.callPct
                          : selectedCell.foldPct;
                    const why = explainHandClassDecision({
                      handClass: selectedHandClass,
                      position,
                      stackBb: effectiveBb,
                      dominantAction: selectedCell.primaryLabel,
                      dominantPct: pct,
                    });
                    addPinnedNote({
                      title: `${position} · ${selectedHandClass} (${Math.round(effectiveBb)} BB)`,
                      body: t(`strategy.explainer.${why.reasonId}` as never, why.params),
                      sourceRoom: 'playbook',
                      handClass: selectedHandClass,
                    });
                    setSeedNotice(t('pinboard.pinnedNotice'));
                  }}
                >
                  {t('pinboard.pinBtn')}
                </Button>
              </div>
              {seedNotice && <p className={styles.noticeLine}>{seedNotice}</p>}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
