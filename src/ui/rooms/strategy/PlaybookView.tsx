import { useMemo, useState } from 'preact/hooks';
import {
  PREFLOP_HAND_CLASSES,
  PREFLOP_MATRIX_RANKS,
  TOURNAMENT_STRUCTURE_PRESETS,
  type PreflopPoolStyle,
} from '../../../engine-api';
import {
  createPlaybookStore,
  type PlaybookHandGroupId,
  type PlaybookTabId,
  type StrategyStore,
} from '../../../domain/strategy';
import { formatNumber, t } from '../../../i18n';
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

const POSTFLOP_QA_ITEMS = [
  {
    id: 'dry-top-pair',
    question: 'Top pair or overpair on a dry flop (e.g. K72 rainbow) vs 1 caller?',
    doThis: 'Bet 33% to 50% pot for value across 2 streets. Keep weaker pairs and Ace-high calling.',
    why: 'On dry disconnected boards, your value range dominates and loose-passive pools call wide with second pair and gutshots.',
    pitfall: 'Checking back top pair too often to trap, or sizing 100% pot and folding out every worse pair.',
  },
  {
    id: 'wet-check-raise',
    question: 'Facing a flop check-raise on a wet board (e.g. J97 two-tone) vs a loose-passive opponent?',
    doThis: 'Fold one-pair hands without strong redraws. Continue only with two pair+, sets, and high-equity combo draws.',
    why: 'Loose-passive tournament pools heavily under-bluff flop check-raises, weighting their raise range strongly toward two pair+.',
    pitfall: 'Calling off 40 BB with bare top pair weak kicker because the pot looks large.',
  },
  {
    id: 'multiway-cbet',
    question: 'C-betting a 3-way or 4-way flop after opening preflop?',
    doThis: 'Tighten c-bets sharply: bet strong top pairs, two pair+, and nut draws; check back medium pairs and pure air.',
    why: 'Defense burden is shared across multiple callers, so pure air c-bets lose fold equity quickly.',
    pitfall: 'Auto-c-betting A-high or underpairs into 3 callers and burning 25% of a tournament stack.',
  },
  {
    id: 'limpers-pot',
    question: 'Multiple limpers before you in Deep (40+ BB) or Middle (26 to 39 BB) gear?',
    doThis: 'Iso-raise value broadways and high pairs to 3.5x + 1x per limper; overlimp suited aces and small pairs in late position.',
    why: 'Large iso-raises punish loose limpers with position and initiative while suited hands realize equity cheaply multiway.',
    pitfall: 'Min-raising over 3 limpers, giving every limper 5-to-1 odds to call and play 5-way out of control.',
  },
] as const;

const GROUP_EXPLANATIONS: Readonly<Record<PlaybookHandGroupId, { readonly why: string; readonly pitfall: string }>> = {
  pairs: {
    why: 'Pairs hold strong raw all-in equity in short stacks and set-mining / overpair strength in deep gears.',
    pitfall: 'Overplaying 22 to 55 from early position into frequent multiway callers or reshove stacks behind.',
  },
  suited_aces: {
    why: 'Suited aces block villain AA/AK and flop nut flush draws that play cleanly in both 2.5 BB ante pots and deep SPR.',
    pitfall: 'Treating weak suited aces (A2s to A5s) as pure value traps when called by dominating big aces.',
  },
  broadways: {
    why: 'High cards make top pairs that collect two streets of value against loose-calling pools.',
    pitfall: 'Calling offsuit broadways (KJo, QJo, ATo) vs tight early-position opens where reverse implied odds hurt.',
  },
  suited_connectors: {
    why: 'Suited connectors realize equity well in position with playability across connected flops and turn barrels.',
    pitfall: 'Opening low suited connectors from UTG at 15 to 25 BB when reshove stacks sit in CO, BTN, and blinds.',
  },
};

