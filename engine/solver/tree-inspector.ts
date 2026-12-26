import { createTerminalScratch, evalTerminalCfv, type RiverSolveInternal, type RiverTreeNode } from './river-subgame';
import type {
  SolvedActionOption,
  SolvedComboDetail,
  SolvedMatrixCell,
  SolvedNodeInspection,
} from './types';

export interface BuildNodeInspectionParams {
  readonly nodeId: number;
  readonly node: Extract<RiverTreeNode, { terminal: false }>;
  readonly nodes: readonly RiverTreeNode[];
  readonly potBb: number;
  readonly count: number;
  readonly card0: Int32Array;
  readonly card1: Int32Array;
  readonly handClasses: readonly string[];
  readonly comboIds: readonly string[];
  readonly comboCards: readonly (readonly [string, string])[];
  /** Which hands the acting player starts the street with. */
  readonly ownPrior: Float64Array;
  /** The same hands weighted by how often each one takes the path to this node. */
  readonly ownReach: Float64Array;
  readonly oppPrior: Float64Array;
  readonly oppReach: Float64Array;
  readonly nodeAvg: Float64Array;
  /** Per action, each hand's value summed over the opponent hands it can face. */
  readonly actionCfvs?: readonly Float64Array[];
  /** Per action, each hand's value in bb, when a solver elsewhere already worked it out; NaN is unknown. */
  readonly actionEvsBb?: readonly Float64Array[];
}

/**
 * Under this, a line is one the solver's players almost never take. The replies there get little practice,
 * so what each action is worth is noise: top pair was given 0.2 bb for one bet size and 23.7 for another
 * on a line taken 1% of the time.
 */
export const RARE_LINE_SHARE = 0.02;

/** A hand class that arrives less often than this is not shown as part of the range at a node. */
const MIN_CLASS_REACH_SHARE = 0.005;

/** `prior` weighted by how often `player` takes each of their own actions along `path`. */
export function reachAlongPath(
  prior: Float64Array,
  player: number,
  path: readonly { readonly nodeId: number; readonly actionIndex: number }[],
  nodes: readonly RiverTreeNode[],
  strategyByNode: ReadonlyMap<number, Float64Array>,
): Float64Array {
  const reach = Float64Array.from(prior);
  const R = reach.length;
  for (const step of path) {
    const node = nodes[step.nodeId]!;
    if (node.terminal || node.player !== player) continue;
    const strategy = strategyByNode.get(step.nodeId);
    if (!strategy) throw new Error(`No strategy for node ${step.nodeId} on the way`);
    const base = step.actionIndex * R;
    for (let i = 0; i < R; i += 1) reach[i] = reach[i]! * strategy[base + i]!;
  }
  return reach;
}

