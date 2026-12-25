import {
  buildRiverTree,
  buildSolvedNodeInspection,
  buildStreetBaselineVerdict,
  GOLDEN_V2_ABSTRACTION_ID,
  findPathToNode,
  GOLDEN_V2_FLOP_MENU,
  HOLDEM_COMBOS,
  HOLDEM_DECK,
  reachAlongPath,
  walkObservedActions,
  type ComboRange,
  type ObservedStreetAction,
  type RiverTreeNode,
  type SolvedNodeInspection,
  type StreetBaselineVerdict,
  type TreeWalkFailure,
} from '../../engine';
import { tauriInvoke } from '../domain/desktop/desktopBridge';

/** Mirrors `NativeFlopNeuralSolveRequest` in `src-tauri/src/solver_commands.rs`. */
export interface NativeFlopNeuralRequest {
  readonly board: readonly [number, number, number];
  readonly potBb: number;
  readonly effStackBb: number;
  readonly rakePct: number;
  readonly rakeCapBb: number;
  readonly card0: readonly number[];
  readonly card1: readonly number[];
  readonly oopPrior: readonly number[];
  readonly ipPrior: readonly number[];
  readonly nodes: readonly {
    readonly isTerminal: boolean;
    readonly player: number;
    readonly terminalReason: number;
    readonly invest0: number;
    readonly invest1: number;
    readonly actionNext: readonly number[];
  }[];
  readonly iterations: number;
  readonly leafRefreshTolerance?: number;
  readonly abstraction?: string;
}

/** Mirrors `NativeFlopNeuralSolveResponse`. `rootAvgStrategy` is node 0, action by combo. */
export interface NativeFlopNeuralResponse {
  readonly iterations: number;
  readonly cancelled: boolean;
  readonly elapsedMs: number;
  readonly modelName: string;
  readonly rootAvgStrategy: readonly number[];
  readonly oracleCalls: number;
  readonly oracleRows: number;
  readonly cacheHits: number;
  readonly outOfBoxRefreshes: number;
  readonly maxOod: number;
  readonly oodRowsOverThreshold: number;
  readonly trust: 'estimated' | 'out_of_distribution' | 'uncharacterized';
  /** Root expected values in bb (they sum to the pot), averaged over the last iterations. */
  readonly oopEvBb?: number | null;
  readonly ipEvBb?: number | null;
  /** All-in equity of the out-of-position range against the in-position range on this flop, 0 to 1. */
  readonly oopRangeEquity?: number;
}

/** The two native calls the flop baseline needs. Tests supply a fake. */
export interface FlopNeuralBridge {
  solve(request: NativeFlopNeuralRequest): Promise<NativeFlopNeuralResponse>;
  /** Flat average strategy of one node, laid out as action times combo count. */
  inspect(nodeId: number): Promise<readonly number[] | null>;
  /** Value in bb of each action, same layout; null for a hand that has none. */
  inspectEvs?(nodeId: number): Promise<readonly (number | null)[] | null>;
}

export const tauriFlopNeuralBridge: FlopNeuralBridge = {
  solve: (request) => tauriInvoke<NativeFlopNeuralResponse>('solve_flop_neural_native', { request }),
  inspect: (nodeId) => tauriInvoke<readonly number[] | null>('inspect_native_flop_node', { nodeId }),
  inspectEvs: (nodeId) =>
    tauriInvoke<readonly (number | null)[] | null>('inspect_native_flop_node_evs', { nodeId }),
};

export interface FlopBaselineParams {
  readonly board: readonly [string, string, string];
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly oopRange: ComboRange;
  readonly ipRange: ComboRange;
  readonly rakePct?: number;
  readonly rakeCapBb?: number;
  readonly iterations?: number;
}

export interface FlopBaselineStats {
  readonly elapsedMs: number;
  readonly modelName: string;
  readonly trust: NativeFlopNeuralResponse['trust'];
  readonly oracleCalls: number;
  readonly outOfBoxRefreshes: number;
  readonly oodRowsOverThreshold: number;
  readonly oracleRows: number;
}

