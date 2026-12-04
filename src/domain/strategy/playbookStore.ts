import { computed, signal } from '@preact/signals';
import {
  calculateBubbleFactor,
  calculateIcmEquities,
  computeEffectiveBb,
  computeStartingPotBb,
  deriveStackGear,
  getTournamentStructurePreset,
  lookupBbaPushFoldRow,
  lookupBbaReshoveRow,
  lookupTourneyPoolEqrRow,
  PREFLOP_HAND_CLASSES,
  queryMultidimensionalPreflop,
  type BubbleFactorResult,
  type IcmEquitiesResult,
  type PreflopPoolStyle,
  type TournamentStackGearId,
  type TournamentStructurePreset,
} from '../../engine-api';
import { activeGameSettingsSignal } from '../gameSettings';

export type PlaybookTabId = TournamentStackGearId | 'postflop' | 'bubble';
export type PlaybookSituationId = 'rfi' | 'bb_reshove' | 'sb_push' | 'btn_push';
export type PlaybookHandGroupId = 'pairs' | 'suited_aces' | 'broadways' | 'suited_connectors';

export interface PlaybookCellData {
  readonly handClass: string;
  readonly primaryPct: number;
  readonly callPct: number;
  readonly foldPct: number;
  readonly primaryLabel: 'raise' | 'jam' | 'call' | 'fold';
  readonly group: PlaybookHandGroupId | 'other';
}

export interface PlaybookMatrixSnapshot {
  readonly tier: 'verified' | 'estimated';
  readonly sourceLabel: string;
  readonly sourceKey: string;
  readonly sourceParams: Readonly<Record<string, string | number>>;
  readonly summaryPct: number;
  readonly secondaryPct: number | null;
  readonly cells: Readonly<Record<string, PlaybookCellData>>;
  readonly poolDeltaNote: string;
  readonly poolNoteKey: string;
  readonly poolNoteParams: Readonly<Record<string, string | number>>;
}

export function classifyPlaybookHandGroup(handClass: string): PlaybookHandGroupId | 'other' {
  if (handClass.length === 2) return 'pairs';
  const r1 = handClass[0]!;
  const r2 = handClass[1]!;
  const suited = handClass[2] === 's';
  if (suited && r1 === 'A') return 'suited_aces';
  const broadway = new Set(['A', 'K', 'Q', 'J', 'T']);
  if (broadway.has(r1) && broadway.has(r2)) return 'broadways';
  const ranks = 'AKQJT98765432';
  if (suited && Math.abs(ranks.indexOf(r1) - ranks.indexOf(r2)) <= 2) {
    return 'suited_connectors';
  }
  return 'other';
}

