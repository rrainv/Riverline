import { deepFreeze } from '../freeze';
import { createStrategyContext, strategyContextKey } from './context';
import { getStrategyFamily, STRATEGY_FAMILIES } from './families';
import { adjustFrequencyForPoolStyle } from './pool-adjust';
import { queryMultidimensionalPreflop } from './preflop-interpolator';
import type { PreflopPoolStyle } from './preflop-pack';
import type { StrategyContext, StrategyFamilyId, StrategySpotRowId } from './types';

export interface SpotFrequencyMix {
  readonly raise: number;
  readonly call: number;
  readonly fold: number;
}

export interface SpotProvenanceRow {
  readonly provenanceId: string;
  readonly label: string;
  readonly derivation: 'authored' | 'interpolated' | 'mapped' | 'solved_pilot';
  readonly licenceNote: string;
}

export interface SpotBaselineRow {
  readonly contextKey: string;
  readonly stackDepthBb: number;
  readonly provenanceId: string;
  readonly frequencies: Readonly<Record<string, SpotFrequencyMix>>;
}

export interface SpotBaselineQueryResult {
  readonly available: boolean;
  readonly tier: 'estimated' | 'unavailable';
  readonly qualifier: string;
  readonly derivation: 'authored' | 'interpolated' | 'unavailable';
  readonly row: SpotBaselineRow | null;
}

export const SPOT_PROVENANCE_LEDGER: Readonly<Record<string, SpotProvenanceRow>> = Object.freeze({
  'model-estimated-homegame-v1': deepFreeze<SpotProvenanceRow>({
    provenanceId: 'model-estimated-homegame-v1',
    label: 'Estimated · Riverline 6-max reference',
    derivation: 'authored',
    licenceNote: 'Clean-room author-tuned reference cutoffs; Estimated only, never optimal.',
  }),
  'model-interpolated-stack-v1': deepFreeze<SpotProvenanceRow>({
    provenanceId: 'model-interpolated-stack-v1',
    label: 'Estimated · interpolated stack depth',
    derivation: 'interpolated',
    licenceNote: 'Linear strength-space interpolation between authored stack anchors.',
  }),
  'tourney-bba-pushfold-dcfr-v1': deepFreeze<SpotProvenanceRow>({
    provenanceId: 'tourney-bba-pushfold-dcfr-v1',
    label: 'Verified · BB-ante push/fold DCFR (single-caller 2.5 BB pot)',
    derivation: 'solved_pilot',
    licenceNote: 'Clean-room 169x169 DCFR (Brown & Sandholm 2019) over exact preflop equity matrix; < 0.001 bb exploitability.',
  }),
  'preflop-eqr-dcfr-v1': deepFreeze<SpotProvenanceRow>({
    provenanceId: 'preflop-eqr-dcfr-v1',
    label: 'Estimated · 100bb BTN vs BB EQR DCFR',
    derivation: 'solved_pilot',
    licenceNote: 'Clean-room 169x169 4-node EQR DCFR with postflop EQR and rake.',
  }),
  'preflop-eqr-multiseat-dcfr-v1': deepFreeze<SpotProvenanceRow>({
    provenanceId: 'preflop-eqr-multiseat-dcfr-v1',
    label: 'Estimated · Multi-seat (BTN/CO/HJ/UTG) EQR DCFR',
    derivation: 'solved_pilot',
    licenceNote: 'Clean-room 169x169 multi-seat EQR DCFR across 40/100 bb cash and BB-ante tournament formats (< 0.001 bb exploitability).',
  }),
  'tourney-bba-reshove-dcfr-v1': deepFreeze<SpotProvenanceRow>({
    provenanceId: 'tourney-bba-reshove-dcfr-v1',
    label: 'Verified · BB-ante 3-bet reshove DCFR (vs 2.2 bb BTN open)',
    derivation: 'solved_pilot',
    licenceNote: 'Clean-room 169x169 DCFR over exact preflop equity matrix; < 0.002 bb exploitability under stated open-vs-jam subgame.',
  }),
  'tourney-pool-eqr-dcfr-v1': deepFreeze<SpotProvenanceRow>({
    provenanceId: 'tourney-pool-eqr-dcfr-v1',
    label: 'Estimated · nodal-locked pool EQR preflop DCFR',
    derivation: 'solved_pilot',
    licenceNote: 'Clean-room 4-node 169x169 DCFR with scalar EQR and nodal-locked pool defend assumptions; Estimated tier.',
  }),
  'flop-subset-12-dcfr-v1': deepFreeze<SpotProvenanceRow>({
    provenanceId: 'flop-subset-12-dcfr-v1',
    label: 'Verified · 12-flop canonical subset DCFR pack (lazy asset)',
    derivation: 'solved_pilot',
    licenceNote: 'Clean-room DCFR over CANONICAL_12_FLOPS with uint8-quantized frequencies stored outside engine-core.',
  }),
});