export interface FlopBaselineSolve {
  readonly request: NativeFlopNeuralRequest;
  /** Null when the solve gave none. */
  readonly oopEvBb: number | null;
  readonly ipEvBb: number | null;
  readonly tree: readonly RiverTreeNode[];
  readonly comboIds: readonly string[];
  readonly stats: FlopBaselineStats;
  strategyAt(nodeId: number): Promise<readonly number[] | null>;
  /** Value in bb of each action, same layout, counted from the start of the flop. */
  evsAt(nodeId: number): Promise<readonly (number | null)[] | null>;
}

/** Measured against exact solves of four flops: docs/SOLVER_PLAN.md, "Fewer rounds for the flop". */
export const FLOP_BASELINE_ITERATIONS = 60;

const COMBO_BY_ID = new Map(HOLDEM_COMBOS.map((combo) => [combo.id, combo] as const));
const DECK_INDEX = new Map(HOLDEM_DECK.map((card, i) => [card, i] as const));

function normalized(weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  return sum > 0 ? weights.map((w) => w / sum) : weights.map(() => 0);
}

/** Builds the native request and the combo order it uses (strategy arrays follow this order). */
export function buildFlopBaselineRequest(params: FlopBaselineParams): {
  readonly request: NativeFlopNeuralRequest;
  readonly tree: readonly RiverTreeNode[];
  readonly comboIds: readonly string[];
} {
  const board = params.board.map((c) => DECK_INDEX.get(c));
  if (board.some((c) => c === undefined)) throw new RangeError('Flop board has an unknown card.');
  const dead = new Set<string>(params.board);
  const comboIds: string[] = [];
  const card0: number[] = [];
  const card1: number[] = [];
  const oop: number[] = [];
  const ip: number[] = [];
  for (const combo of HOLDEM_COMBOS) {
    if (dead.has(combo.cards[0]) || dead.has(combo.cards[1])) continue;
    const o = params.oopRange[combo.id] ?? 0;
    const i = params.ipRange[combo.id] ?? 0;
    if (o <= 0 && i <= 0) continue;
    comboIds.push(combo.id);
    card0.push(DECK_INDEX.get(combo.cards[0])!);
    card1.push(DECK_INDEX.get(combo.cards[1])!);
    oop.push(o);
    ip.push(i);
  }
  const tree = buildRiverTree(params.potBb, params.effectiveStackBb, GOLDEN_V2_FLOP_MENU);
  const nodes = tree.map((node) => ({
    isTerminal: node.terminal,
    player: node.terminal ? (node.folder ?? 0) : node.player,
    terminalReason: node.terminal && node.reason === 'showdown' ? 1 : 0,
    invest0: node.invest0,
    invest1: node.invest1,
    actionNext: node.terminal ? [] : node.actions.map((a) => a.nextNodeId),
  }));
  return {
    request: {
      board: board as [number, number, number],
      potBb: params.potBb,
      effStackBb: params.effectiveStackBb,
      rakePct: params.rakePct ?? 0,
      rakeCapBb: params.rakeCapBb ?? 0,
      card0,
      card1,
      oopPrior: normalized(oop),
      ipPrior: normalized(ip),
      nodes,
      iterations: params.iterations ?? FLOP_BASELINE_ITERATIONS,
      abstraction: GOLDEN_V2_ABSTRACTION_ID,
    },
    tree,
    comboIds,
  };
}

/** The native side keeps only the latest flop solve; an older one must not read the newer one's answers. */
let latestFlopSolve = 0;

/** Runs one neural flop solve. Rejects with the native error text (for example no model loaded). */
export async function solveFlopBaseline(
  params: FlopBaselineParams,
  bridge: FlopNeuralBridge = tauriFlopNeuralBridge,
): Promise<FlopBaselineSolve> {
  const { request, tree, comboIds } = buildFlopBaselineRequest(params);
  const id = ++latestFlopSolve;
  const response = await bridge.solve(request);
  if (response.cancelled) throw new Error('Solve cancelled');
  return {
    request,
    oopEvBb: response.oopEvBb ?? null,
    ipEvBb: response.ipEvBb ?? null,
    tree,
    comboIds,
    stats: {
      elapsedMs: response.elapsedMs,
      modelName: response.modelName,
      trust: response.trust,
      oracleCalls: response.oracleCalls,
      outOfBoxRefreshes: response.outOfBoxRefreshes,
      oodRowsOverThreshold: response.oodRowsOverThreshold,
      oracleRows: response.oracleRows,
    },
    strategyAt: async (nodeId) => {
      const strategy = id === latestFlopSolve ? await bridge.inspect(nodeId) : null;
      return id === latestFlopSolve ? strategy : null;
    },
    evsAt: async (nodeId) => {
      const values = id === latestFlopSolve ? await bridge.inspectEvs?.(nodeId) : null;
      return id === latestFlopSolve ? (values ?? null) : null;
    },
  };
}

