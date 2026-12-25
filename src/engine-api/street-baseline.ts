import {
  buildRiverTree,
  buildStreetBaselineVerdict,
  GOLDEN_V2_BET_MENU,
  HOLDEM_COMBOS,
  narrowRange,
  RARE_LINE_SHARE,
  walkObservedActions,
  type ComboRange,
  type ObservedStreetAction,
  type RiverTreeNode,
  type SolvedNodeInspection,
  type StreetBaselineVerdict,
  type TreeWalkFailure,
  type TreeWalkStep,
} from '../../engine';
import type { FlopBaselineSolve, FlopBaselineStats } from './flop-baseline';
import type { SolverClient, SolverCompletionResult } from './solver-client';

export type BaselineStreet = 'flop' | 'turn' | 'river';

/** One node's strategy by combo, each entry aligned with the node's actions. */
export interface StreetNodeStrategy {
  readonly byCombo: ReadonlyMap<string, readonly number[]>;
  /** Per-combo action EVs in bb, when the solver reports them. */
  readonly evsByCombo?: ReadonlyMap<string, readonly (number | undefined)[]>;
}

/** What a solved street offers, whichever engine solved it. */
export interface StreetSolve {
  readonly street: BaselineStreet;
  readonly tree: readonly RiverTreeNode[];
  /** Present for the neural flop solve only. */
  readonly neuralStats?: FlopBaselineStats;
  strategyAt(nodeId: number): Promise<StreetNodeStrategy | null>;
}

/** Wraps the native neural flop solve. */
export function streetSolveFromFlop(solve: FlopBaselineSolve): StreetSolve {
  const n = solve.comboIds.length;
  return {
    street: 'flop',
    tree: solve.tree,
    neuralStats: solve.stats,
    async strategyAt(nodeId) {
      const node = solve.tree[nodeId];
      const [flat, evs] = await Promise.all([solve.strategyAt(nodeId), solve.evsAt(nodeId)]);
      if (!node || node.terminal || !flat) return null;
      const na = node.actions.length;
      if (flat.length !== na * n) return null;
      const byCombo = new Map<string, readonly number[]>();
      solve.comboIds.forEach((id, i) => {
        byCombo.set(id, Array.from({ length: na }, (_, a) => flat[a * n + i] ?? 0));
      });
      if (!evs || evs.length !== flat.length) return { byCombo };
      const evsByCombo = new Map<string, readonly (number | undefined)[]>();
      solve.comboIds.forEach((id, i) => {
        evsByCombo.set(id, Array.from({ length: na }, (_, a) => evs[a * n + i] ?? undefined));
      });
      return { byCombo, evsByCombo };
    },
  };
}

function strategyFromInspection(inspection: SolvedNodeInspection): StreetNodeStrategy {
  const byCombo = new Map<string, readonly number[]>();
  const evsByCombo = new Map<string, readonly (number | undefined)[]>();
  for (const combos of Object.values(inspection.combosByHandClass)) {
    for (const c of combos) {
      byCombo.set(c.comboId, inspection.actions.map((a) => c.actionFrequencies[a.label] ?? 0));
      if (c.actionEvsBb) evsByCombo.set(c.comboId, inspection.actions.map((a) => c.actionEvsBb?.[a.label]));
    }
  }
  return { byCombo, evsByCombo };
}

export interface ExactStreetParams {
  readonly street: 'turn' | 'river';
  /** Four cards for the turn, five for the river. */
  readonly board: readonly string[];
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly oopRange: ComboRange;
  readonly ipRange: ComboRange;
  readonly spotId: string;
}

// A verdict needs a settled solve, not a perfect one. On six of the hardest turns, stopping at 1% of the
// pot takes about half the time of 0.3%, and the first decision then gives up 0.03 to 0.17% of the pot
// (SOLVER_PLAN, turn speed; `bench_turn` measures it). Mixes between near-equal actions still move.
// The native solver stops at the target; the cap is only a backstop. beta and gamma other than the usual
// 0 and 2 reach the same target in 8 to 24% fewer passes on four measured spots.
export const TURN_STOP = { params: { iterations: 500, beta: 0.5, gamma: 3 }, targetExploitabilityPct: 1 } as const;
export const RIVER_STOP = { params: { iterations: 400 }, targetExploitabilityPct: 0.2 } as const;

/** Exact turn or river solve through the shared solver client (native on desktop). */
export async function solveExactStreet(client: SolverClient, params: ExactStreetParams): Promise<StreetSolve> {
  const menu = GOLDEN_V2_BET_MENU;
  const tree = buildRiverTree(params.potBb, params.effectiveStackBb, menu);
  let solved: SolverCompletionResult;
  if (params.street === 'river') {
    if (params.board.length !== 5) throw new RangeError('A river solve needs five board cards.');
    solved = await client.startRiverSolve(
      {
        spotId: params.spotId,
        board: params.board as [string, string, string, string, string],
        potBb: params.potBb,
        effectiveStackBb: params.effectiveStackBb,
        oopRangeByCombo: params.oopRange,
        ipRangeByCombo: params.ipRange,
        betMenu: menu,
      },
      RIVER_STOP,
    );
  } else {
    if (params.board.length !== 4) throw new RangeError('A turn solve needs four board cards.');
    solved = await client.startTurnSolve(
      {
        spotId: params.spotId,
        turnBoard: params.board as [string, string, string, string],
        potBb: params.potBb,
        effectiveStackBb: params.effectiveStackBb,
        oopRangeByCombo: params.oopRange,
        ipRangeByCombo: params.ipRange,
        turnBetMenu: menu,
        riverBetMenu: menu,
        riverSamplingMode: 'all_rivers',
      },
      TURN_STOP,
    );
  }
  return {
    street: params.street,
    tree,
    async strategyAt(nodeId) {
      if (client.latestSolveId?.() !== solved.solveId) return null;
      const inspection = await client.inspectNode(nodeId);
      return inspection ? strategyFromInspection(inspection) : null;
    },
  };
}