export function PlaybookView({ store }: PlaybookViewProps) {
  const playbook = useMemo(() => createPlaybookStore(), []);
  const [seedNotice, setSeedNotice] = useState<string | null>(null);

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
  const groupCopy = GROUP_EXPLANATIONS[highlightedGroup ?? selectedGroupKey];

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
        label: selectedCell.primaryLabel === 'jam' ? 'Jam' : t('strategy.solver.action.raise'),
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
      <Panel
        label={t('strategy.playbook.eyebrow')}
        title={t('strategy.playbook.title')}
        tier={
          activeTab === 'bubble'
            ? { tier: icmResult.tier, detail: icmResult.exact ? 'Malmuth-Harville exact' : 'MC' }
            : activeTab === 'postflop'
              ? { tier: 'estimated', detail: 'Playbook guide' }
              : { tier: snapshot.tier, detail: snapshot.sourceLabel }
        }
      >
        <div className={styles.colStack}>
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
              <span className={styles.bbBig}>
                <PokerNotation>{`${formatNumber(effectiveBb)} BB`}</PokerNotation>
              </span>
              <Chip>{autoGear.label}</Chip>
              <Chip>
                <PokerNotation>{t('strategy.playbook.startingPot', { pot: formatNumber(startingPotBb) })}</PokerNotation>
              </Chip>
            </div>

            <div className={styles.levelRow}>
              <Button variant="secondary" onClick={() => playbook.stepLevel(-1)}>
                - Lv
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
                + Lv
              </Button>
            </div>
          </div>

          <div className={styles.gearBar}>
            <SegmentedControl
              ariaLabel={t('strategy.playbook.title')}
              options={tabOptions}
              value={activeTab}
              onChange={(val) => playbook.setTab(val as PlaybookTabId)}
            />
            <SegmentedControl
              ariaLabel={t('strategy.playbook.poolLabel')}
              options={poolOptions}
              value={poolStyle}
              onChange={(val) => {
                playbook.poolStyleSignal.value = val as PreflopPoolStyle;
              }}
            />
          </div>
        </div>
      </Panel>

      {activeTab === 'postflop' ? (
        <Panel label={t('strategy.playbook.tab.postflop')} title="Postflop Decision Tree">
          <div className={styles.colStack}>
            {POSTFLOP_QA_ITEMS.map((item, idx) => (
              <details key={item.id} className={styles.qaDetails} open={idx === 0}>
                <summary className={styles.qaSummary}>{item.question}</summary>
                <div className={styles.qaBody}>
                  <div className={styles.wellCard}>
                    <h4 className={styles.wellTitle}>{t('strategy.playbook.doThis')}</h4>
                    <p className={styles.wellBody}>{item.doThis}</p>
                  </div>
                  <div className={styles.wellCard}>
                    <h4 className={styles.wellTitle}>{t('strategy.playbook.whyGroup')}</h4>
                    <p className={styles.wellSub}>{item.why}</p>
                  </div>
                  <div className={styles.pitfallCard}>
                    <h4 className={styles.wellTitle}>{t('strategy.playbook.commonPitfall')}</h4>
                    <p className={styles.wellSub}>{item.pitfall}</p>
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
            tier={{ tier: icmResult.tier, detail: icmResult.exact ? 'Malmuth-Harville exact' : 'MC' }}
          >
            <div className={styles.colStack}>
              <div className={styles.gearBar}>
                <ChipButton
                  selected={icmStacks.length === 4}
                  onToggle={() => playbook.setIcmPayoutPreset('sng_3')}
                >
                  4-Handed Stone Bubble (50/30/20)
                </ChipButton>
                <ChipButton
                  selected={icmStacks.length === 6 && playbook.icmPayoutsSignal.value.length === 4}
                  onToggle={() => playbook.setIcmPayoutPreset('bubble_4')}
                >
                  6-Handed Top 4 Paid
                </ChipButton>
                <ChipButton
                  selected={icmStacks.length === 6 && playbook.icmPayoutsSignal.value.length === 6}
                  onToggle={() => playbook.setIcmPayoutPreset('pagum_ft')}
                >
                  Final Table Top 6 Paid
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
                          ? `Seat ${idx + 1} (Hero)`
                          : idx === playbook.icmVillainIndexSignal.value
                            ? `Seat ${idx + 1} (Villain)`
                            : `Seat ${idx + 1}`}
                      </td>
                      <td>
                        <Stepper
                          ariaLabel={`Seat ${idx + 1} stack`}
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

          <Panel label={t('strategy.playbook.icm.bubbleFactor')} title="Bubble Confrontation Impact">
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
                  Calling off medium stacks against the chip leader on the stone bubble using Chip-EV pot odds ignores the +{formatNumber(bubbleFactor.riskPremiumPct)}% ICM risk premium while short stacks remain alive.
                </p>
              </div>
            </div>
          </Panel>
        </div>
      ) : (
        <div className={styles.splitGrid}>
          <Panel
            label={snapshot.sourceLabel}
            title={`${position} · ${formatNumber(snapshot.summaryPct)}% active`}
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
                    BB 3-Bet Reshove vs BTN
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
                  {`: ${selectedCell.primaryLabel.toUpperCase()} (${selectedCell.primaryPct > 0 ? selectedCell.primaryPct : selectedCell.callPct > 0 ? selectedCell.callPct : selectedCell.foldPct}%)`}
                </p>
              </div>

              <div className={styles.wellCard}>
                <h4 className={styles.wellTitle}>{t('strategy.playbook.whyGroup')}</h4>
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
                <p className={styles.wellSub}>{groupCopy.why}</p>
              </div>

              <div className={styles.pitfallCard}>
                <h4 className={styles.wellTitle}>{t('strategy.playbook.commonPitfall')}</h4>
                <p className={styles.wellSub}>{groupCopy.pitfall}</p>
              </div>

              <div className={styles.wellCard}>
                <h4 className={styles.wellTitle}>{t('strategy.playbook.poolShift')}</h4>
                <p className={styles.wellSub}>{snapshot.poolDeltaNote}</p>
              </div>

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
                    setSeedNotice(`Pinned ${selectedHandClass} to your Spot Map.`);
                  }}
                >
                  {`Pin ${selectedHandClass}`}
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