export function buildSpotRowFromFamilyCutoffs(
  contextKey: string,
  stackDepthBb: number,
  provenanceId: string,
  cutoffsByFamily: Readonly<Partial<Record<StrategyFamilyId, number>>>,
): SpotBaselineRow {
  const frequencies: Record<string, SpotFrequencyMix> = {};
  for (const spec of STRATEGY_FAMILIES) {
    const cutoff = cutoffsByFamily[spec.id];
    if (cutoff === undefined) continue;
    const family = getStrategyFamily(spec.id);
    for (let idx = 0; idx < family.hands.length; idx += 1) {
      const hand = family.hands[idx]!;
      const isRaise = idx <= cutoff;
      frequencies[hand.handClass] = Object.freeze({
        raise: isRaise ? 1 : 0,
        call: 0,
        fold: isRaise ? 0 : 1,
      });
    }
  }
  return deepFreeze({
    contextKey,
    stackDepthBb,
    provenanceId,
    frequencies,
  });
}

/**
 * Interpolates a monotone family cutoff index between two authored stack anchors.
 * Enforces bracket-only bounds [30, 100], max span 40 bb, and monotonicity.
 */
export function interpolateFamilyCutoff(
  lowerDepthBb: number,
  lowerCutoff: number,
  upperDepthBb: number,
  upperCutoff: number,
  targetDepthBb: number,
): number | null {
  if (lowerDepthBb < 30 || upperDepthBb > 100 || upperDepthBb <= lowerDepthBb) return null;
  if (upperDepthBb - lowerDepthBb > 40) return null;
  if (targetDepthBb < lowerDepthBb || targetDepthBb > upperDepthBb) return null;
  const t = (targetDepthBb - lowerDepthBb) / (upperDepthBb - lowerDepthBb);
  return Math.round(lowerCutoff + t * (upperCutoff - lowerCutoff));
}

const ANCHOR_CUTOFFS_40BB: Readonly<Record<string, Readonly<Record<StrategyFamilyId, number>>>> = {
  UTG: { pairs: 6, suited_aces: 3, suited_kings: 1, suited_queens_jacks: 1, suited_connectors: -1, suited_one_gappers: -1, offsuit_aces: 1, offsuit_broadways: 0 },
  HJ: { pairs: 7, suited_aces: 6, suited_kings: 2, suited_queens_jacks: 2, suited_connectors: 1, suited_one_gappers: -1, offsuit_aces: 2, offsuit_broadways: 1 },
  CO: { pairs: 9, suited_aces: 10, suited_kings: 4, suited_queens_jacks: 3, suited_connectors: 3, suited_one_gappers: 1, offsuit_aces: 3, offsuit_broadways: 2 },
  BTN: { pairs: 11, suited_aces: 11, suited_kings: 8, suited_queens_jacks: 7, suited_connectors: 4, suited_one_gappers: 3, offsuit_aces: 7, offsuit_broadways: 4 },
  SB: { pairs: 11, suited_aces: 10, suited_kings: 6, suited_queens_jacks: 4, suited_connectors: 3, suited_one_gappers: 2, offsuit_aces: 5, offsuit_broadways: 3 },
};