export function buildSolvedNodeInspection(params: BuildNodeInspectionParams): SolvedNodeInspection {
  const {
    nodeId,
    node,
    nodes,
    potBb,
    count: R,
    card0,
    card1,
    handClasses,
    comboIds,
    comboCards,
    ownPrior,
    ownReach,
    oppPrior,
    oppReach,
    nodeAvg,
    actionCfvs,
  } = params;
  const actor = node.player;
  const numActions = node.actions.length;

  const validOppByCombo = new Float64Array(R);
  let totalOpp = 0;
  const oppCardSum = new Float64Array(52);
  for (let j = 0; j < R; j += 1) {
    const w = oppReach[j]!;
    if (w === 0) continue;
    totalOpp += w;
    oppCardSum[card0[j]!] = oppCardSum[card0[j]!]! + w;
    oppCardSum[card1[j]!] = oppCardSum[card1[j]!]! + w;
  }
  for (let i = 0; i < R; i += 1) {
    validOppByCombo[i] = Math.max(
      1e-9,
      totalOpp - oppCardSum[card0[i]!]! - oppCardSum[card1[i]!]! + oppReach[i]!,
    );
  }

  // What the opponent started with that each hand does not block, to see how much of it still takes this line.
  let totalOppPrior = 0;
  const oppPriorCardSum = new Float64Array(52);
  for (let j = 0; j < R; j += 1) {
    const w = oppPrior[j]!;
    totalOppPrior += w;
    oppPriorCardSum[card0[j]!] = oppPriorCardSum[card0[j]!]! + w;
    oppPriorCardSum[card1[j]!] = oppPriorCardSum[card1[j]!]! + w;
  }

  let ownWeightSum = 0;
  let ownPriorSum = 0;
  let oppPriorSum = 0;
  for (let i = 0; i < R; i += 1) {
    ownWeightSum += ownReach[i]!;
    ownPriorSum += ownPrior[i]!;
    oppPriorSum += oppPrior[i]!;
  }

  const actions: SolvedActionOption[] = node.actions.map((act, aIdx) => {
    let acc = 0;
    for (let i = 0; i < R; i += 1) {
      acc += ownReach[i]! * nodeAvg[aIdx * R + i]!;
    }
    const targetNode = nodes[act.nextNodeId]!;
    return {
      actionIndex: aIdx,
      label: act.label,
      kind: act.kind,
      amountBb: act.amountBb,
      nextNodeId: act.nextNodeId,
      isTerminal: targetNode.terminal,
      frequency: ownWeightSum > 0 ? Math.round((acc / ownWeightSum) * 1000) / 1000 : 0,
    };
  });

  const closeEvThreshold = Math.max(0.25, potBb * 0.02);
  const combosByHandClass: Record<string, SolvedComboDetail[]> = {};
  const classAgg = new Map<
    string,
    {
      combos: number;
      priorSum: number;
      weightSum: number;
      evWeightedSum: number;
      evGapSum: number;
      actionWeightedSum: Record<string, number>;
      actionEvWeightedSum: Record<string, number>;
      evsKnown: boolean;
      anyCloseCall: boolean;
    }
  >();

  for (let i = 0; i < R; i += 1) {
    if (ownPrior[i]! <= 0) continue;
    const w = ownReach[i]!;
    const hc = handClasses[i]!;
    const actionFreqs: Record<string, number> = {};
    const actionEvsByLabel: Record<string, number> = {};
    const actionEvs: number[] = [];
    let comboEv = 0;
    let mixedCount = 0;

    for (let a = 0; a < numActions; a += 1) {
      const label = node.actions[a]!.label;
      const freq = Math.round(nodeAvg[a * R + i]! * 1000) / 1000;
      actionFreqs[label] = freq;
      if (freq >= 0.2) mixedCount += 1;
      const aEv = params.actionEvsBb ? params.actionEvsBb[a]![i]! : (actionCfvs?.[a]?.[i] ?? NaN) / validOppByCombo[i]!;
      actionEvs.push(aEv);
      actionEvsByLabel[label] = Math.round(aEv * 100) / 100;
      comboEv += nodeAvg[a * R + i]! * aEv;
    }

    const evKnown = actionEvs.every(Number.isFinite);
    if (!evKnown) comboEv = 0;
    const sortedEvs = (evKnown ? [...actionEvs] : []).sort((x, y) => y - x);
    const evGapBb =
      sortedEvs.length >= 2 ? Math.round((sortedEvs[0]! - sortedEvs[1]!) * 100) / 100 : 0;
    const isCloseCall = mixedCount >= 2 || (sortedEvs.length >= 2 && evGapBb <= closeEvThreshold);

    const detail: SolvedComboDetail = {
      comboId: comboIds[i]!,
      cards: comboCards[i]!,
      handClass: hc,
      weight: w,
      actionFrequencies: actionFreqs,
      ...(evKnown ? { actionEvsBb: actionEvsByLabel } : {}),
      evBb: Math.round(comboEv * 100) / 100,
      evGapBb,
      isCloseCall,
    };
    const startedAgainst = totalOppPrior - oppPriorCardSum[card0[i]!]! - oppPriorCardSum[card1[i]!]! + oppPrior[i]!;
    if (
      startedAgainst > 0 &&
      ownPriorSum > 0 &&
      (validOppByCombo[i]! / startedAgainst) * (ownWeightSum / ownPriorSum) < RARE_LINE_SHARE
    ) {
      detail.rare = true;
    }
    if (!combosByHandClass[hc]) combosByHandClass[hc] = [];
    combosByHandClass[hc]!.push(detail);

    const agg = classAgg.get(hc) ?? {
      combos: 0,
      priorSum: 0,
      weightSum: 0,
      evWeightedSum: 0,
      evGapSum: 0,
      actionWeightedSum: {},
      actionEvWeightedSum: {},
      evsKnown: true,
      anyCloseCall: false,
    };
    agg.combos += 1;
    agg.priorSum += ownPrior[i]!;
    agg.weightSum += w;
    agg.evWeightedSum += w * comboEv;
    agg.evGapSum += w * evGapBb;
    if (isCloseCall) agg.anyCloseCall = true;
    if (!evKnown && w > 0) agg.evsKnown = false;
    for (let a = 0; a < numActions; a += 1) {
      const label = node.actions[a]!.label;
      agg.actionWeightedSum[label] = (agg.actionWeightedSum[label] ?? 0) + w * nodeAvg[a * R + i]!;
      agg.actionEvWeightedSum[label] = (agg.actionEvWeightedSum[label] ?? 0) + w * (evKnown ? actionEvs[a]! : 0);
    }
    classAgg.set(hc, agg);
  }

  const matrix169: SolvedMatrixCell[] = [];
  for (const [handClass, agg] of classAgg.entries()) {
    if (agg.weightSum < agg.priorSum * MIN_CLASS_REACH_SHARE) continue;
    const freqs: Record<string, number> = {};
    const classActionEvs: Record<string, number> = {};
    let dominantActionLabel = actions[0]?.label ?? 'Check';
    let bestFreq = -1;
    let mixedCount = 0;
    for (const act of actions) {
      const f = agg.weightSum > 0 ? Math.round(((agg.actionWeightedSum[act.label] ?? 0) / agg.weightSum) * 1000) / 1000 : 0;
      freqs[act.label] = f;
      const evMean = agg.weightSum > 0 ? (agg.actionEvWeightedSum[act.label] ?? 0) / agg.weightSum : 0;
      classActionEvs[act.label] = Math.round(evMean * 100) / 100;
      if (f >= 0.2) mixedCount += 1;
      if (f > bestFreq) {
        bestFreq = f;
        dominantActionLabel = act.label;
      }
    }
    const evGapBb = agg.weightSum > 0 ? Math.round((agg.evGapSum / agg.weightSum) * 100) / 100 : 0;
    matrix169.push({
      handClass,
      combos: agg.combos,
      actionFrequencies: freqs,
      ...(agg.evsKnown ? { actionEvsBb: classActionEvs } : {}),
      dominantActionLabel,
      evBb: agg.weightSum > 0 ? Math.round((agg.evWeightedSum / agg.weightSum) * 100) / 100 : 0,
      evGapBb,
      isCloseCall: agg.anyCloseCall || mixedCount >= 2 || (actions.length >= 2 && evGapBb <= closeEvThreshold),
    });
  }

  return {
    nodeId,
    player: actor,
    invest0: node.invest0,
    invest1: node.invest1,
    potBb: Math.round((potBb + node.invest0 + node.invest1) * 10) / 10,
    ...(ownPriorSum > 0 && oppPriorSum > 0 ? { lineShare: (ownWeightSum / ownPriorSum) * (totalOpp / oppPriorSum) } : {}),
    actions,
    matrix169,
    combosByHandClass,
  };
}