export function createPlaybookStore() {
  const presetIdSignal = signal<TournamentStructurePreset['id']>('pagum_mtt_75k');
  const levelIndexSignal = signal<number>(6); // Level 7: 800/1600/1600 -> 75,000 = 46.9 BB (Deep)
  const stackChipsSignal = signal<number>(75_000);
  const bigBlindChipsSignal = signal<number>(1_600);
  const poolStyleSignal = signal<PreflopPoolStyle>(
    activeGameSettingsSignal.value.poolStyle ?? 'loose_calling',
  );
  const activeTabSignal = signal<PlaybookTabId>('deep');
  const manualTabOverrideSignal = signal<boolean>(false);
  const positionSignal = signal<string>('BTN');
  const situationSignal = signal<PlaybookSituationId>('rfi');
  const selectedHandClassSignal = signal<string>('AJs');
  const highlightedGroupSignal = signal<PlaybookHandGroupId | null>(null);

  // Interactive Bubble / ICM state (4-handed stone bubble default)
  const icmStacksSignal = signal<readonly number[]>([60_000, 42_000, 28_000, 12_000]);
  const icmPayoutsSignal = signal<readonly number[]>([50, 30, 20]);
  const icmHeroIndexSignal = signal<number>(1);
  const icmVillainIndexSignal = signal<number>(0);
  const icmPotChipsSignal = signal<number>(45_000);
  const icmCallChipsSignal = signal<number>(42_000);

  const presetSignal = computed(() => getTournamentStructurePreset(presetIdSignal.value));
  const currentLevelSignal = computed(() => {
    const levels = presetSignal.value.levels;
    const idx = Math.max(0, Math.min(levels.length - 1, levelIndexSignal.value));
    return levels[idx]!;
  });

  const effectiveBbSignal = computed(() =>
    computeEffectiveBb(stackChipsSignal.value, bigBlindChipsSignal.value),
  );

  const autoGearSignal = computed(() => deriveStackGear(effectiveBbSignal.value));
  const startingPotBbSignal = computed(() => computeStartingPotBb(currentLevelSignal.value));

  const matrixSnapshotSignal = computed<PlaybookMatrixSnapshot>((): PlaybookMatrixSnapshot => {
    const tab = activeTabSignal.value;
    const bb = Math.max(3, effectiveBbSignal.value || 20);
    const pos = positionSignal.value;
    const pool = poolStyleSignal.value;
    const sit = situationSignal.value;

    const cells: Record<string, PlaybookCellData> = {};

    // <= 12 BB Push/Fold Verified DCFR BB-Ante tables (SB, BTN, CO, HJ)
    if (tab === 'push_fold' || sit === 'sb_push' || sit === 'btn_push') {
      const jamPos: 'SB' | 'BTN' | 'CO' | 'HJ' =
        sit === 'sb_push' || pos === 'SB'
          ? 'SB'
          : pos === 'CO'
            ? 'CO'
            : pos === 'HJ'
              ? 'HJ'
              : 'BTN';
      const minStack = jamPos === 'SB' ? 4 : 6;
      const row = lookupBbaPushFoldRow(jamPos, Math.min(12, Math.max(minStack, bb)));
      const isBb = pos === 'BB';
      const map = isBb ? row.bbCallFreqByClass : row.jamFreqByClass;
      for (const hc of PREFLOP_HAND_CLASSES) {
        const p = Math.max(0, Math.min(1, map[hc] ?? 0));
        const pct = Math.round(p * 100);
        cells[hc] = {
          handClass: hc,
          primaryPct: isBb ? 0 : pct,
          callPct: isBb ? pct : 0,
          foldPct: Math.max(0, 100 - pct),
          primaryLabel: pct >= 50 ? (isBb ? 'call' : 'jam') : 'fold',
          group: classifyPlaybookHandGroup(hc),
        };
      }
      return {
        tier: 'verified',
        sourceLabel: `${jamPos} vs BB · ${row.stackBb} BB · BB ante 2.5 BB pot (expl ${row.exploitabilityBb.toFixed(5)} bb)`,
        sourceKey: 'strategy.playbook.source.pushFold',
        sourceParams: { pos: jamPos, stack: row.stackBb, expl: row.exploitabilityBb.toFixed(5) },
        summaryPct: isBb ? row.bbCallPct : row.jamPct,
        secondaryPct: isBb ? row.jamPct : row.bbCallPct,
        cells,
        poolDeltaNote:
          pool === 'loose_calling'
            ? 'Loose-calling BB calls wider than equilibrium: trim the bottom 5% to 8% of pure-bluff jams and lean on high-card equity.'
            : pool === 'tight_passive'
              ? 'Tight-passive BB over-folds: every suited connector and ace-x gains steal EV in a 2.5 BB ante pot.'
              : 'Balanced 2.5 BB starting pot equilibrium under single-caller BB-ante model.',
        poolNoteKey:
          pool === 'loose_calling'
            ? 'strategy.playbook.poolNote.pfLoose'
            : pool === 'tight_passive'
              ? 'strategy.playbook.poolNote.pfTight'
              : 'strategy.playbook.poolNote.pfStd',
        poolNoteParams: {},
      };
    }

    // 13 to 25 BB Bridge Reshove Verified DCFR table
    if (tab === 'bridge' && (sit === 'bb_reshove' || pos === 'BB')) {
      const row = lookupBbaReshoveRow(Math.min(25, Math.max(15, bb)));
      for (const hc of PREFLOP_HAND_CLASSES) {
        const p = Math.max(0, Math.min(1, row.bbReshoveFreqByClass[hc] ?? 0));
        const pct = Math.round(p * 100);
        cells[hc] = {
          handClass: hc,
          primaryPct: pct,
          callPct: 0,
          foldPct: Math.max(0, 100 - pct),
          primaryLabel: pct >= 50 ? 'jam' : 'fold',
          group: classifyPlaybookHandGroup(hc),
        };
      }
      return {
        tier: 'verified',
        sourceLabel: `BB 3-bet jam vs BTN ${row.openSizeBb} bb open · ${row.stackBb} BB (expl ${row.exploitabilityBb.toFixed(5)} bb)`,
        sourceKey: 'strategy.playbook.source.reshove',
        sourceParams: { open: row.openSizeBb, stack: row.stackBb, expl: row.exploitabilityBb.toFixed(5) },
        summaryPct: row.bbReshovePct,
        secondaryPct: row.btnCallOfOpenPct,
        cells,
        poolDeltaNote:
          pool === 'loose_calling'
            ? 'Against loose-passive openers who call off light, shift reshoves toward value pairs and big aces rather than thin suited blockers.'
            : pool === 'tight_passive'
              ? 'Against tight openers who fold to 3-bet jams, A5s, KJs, and mid pairs print immediate fold equity.'
              : 'Verified 169x169 DCFR reshove equilibrium against a 44% BTN open.',
        poolNoteKey:
          pool === 'loose_calling'
            ? 'strategy.playbook.poolNote.rsLoose'
            : pool === 'tight_passive'
              ? 'strategy.playbook.poolNote.rsTight'
              : 'strategy.playbook.poolNote.rsStd',
        poolNoteParams: {},
      };
    }

    // BTN vs BB Nodal-Locked Pool EQR DCFR (Estimated)
    if (pos === 'BTN' && sit === 'rfi') {
      const row = lookupTourneyPoolEqrRow(bb, pool);
      const stdRow = lookupTourneyPoolEqrRow(bb, 'standard');
      const deltaOpen = Math.round((row.btnOpenPct - stdRow.btnOpenPct) * 10) / 10;
      for (const hc of PREFLOP_HAND_CLASSES) {
        const p = Math.max(0, Math.min(1, row.btnOpenFreqByClass[hc] ?? 0));
        const pct = Math.round(p * 100);
        cells[hc] = {
          handClass: hc,
          primaryPct: pct,
          callPct: 0,
          foldPct: Math.max(0, 100 - pct),
          primaryLabel: pct >= 50 ? 'raise' : 'fold',
          group: classifyPlaybookHandGroup(hc),
        };
      }
      const deltaSigned = `${deltaOpen >= 0 ? '+' : ''}${deltaOpen}`;
      return {
        tier: 'estimated',
        sourceLabel: `BTN RFI · ${row.stackBb} BB · ${pool} pool EQR DCFR`,
        sourceKey: 'strategy.playbook.source.poolEqr',
        sourceParams: { stack: row.stackBb, pool },
        summaryPct: row.btnOpenPct,
        secondaryPct: row.bbDefendPct,
        cells,
        poolDeltaNote:
          pool === 'standard'
            ? `Standard BB-ante EQR model: BTN opens ${row.btnOpenPct}% and BB defends ${row.bbDefendPct}% (3-bets ${row.bbThreeBetPct}%).`
            : `Pool shift vs Standard: BTN open moves ${deltaSigned}% (BB defends ${row.bbDefendPct}%, 3-bets ${row.bbThreeBetPct}%).`,
        poolNoteKey:
          pool === 'standard'
            ? 'strategy.playbook.poolNote.eqrStd'
            : 'strategy.playbook.poolNote.eqrShift',
        poolNoteParams: {
          openPct: row.btnOpenPct,
          defendPct: row.bbDefendPct,
          threeBetPct: row.bbThreeBetPct,
          delta: deltaSigned,
        },
      };
    }

    // General multi-position RFI / Facing Open via multidimensional preflop engine (Estimated)
    const md = queryMultidimensionalPreflop({
      tableSize: presetSignal.value.tableSize,
      stackDepthBb: Math.max(20, bb),
      spotClass: pos === 'BB' ? 'preflop_facing_open' : 'preflop_rfi',
      position: pos,
      openerPosition: pos === 'BB' ? 'BTN' : null,
      poolStyle: pool,
    });
    let activeCombos = 0;
    for (const hc of PREFLOP_HAND_CLASSES) {
      const mix = md.frequencies[hc] ?? { raise: 0, call: 0, fold: 1 };
      const raisePct = Math.round(mix.raise * 100);
      const callPct = Math.round(mix.call * 100);
      const foldPct = Math.max(0, 100 - raisePct - callPct);
      const combos = hc.length === 2 ? 6 : hc[2] === 's' ? 4 : 12;
      activeCombos += combos * (mix.raise + mix.call);
      cells[hc] = {
        handClass: hc,
        primaryPct: raisePct,
        callPct,
        foldPct,
        primaryLabel: raisePct >= 50 ? 'raise' : callPct >= 50 ? 'call' : 'fold',
        group: classifyPlaybookHandGroup(hc),
      };
    }
    return {
      tier: 'estimated',
      sourceLabel: `${pos} · ${Math.round(bb)} BB · ${md.qualifier}`,
      sourceKey: 'strategy.playbook.source.multiPos',
      sourceParams: { pos, stack: Math.round(bb), qualifier: md.qualifier },
      summaryPct: Math.round((activeCombos / 1326) * 1000) / 10,
      secondaryPct: null,
      cells,
      poolDeltaNote:
        pool === 'loose_calling'
          ? 'Loose-calling pool: value bet larger, trim pure steals from early seats, and avoid bluffing multiway limped pots.'
          : pool === 'tight_passive'
            ? 'Tight-passive pool: steal blinds and big-blind antes aggressively from CO, BTN, and SB.'
            : 'Standard anchor reference adjusted by seats behind and stack depth.',
      poolNoteKey:
        pool === 'loose_calling'
          ? 'strategy.playbook.poolNote.genLoose'
          : pool === 'tight_passive'
            ? 'strategy.playbook.poolNote.genTight'
            : 'strategy.playbook.poolNote.genStd',
      poolNoteParams: {},
    };
  });

  const icmResultSignal = computed<IcmEquitiesResult>(() =>
    calculateIcmEquities(icmStacksSignal.value, icmPayoutsSignal.value),
  );

  const bubbleFactorSignal = computed<BubbleFactorResult>(() =>
    calculateBubbleFactor({
      stacks: icmStacksSignal.value,
      payouts: icmPayoutsSignal.value,
      heroIndex: icmHeroIndexSignal.value,
      villainIndex: icmVillainIndexSignal.value,
      potBeforeActionChips: icmPotChipsSignal.value,
      callChips: icmCallChipsSignal.value,
    }),
  );

  function syncGearFromStack() {
    if (!manualTabOverrideSignal.value || activeTabSignal.value === 'deep' || activeTabSignal.value === 'middle' || activeTabSignal.value === 'bridge' || activeTabSignal.value === 'push_fold') {
      activeTabSignal.value = deriveStackGear(
        computeEffectiveBb(stackChipsSignal.value, bigBlindChipsSignal.value),
      ).id;
    }
  }

  return {
    presetIdSignal,
    presetSignal,
    levelIndexSignal,
    currentLevelSignal,
    stackChipsSignal,
    bigBlindChipsSignal,
    effectiveBbSignal,
    autoGearSignal,
    startingPotBbSignal,
    poolStyleSignal,
    activeTabSignal,
    positionSignal,
    situationSignal,
    selectedHandClassSignal,
    highlightedGroupSignal,
    matrixSnapshotSignal,
    icmStacksSignal,
    icmPayoutsSignal,
    icmHeroIndexSignal,
    icmVillainIndexSignal,
    icmPotChipsSignal,
    icmCallChipsSignal,
    icmResultSignal,
    bubbleFactorSignal,

    selectPreset(id: TournamentStructurePreset['id']) {
      presetIdSignal.value = id;
      const preset = getTournamentStructurePreset(id);
      stackChipsSignal.value = preset.startingStackChips;
      const defaultIdx = Math.min(6, preset.levels.length - 1);
      levelIndexSignal.value = defaultIdx;
      bigBlindChipsSignal.value = preset.levels[defaultIdx]!.bb;
      poolStyleSignal.value = preset.defaultPoolStyle;
      manualTabOverrideSignal.value = false;
      syncGearFromStack();
    },

    setStackChips(val: number) {
      stackChipsSignal.value = Math.max(0, Math.round(val));
      manualTabOverrideSignal.value = false;
      syncGearFromStack();
    },

    setBigBlindChips(val: number) {
      bigBlindChipsSignal.value = Math.max(1, Math.round(val));
      manualTabOverrideSignal.value = false;
      syncGearFromStack();
    },

    stepLevel(delta: -1 | 1) {
      const levels = presetSignal.value.levels;
      const next = Math.max(0, Math.min(levels.length - 1, levelIndexSignal.value + delta));
      levelIndexSignal.value = next;
      bigBlindChipsSignal.value = levels[next]!.bb;
      manualTabOverrideSignal.value = false;
      syncGearFromStack();
    },

    setTab(tab: PlaybookTabId) {
      activeTabSignal.value = tab;
      manualTabOverrideSignal.value = true;
      if (tab === 'push_fold') {
        situationSignal.value = positionSignal.value === 'SB' ? 'sb_push' : 'btn_push';
      } else if (tab === 'bridge' && positionSignal.value === 'BB') {
        situationSignal.value = 'bb_reshove';
      } else {
        situationSignal.value = 'rfi';
      }
    },

    setPosition(pos: string) {
      positionSignal.value = pos;
      if (activeTabSignal.value === 'push_fold') {
        situationSignal.value = pos === 'SB' ? 'sb_push' : 'btn_push';
      } else if (activeTabSignal.value === 'bridge' && pos === 'BB') {
        situationSignal.value = 'bb_reshove';
      } else {
        situationSignal.value = 'rfi';
      }
    },

    setIcmStack(index: number, value: number) {
      const next = [...icmStacksSignal.value];
      if (index < 0 || index >= next.length) return;
      next[index] = Math.max(0, Math.round(value));
      icmStacksSignal.value = next;
    },

    setIcmPayoutPreset(preset: 'sng_3' | 'bubble_4' | 'pagum_ft') {
      if (preset === 'sng_3') {
        icmStacksSignal.value = [60_000, 42_000, 28_000, 12_000];
        icmPayoutsSignal.value = [50, 30, 20];
        icmHeroIndexSignal.value = 1;
        icmVillainIndexSignal.value = 0;
        icmPotChipsSignal.value = 45_000;
        icmCallChipsSignal.value = 42_000;
      } else if (preset === 'bubble_4') {
        icmStacksSignal.value = [120_000, 95_000, 80_000, 65_000, 40_000, 20_000];
        icmPayoutsSignal.value = [40, 27, 19, 14];
        icmHeroIndexSignal.value = 2;
        icmVillainIndexSignal.value = 0;
        icmPotChipsSignal.value = 85_000;
        icmCallChipsSignal.value = 80_000;
      } else {
        icmStacksSignal.value = [280_000, 210_000, 165_000, 140_000, 95_000, 55_000];
        icmPayoutsSignal.value = [32, 22, 16, 12, 10, 8];
        icmHeroIndexSignal.value = 3;
        icmVillainIndexSignal.value = 0;
        icmPotChipsSignal.value = 150_000;
        icmCallChipsSignal.value = 140_000;
      }
    },
  };
}

export type PlaybookStore = ReturnType<typeof createPlaybookStore>;