export type StreetJudgement =
  | { readonly status: 'ready'; readonly verdict: StreetBaselineVerdict }
  | { readonly status: 'unavailable'; readonly reason: TreeWalkFailure | 'hand_not_in_range' | 'no_strategy' };

/** Judges the recorded action at `decisionIndex` against the solved street. */
export async function judgeStreetDecision(
  solve: StreetSolve,
  actions: readonly ObservedStreetAction[],
  decisionIndex: number,
  heroComboId: string,
): Promise<StreetJudgement> {
  const walk = walkObservedActions(solve.tree, actions.slice(0, decisionIndex + 1));
  if (!walk.ok) return { status: 'unavailable', reason: walk.reason };
  const step = walk.steps[walk.steps.length - 1];
  if (!step) return { status: 'unavailable', reason: 'tree_ended' };
  const node = solve.tree[step.nodeId];
  const strategy = await solve.strategyAt(step.nodeId);
  const freqs = strategy?.byCombo.get(heroComboId);
  if (!node || !strategy) return { status: 'unavailable', reason: 'no_strategy' };
  if (!freqs) return { status: 'unavailable', reason: 'hand_not_in_range' };
  const evs = strategy.evsByCombo?.get(heroComboId);
  const verdict = buildStreetBaselineVerdict({
    node,
    strategy: freqs,
    comboCount: 1,
    comboIndex: 0,
    playedActionIndex: step.actionIndex,
    sizeMatch: step.sizeMatch,
    ...(evs ? { evsBb: evs } : {}),
  });
  return verdict ? { status: 'ready', verdict } : { status: 'unavailable', reason: 'no_strategy' };
}

export interface NarrowedRanges {
  readonly oopRange: ComboRange;
  readonly ipRange: ComboRange;
}

/**
 * Bayes step over a whole street: each recorded action multiplies the actor's reach by the
 * solver's frequency of that action for every combo. Returns null if the actions do not fit
 * the tree or a node has no strategy, so ranges are never narrowed by a guess.
 */
export async function narrowRangesAlongStreet(
  solve: StreetSolve,
  actions: readonly ObservedStreetAction[],
  ranges: NarrowedRanges,
): Promise<{ readonly ranges: NarrowedRanges; readonly steps: readonly TreeWalkStep[] } | { readonly failure: TreeWalkFailure | 'no_strategy' }> {
  const walk = walkObservedActions(solve.tree, actions);
  if (!walk.ok) return { failure: walk.reason };
  let oop = ranges.oopRange;
  let ip = ranges.ipRange;
  for (let i = 0; i < walk.steps.length; i += 1) {
    const step = walk.steps[i]!;
    const strategy = await solve.strategyAt(step.nodeId);
    if (!strategy) return { failure: 'no_strategy' };
    const probability = (comboId: string) => strategy.byCombo.get(comboId)?.[step.actionIndex] ?? 0;
    if (actions[i]!.actorIsOop) oop = narrowRange(oop, probability);
    else ip = narrowRange(ip, probability);
  }
  return { ranges: { oopRange: oop, ipRange: ip }, steps: walk.steps };
}

const CARDS_BY_COMBO_ID = new Map(HOLDEM_COMBOS.map((c) => [c.id, c.cards] as const));

function disjointTotal(range: ComboRange, blockedCards: readonly [string, string]): number {
  let sum = 0;
  for (const [id, w] of Object.entries(range)) {
    const cards = CARDS_BY_COMBO_ID.get(id);
    if (!cards || cards[0] === blockedCards[0] || cards[0] === blockedCards[1] || cards[1] === blockedCards[0] || cards[1] === blockedCards[1]) continue;
    sum += w;
  }
  return sum;
}

/**
 * Whether the solved strategies almost never take `actions`, so the answers after them are rough.
 * When `hero` is given, also checks the opponent's non-blocking reach against hero's two cards
 * (a line dominated by combos sharing one of hero's cards can be <2% for hero even when marginal reach is higher).
 */
export async function isRareLine(
  solve: StreetSolve,
  actions: readonly ObservedStreetAction[],
  ranges: NarrowedRanges,
  hero?: { readonly cards: readonly [string, string]; readonly isOop: boolean },
): Promise<boolean> {
  if (actions.length === 0) return false;
  const after = await narrowRangesAlongStreet(solve, actions, ranges);
  if ('failure' in after) return false;
  const total = (range: ComboRange) => Object.values(range).reduce((sum, w) => sum + w, 0);
  const both = (r: NarrowedRanges) => total(r.oopRange) * total(r.ipRange);
  if (both(after.ranges) < RARE_LINE_SHARE * both(ranges)) return true;
  if (!hero) return false;
  const startOpp = hero.isOop ? ranges.ipRange : ranges.oopRange;
  const afterOpp = hero.isOop ? after.ranges.ipRange : after.ranges.oopRange;
  const startOwn = hero.isOop ? ranges.oopRange : ranges.ipRange;
  const afterOwn = hero.isOop ? after.ranges.oopRange : after.ranges.ipRange;
  const oppBefore = disjointTotal(startOpp, hero.cards);
  const oppAfter = disjointTotal(afterOpp, hero.cards);
  const ownBefore = total(startOwn);
  const ownAfter = total(afterOwn);
  if (oppBefore <= 0 || ownBefore <= 0) return true;
  return (oppAfter / oppBefore) * (ownAfter / ownBefore) < RARE_LINE_SHARE;
}