const ANCHOR_CUTOFFS_60BB: Readonly<Record<string, Readonly<Record<StrategyFamilyId, number>>>> = {
  UTG: { pairs: 7, suited_aces: 3, suited_kings: 2, suited_queens_jacks: 1, suited_connectors: 0, suited_one_gappers: -1, offsuit_aces: 1, offsuit_broadways: 0 },
  HJ: { pairs: 8, suited_aces: 7, suited_kings: 3, suited_queens_jacks: 2, suited_connectors: 2, suited_one_gappers: 0, offsuit_aces: 2, offsuit_broadways: 1 },
  CO: { pairs: 10, suited_aces: 11, suited_kings: 5, suited_queens_jacks: 4, suited_connectors: 4, suited_one_gappers: 2, offsuit_aces: 3, offsuit_broadways: 3 },
  BTN: { pairs: 12, suited_aces: 11, suited_kings: 9, suited_queens_jacks: 8, suited_connectors: 5, suited_one_gappers: 4, offsuit_aces: 8, offsuit_broadways: 5 },
  SB: { pairs: 12, suited_aces: 11, suited_kings: 7, suited_queens_jacks: 5, suited_connectors: 4, suited_one_gappers: 3, offsuit_aces: 6, offsuit_broadways: 4 },
};

const ANCHOR_CUTOFFS_100BB: Readonly<Record<string, Readonly<Record<StrategyFamilyId, number>>>> = {
  UTG: { pairs: 7, suited_aces: 3, suited_kings: 2, suited_queens_jacks: 1, suited_connectors: 0, suited_one_gappers: -1, offsuit_aces: 1, offsuit_broadways: 0 },
  HJ: { pairs: 8, suited_aces: 7, suited_kings: 3, suited_queens_jacks: 2, suited_connectors: 2, suited_one_gappers: 0, offsuit_aces: 2, offsuit_broadways: 1 },
  CO: { pairs: 10, suited_aces: 11, suited_kings: 5, suited_queens_jacks: 4, suited_connectors: 4, suited_one_gappers: 2, offsuit_aces: 3, offsuit_broadways: 3 },
  BTN: { pairs: 12, suited_aces: 11, suited_kings: 10, suited_queens_jacks: 8, suited_connectors: 5, suited_one_gappers: 4, offsuit_aces: 8, offsuit_broadways: 5 },
  SB: { pairs: 12, suited_aces: 11, suited_kings: 7, suited_queens_jacks: 5, suited_connectors: 4, suited_one_gappers: 3, offsuit_aces: 6, offsuit_broadways: 4 },
};

const REGISTRY_ROWS = new Map<string, SpotBaselineRow>();

function registerRfiAnchors(
  depthBb: 40 | 60 | 100,
  cutoffsByPos: Readonly<Record<string, Readonly<Record<StrategyFamilyId, number>>>>,
): void {
  for (const [position, cutoffs] of Object.entries(cutoffsByPos)) {
    const key = strategyContextKey(
      createStrategyContext({
        tableSize: 6,
        stackDepthBb: depthBb,
        decisionFamily: 'preflop_rfi',
        position,
      }),
    );
    REGISTRY_ROWS.set(
      key,
      buildSpotRowFromFamilyCutoffs(key, depthBb, 'model-estimated-homegame-v1', cutoffs),
    );
  }
}

registerRfiAnchors(40, ANCHOR_CUTOFFS_40BB);
registerRfiAnchors(60, ANCHOR_CUTOFFS_60BB);
registerRfiAnchors(100, ANCHOR_CUTOFFS_100BB);

// Facing-open and limp-iso 100 bb reference rows
const FACING_BTN_CO_KEY = strategyContextKey(
  createStrategyContext({
    tableSize: 6,
    stackDepthBb: 100,
    decisionFamily: 'preflop_facing_open',
    position: 'BTN',
    openerPosition: 'CO',
  }),
);
REGISTRY_ROWS.set(
  FACING_BTN_CO_KEY,
  buildSpotRowFromFamilyCutoffs(FACING_BTN_CO_KEY, 100, 'model-estimated-homegame-v1', {
    pairs: 3,
    suited_aces: 3,
    suited_kings: 1,
    suited_queens_jacks: 1,
    offsuit_aces: 1,
  }),
);

const LIMP_ISO_CO_KEY = strategyContextKey(
  createStrategyContext({
    tableSize: 6,
    stackDepthBb: 100,
    decisionFamily: 'preflop_facing_limp',
    position: 'CO',
  }),
);
REGISTRY_ROWS.set(
  LIMP_ISO_CO_KEY,
  buildSpotRowFromFamilyCutoffs(LIMP_ISO_CO_KEY, 100, 'model-estimated-homegame-v1', {
    pairs: 7,
    suited_aces: 5,
    suited_kings: 3,
    suited_queens_jacks: 2,
    offsuit_aces: 2,
    offsuit_broadways: 1,
  }),
);