/** Every decision passed from the root to `targetNodeId`, with the action taken there. */
export function findPathToNode(
  nodes: readonly RiverTreeNode[],
  targetNodeId: number,
): readonly { nodeId: number; actionIndex: number }[] {
  const path: { nodeId: number; actionIndex: number }[] = [];
  function dfs(curId: number): boolean {
    if (curId === targetNodeId) return true;
    const node = nodes[curId];
    if (!node || node.terminal) return false;
    for (let a = 0; a < node.actions.length; a += 1) {
      path.push({ nodeId: curId, actionIndex: a });
      if (dfs(node.actions[a]!.nextNodeId)) return true;
      path.pop();
    }
    return false;
  }
  dfs(0);
  return path;
}

/**
 * Inspects any decision node in a solved River subgame:
 * - Action frequencies for the acting player
 * - 13x13 hand-class matrix with EV & close-call flags (Tweak #6)
 * - Per-combo suit-blocker frequencies & EVs
 */
export function inspectRiverNode(
  solve: RiverSolveInternal,
  nodeId: number,
): SolvedNodeInspection {
  const node = solve.nodes[nodeId];
  if (!node || node.terminal) {
    throw new RangeError(`Cannot inspect non-decision node ${nodeId}`);
  }

  const { combos, nodes, avgStrategyByNode, spec } = solve;
  const R = combos.count;
  const actor = node.player;
  const ownPrior = actor === 0 ? combos.oopPrior : combos.ipPrior;
  const oppPrior = actor === 0 ? combos.ipPrior : combos.oopPrior;

  const path = findPathToNode(nodes, nodeId);
  const ownReach = reachAlongPath(ownPrior, actor, path, nodes, avgStrategyByNode);
  const oppReach = reachAlongPath(oppPrior, 1 - actor, path, nodes, avgStrategyByNode);

  const termScratch = createTerminalScratch(R);
  function evalSubtreeCfv(
    subId: number,
    subOppReach: Float64Array,
    outCfv: Float64Array,
  ): void {
    const sNode = nodes[subId]!;
    if (sNode.terminal) {
      evalTerminalCfv(
        sNode,
        spec.potBb,
        actor,
        combos,
        subOppReach,
        outCfv,
        termScratch,
        spec.rakePct ?? 0,
        spec.rakeCapBb ?? 0,
      );
      return;
    }
    const nAct = sNode.actions.length;
    const sAvg = avgStrategyByNode.get(subId);
    outCfv.fill(0);
    const childCfv = new Float64Array(R);
    const uniformProb = nAct > 0 ? 1 / nAct : 0;
    if (sNode.player === actor) {
      for (let a = 0; a < nAct; a += 1) {
        evalSubtreeCfv(sNode.actions[a]!.nextNodeId, subOppReach, childCfv);
        for (let i = 0; i < R; i += 1) {
          const prob = sAvg ? sAvg[a * R + i]! : uniformProb;
          outCfv[i] = outCfv[i]! + prob * childCfv[i]!;
        }
      }
    } else {
      for (let a = 0; a < nAct; a += 1) {
        const nextOpp = new Float64Array(R);
        for (let j = 0; j < R; j += 1) {
          const prob = sAvg ? sAvg[a * R + j]! : uniformProb;
          nextOpp[j] = subOppReach[j]! * prob;
        }
        evalSubtreeCfv(sNode.actions[a]!.nextNodeId, nextOpp, childCfv);
        for (let i = 0; i < R; i += 1) {
          outCfv[i] = outCfv[i]! + childCfv[i]!;
        }
      }
    }
  }

  const numActions = node.actions.length;
  const nodeAvg = avgStrategyByNode.get(nodeId)!;
  const actionCfvs: Float64Array[] = [];
  for (let a = 0; a < numActions; a += 1) {
    const cfv = new Float64Array(R);
    evalSubtreeCfv(node.actions[a]!.nextNodeId, oppReach, cfv);
    actionCfvs.push(cfv);
  }

  return buildSolvedNodeInspection({
    nodeId,
    node,
    nodes,
    potBb: spec.potBb,
    count: R,
    card0: combos.card0,
    card1: combos.card1,
    handClasses: combos.handClasses,
    comboIds: combos.comboIds,
    comboCards: combos.comboCards,
    ownPrior,
    ownReach,
    oppPrior,
    oppReach,
    nodeAvg,
    actionCfvs,
  });
}
