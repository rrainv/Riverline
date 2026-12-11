import type { LearnConceptId } from '../../engine-api';
import type { ExternalSolverSpotInput } from '../solver';

export type GtoConceptId =
  | 'range_nut_advantage'
  | 'mdf_indifference'
  | 'node_locking'
  | 'icm_bubble'
  | 'depth_limited_gto';

export const GTO_CONCEPT_IDS: readonly GtoConceptId[] = [
  'range_nut_advantage',
  'mdf_indifference',
  'node_locking',
  'icm_bubble',
  'depth_limited_gto',
] as const;

export interface GtoConceptSpec {
  readonly id: GtoConceptId;
  readonly name: string;
  readonly lead: string;
  readonly insightLabel: string;
  readonly insightBody: string;
  readonly board?: readonly string[];
  readonly solverSpot?: ExternalSolverSpotInput;
  readonly bridgeKind: 'solver' | 'tourney';
  readonly bridgeLabel: string;
  readonly interactiveKind?: 'mdf_slider' | 'icm_slider';
}

export const GTO_CONCEPTS: Readonly<Record<GtoConceptId, GtoConceptSpec>> = {
  range_nut_advantage: {
    id: 'range_nut_advantage',
    name: 'Range & nut advantage',
    lead: 'Range advantage (higher average equity) lets you bet frequently for a small size. Nut advantage (more sets, straights, and top two-pair) lets you bet large and polarized.',
    insightLabel: 'A-7-2 rainbow vs 9-8-6 two-tone',
    insightBody:
      'On A-7-2 rainbow, BTN holds AA, AK, AQ while BB capped preflop by calling. BTN owns both range and nut advantage and c-bets 33% pot at high frequency. On 9-8-6, BB has more two-pair and straights, forcing BTN to check back often.',
    board: ['As', '7d', '2c'],
    solverSpot: {
      sourceRoomLabel: 'Learn',
      board: ['As', '7d', '2c'],
      oopRangeText: 'A9s-A2s, KJs-K9s, QJs-Q9s, JTs-J9s, T9s, 98s, 87s, 76s, 77-22, ATo-A8o, KQo-KJo',
      ipRangeText: 'AA-22, AKs-A2s, KQs-K7s, QJs-Q8s, JTs-J8s, T9s-T8s, 98s, 87s, 76s, AKo-A9o, KQo-KTo, QJo',
      potBb: 6.5,
      effectiveStackBb: 96,
      summaryLine: 'Learn: Range Advantage (A-7-2r)',
    },
    bridgeKind: 'solver',
    bridgeLabel: 'Load A-7-2r in Solver',
  },
  mdf_indifference: {
    id: 'mdf_indifference',
    name: 'MDF & indifference',
    lead: 'Minimum Defense Frequency (pot / (pot + bet)) is the baseline share of your range that prevents an opponent from profiting with any two cards as a bluff.',
    insightLabel: 'Why bluff-catchers mix in GTO',
    insightBody:
      'Against a pot-sized river bet, MDF is 50% and the bettor needs 33.3% bluffs to make your bluff-catchers indifferent. Hold blockers to their value combos and unblock their missed draws to pick your best calls.',
    board: ['Ks', '9h', '4d', '2c', '7s'],
    solverSpot: {
      sourceRoomLabel: 'Learn',
      board: ['Ks', '9h', '4d', '2c', '7s'],
      oopRangeText: 'KQs, KJs, KTs, Q9s, J9s, T9s, 98s, 77, 44, A9s, QJs, QTs, JTs',
      ipRangeText: 'AA, KK, 99, AKs, AKo, KQs, K9s, QJs, QTs, JTs, T8s, 86s, 65s, A5s-A3s',
      potBb: 18,
      effectiveStackBb: 40,
      summaryLine: 'Learn: River MDF & Bluff-Catching',
    },
    bridgeKind: 'solver',
    bridgeLabel: 'Load river spot in Solver',
    interactiveKind: 'mdf_slider',
  },
  node_locking: {
    id: 'node_locking',
    name: 'Node-locking & exploits',
    lead: 'GTO is your unexploitable baseline. Node-locking freezes an opponent leak (like over-folding to 75% bets or never bluff-raising rivers) and recomputes the highest-EV counter-strategy.',
    insightLabel: 'Punishing leaks without guessing',
    insightBody:
      'If a home-game player folds 65% to turn barrels instead of 45%, locking their fold frequency immediately shows your solver shifting from balanced checks into near-100% turn bluffs with equity.',
    board: ['Kd', 'Qc', '7s', '3h'],
    solverSpot: {
      sourceRoomLabel: 'Learn',
      board: ['Kd', 'Qc', '7s', '3h'],
      oopRangeText: 'QQ, JJ, TT, AQo, KJs, KTs, QJs, JTs, 77',
      ipRangeText: 'AA, KK, AKs, AKo, KQs, QJs, JTs, 98s, T9s, A5s-A4s',
      potBb: 16,
      effectiveStackBb: 75,
      summaryLine: 'Learn: Turn Node-Locking',
    },
    bridgeKind: 'solver',
    bridgeLabel: 'Open & node-lock in Solver',
  },
  icm_bubble: {
    id: 'icm_bubble',
    name: 'ICM & bubble factor',
    lead: 'In tournaments, chips you lose hurt more than chips you win help. The Bubble Factor measures how much extra equity you need to risk your stack compared to cash.',
    insightLabel: 'Tighter calls, wider pressure',
    insightBody:
      'Near the money bubble or final table pay jumps, medium stacks face Bubble Factors of 1.5x to 2.2x. Big stacks can shove wider because medium stacks mathematically cannot call off thin.',
    bridgeKind: 'tourney',
    bridgeLabel: 'Open Tourney Playbook',
    interactiveKind: 'icm_slider',
  },
  depth_limited_gto: {
    id: 'depth_limited_gto',
    name: 'Depth-limited solving',
    lead: 'Modern solvers compute exact equilibrium strategies on the current street while evaluating future streets via continuation values, measuring quality by exploitability (% pot).',
    insightLabel: 'Reading Riverline exploitability',
    insightBody:
      'Under 0.5% pot exploitability is indistinguishable from exact GTO in human play. Watch the convergence sparkline in Solver flatten out as DCFR iterations refine mixed frequencies.',
    board: ['Jh', '8s', '4c'],
    solverSpot: {
      sourceRoomLabel: 'Learn',
      board: ['Jh', '8s', '4c'],
      oopRangeText: 'JJ-55, AJs-A8s, KJs-K9s, QJs-Q9s, JTs-J9s, T9s, 98s, 87s, AJo, KJo',
      ipRangeText: 'AA-66, AKs-A9s, KQs-KTs, QJs-QTs, JTs, T9s, 98s, 76s, AKo-ATo, KQo',
      potBb: 12,
      effectiveStackBb: 85,
      summaryLine: 'Learn: Depth-Limited Flop Solve',
    },
    bridgeKind: 'solver',
    bridgeLabel: 'Inspect convergence in Solver',
  },
};