function spotRowIdForContext(context: StrategyContext): StrategySpotRowId {
  if (context.decisionFamily === 'preflop_rfi') return 'first_in';
  if (context.decisionFamily === 'preflop_facing_3bet') return 'facing_3bet';
  if (context.openerPosition === 'CO' || context.openerPosition === 'BTN' || context.openerPosition === 'SB') {
    return 'facing_late_open';
  }
  return 'facing_early_open';
}

function applyPoolStyleToRow(
  row: SpotBaselineRow,
  context: StrategyContext,
  poolStyle: PreflopPoolStyle,
): SpotBaselineRow {
  if (poolStyle === 'standard') return row;
  const rowId = spotRowIdForContext(context);
  const adjusted: Record<string, SpotFrequencyMix> = {};
  for (const [hc, mix] of Object.entries(row.frequencies)) {
    const res = adjustFrequencyForPoolStyle(mix.raise, rowId, poolStyle);
    const nextRaise = res.adjustedFreq;
    const rem = Math.max(0, 1 - nextRaise);
    const prevRem = mix.call + mix.fold;
    const nextCall =
      prevRem > 0 ? Math.round((mix.call / prevRem) * rem * 1000) / 1000 : 0;
    const nextFold = Math.max(0, Math.round((1 - nextRaise - nextCall) * 1000) / 1000);
    adjusted[hc] = Object.freeze({ raise: nextRaise, call: nextCall, fold: nextFold });
  }
  return deepFreeze({
    ...row,
    frequencies: adjusted,
  });
}

export function querySpotBaselineRegistry(
  context: StrategyContext,
  poolStyle: PreflopPoolStyle = 'standard',
): SpotBaselineQueryResult {
  const key = strategyContextKey(context);
  const poolSuffix =
    poolStyle === 'loose_calling'
      ? ' · loose-calling pool'
      : poolStyle === 'tight_passive'
        ? ' · tight-passive pool'
        : '';
  const direct = REGISTRY_ROWS.get(key);
  if (direct) {
    return {
      available: true,
      tier: 'estimated',
      qualifier: `${SPOT_PROVENANCE_LEDGER[direct.provenanceId]!.label}${poolSuffix}`,
      derivation: 'authored',
      row: applyPoolStyleToRow(direct, context, poolStyle),
    };
  }

  if (
    context.tableSize === 6 &&
    context.decisionFamily === 'preflop_rfi' &&
    context.stackDepthBb === 50 &&
    ANCHOR_CUTOFFS_40BB[context.position] &&
    ANCHOR_CUTOFFS_60BB[context.position]
  ) {
    const low = ANCHOR_CUTOFFS_40BB[context.position]!;
    const high = ANCHOR_CUTOFFS_60BB[context.position]!;
    const interpCutoffs: Partial<Record<StrategyFamilyId, number>> = {};
    for (const spec of STRATEGY_FAMILIES) {
      const val = interpolateFamilyCutoff(40, low[spec.id], 60, high[spec.id], 50);
      if (val !== null) interpCutoffs[spec.id] = val;
    }
    const baseRow = buildSpotRowFromFamilyCutoffs(key, 50, 'model-interpolated-stack-v1', interpCutoffs);
    return {
      available: true,
      tier: 'estimated',
      qualifier: `Estimated · interpolated 40-60 bb${poolSuffix}`,
      derivation: 'interpolated',
      row: applyPoolStyleToRow(baseRow, context, poolStyle),
    };
  }

  const md = queryMultidimensionalPreflop({
    tableSize: context.tableSize,
    stackDepthBb: context.stackDepthBb,
    spotClass: context.decisionFamily,
    position: context.position,
    openerPosition: context.openerPosition,
    poolStyle,
  });
  return {
    available: md.available,
    tier: md.tier,
    qualifier: `${md.qualifier}${poolSuffix}`,
    derivation: md.derivation === 'interpolated' ? 'interpolated' : 'authored',
    row: deepFreeze({
      contextKey: key,
      stackDepthBb: context.stackDepthBb,
      provenanceId: 'model-estimated-homegame-v1',
      frequencies: md.frequencies,
    }),
  };
}