/** One decision of a finished flop solve as the solver screen shows it, or null when it is gone. */
export async function inspectFlopNode(solve: FlopBaselineSolve, nodeId: number): Promise<SolvedNodeInspection | null> {
  const { tree, comboIds, request } = solve;
  const node = tree[nodeId];
  if (!node || node.terminal) return null;
  const count = comboIds.length;
  const path = findPathToNode(tree, nodeId);
  const strategies = new Map<number, Float64Array>();
  for (const id of new Set([...path.map((step) => step.nodeId), nodeId])) {
    const flat = await solve.strategyAt(id);
    if (!flat) return null;
    strategies.set(id, Float64Array.from(flat));
  }
  const nodeAvg = strategies.get(nodeId)!;
  const values = await solve.evsAt(nodeId);
  if (nodeAvg.length !== node.actions.length * count || values?.length !== nodeAvg.length) return null;
  const evs = Float64Array.from(values, (v) => v ?? NaN);
  const combos = comboIds.map((id) => COMBO_BY_ID.get(id)!);
  const priors = [Float64Array.from(request.oopPrior), Float64Array.from(request.ipPrior)] as const;
  const actor = node.player;
  const opponent = 1 - actor;
  return buildSolvedNodeInspection({
    nodeId,
    node,
    nodes: tree,
    potBb: request.potBb,
    count,
    card0: Int32Array.from(request.card0),
    card1: Int32Array.from(request.card1),
    handClasses: combos.map((c) => c.handClass),
    comboIds,
    comboCards: combos.map((c) => c.cards),
    ownPrior: priors[actor]!,
    ownReach: reachAlongPath(priors[actor]!, actor, path, tree, strategies),
    oppPrior: priors[opponent]!,
    oppReach: reachAlongPath(priors[opponent]!, opponent, path, tree, strategies),
    nodeAvg,
    actionEvsBb: node.actions.map((_, a) => evs.slice(a * count, (a + 1) * count)),
  });
}

export type FlopDecisionJudgement =
  | {
      readonly status: 'ready';
      readonly verdict: StreetBaselineVerdict;
      readonly actorIsOop: boolean;
      readonly stats: FlopBaselineStats;
    }
  | { readonly status: 'unavailable'; readonly reason: TreeWalkFailure | 'hand_not_in_range' | 'no_strategy' };

/**
 * Judges one recorded flop decision. `actions` are the street's actions in table order and
 * `decisionIndex` points at the one to judge; actions after it are ignored.
 */
export async function judgeFlopDecision(
  solve: FlopBaselineSolve,
  actions: readonly ObservedStreetAction[],
  decisionIndex: number,
  heroComboId: string,
): Promise<FlopDecisionJudgement> {
  const walk = walkObservedActions(solve.tree, actions.slice(0, decisionIndex + 1));
  if (!walk.ok) return { status: 'unavailable', reason: walk.reason };
  const heroStep = walk.steps[walk.steps.length - 1];
  const comboIndex = solve.comboIds.indexOf(heroComboId);
  if (!heroStep) return { status: 'unavailable', reason: 'tree_ended' };
  if (comboIndex < 0) return { status: 'unavailable', reason: 'hand_not_in_range' };
  const node = solve.tree[heroStep.nodeId];
  const strategy = await solve.strategyAt(heroStep.nodeId);
  if (!node || !strategy) return { status: 'unavailable', reason: 'no_strategy' };
  const verdict = buildStreetBaselineVerdict({
    node,
    strategy,
    comboCount: solve.comboIds.length,
    comboIndex,
    playedActionIndex: heroStep.actionIndex,
    sizeMatch: heroStep.sizeMatch,
  });
  if (!verdict) return { status: 'unavailable', reason: 'no_strategy' };
  return {
    status: 'ready',
    verdict,
    actorIsOop: actions[decisionIndex]!.actorIsOop,
    stats: solve.stats,
  };
}