export interface FoundationBridge {
  readonly kind: 'equity' | 'solver' | 'drill';
  readonly label: string;
  readonly solverSpot?: ExternalSolverSpotInput;
  readonly interactiveSlider?: 'pot_odds' | 'bluff' | 'spr';
}

export const FOUNDATION_BRIDGES: Readonly<Record<LearnConceptId, FoundationBridge>> = {
  pot_odds: {
    kind: 'equity',
    label: 'Test pot price in Equity',
    interactiveSlider: 'pot_odds',
  },
  equity: {
    kind: 'equity',
    label: 'Run live matchups in Equity',
  },
  ranges: {
    kind: 'solver',
    label: 'Inspect 13x13 range in Solver',
    solverSpot: GTO_CONCEPTS.range_nut_advantage.solverSpot,
  },
  blockers: {
    kind: 'solver',
    label: 'See combo blockers in Solver',
    solverSpot: GTO_CONCEPTS.mdf_indifference.solverSpot,
  },
  position: {
    kind: 'solver',
    label: 'Compare OOP vs IP in Solver',
    solverSpot: GTO_CONCEPTS.depth_limited_gto.solverSpot,
  },
  spr: {
    kind: 'solver',
    label: 'Solve low-SPR spot in Solver',
    interactiveSlider: 'spr',
    solverSpot: {
      sourceRoomLabel: 'Learn',
      board: ['Qh', '9d', '4s'],
      oopRangeText: 'QQ, JJ, TT, AQs, KQs, QJs, JTs, 99',
      ipRangeText: 'AA, KK, AKs, AQs, AQo, KQs, JTs, T9s',
      potBb: 22,
      effectiveStackBb: 44,
      summaryLine: 'Learn: SPR 2.0 Commitment',
    },
  },
  bluffing: {
    kind: 'solver',
    label: 'Check bluff ratios in Solver',
    interactiveSlider: 'bluff',
    solverSpot: GTO_CONCEPTS.mdf_indifference.solverSpot,
  },
  value: {
    kind: 'solver',
    label: 'See thin value in Solver',
    solverSpot: GTO_CONCEPTS.node_locking.solverSpot,
  },
  multiway: {
    kind: 'equity',
    label: 'Compare 3-way equity live',
  },
};

const GTO_STORAGE_KEY = 'riverline.learn.gtoUnderstood.v1';

export function readGtoUnderstoodMap(): Partial<Record<GtoConceptId, boolean>> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(GTO_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<Record<GtoConceptId, boolean>>) : {};
  } catch {
    return {};
  }
}

export function writeGtoUnderstoodMap(map: Partial<Record<GtoConceptId, boolean>>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(GTO_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}
