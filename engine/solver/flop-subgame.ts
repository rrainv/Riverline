import { assertCardArray } from '../cards';
import { encodeCard, evaluateSevenCodesUnchecked } from '../evaluator';
import { HOLDEM_COMBOS, HOLDEM_DECK } from '../holdem-combos';
import { computeRiverBestResponse, type RiverBestResponseResult } from './best-response';
import type { CfvLeafFeatureInput } from './cfv-features';
import {
  buildRiverTree,
  createTerminalScratch,
  evalTerminalCfv,
  type RiverComboContext,
  type RiverSolveInternal,
  type RiverSolverSession,
  type RiverTreeNode,
} from './river-subgame';
import {
  DEFAULT_DCFR_PARAMS,
  type DcfrParams,
  type RiverBetMenu,
  type SolverNodeLock,
} from './types';

export interface FlopSubgameSpec {
  readonly spotId: string;
  readonly flopBoard: readonly [string, string, string];
  readonly deadCards?: readonly string[];
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly rakePct?: number;
  readonly rakeCapBb?: number;
  readonly oopRangeByCombo: Readonly<Record<string, number>>;
  readonly ipRangeByCombo: Readonly<Record<string, number>>;
  readonly flopBetMenu: RiverBetMenu;
  readonly nodeLocks?: readonly SolverNodeLock[];
}

export interface FlopLeafEvaluator {
  (input: CfvLeafFeatureInput): {
    readonly oopComboEvBb: Float32Array;
    readonly ipComboEvBb: Float32Array;
  };
}

export type FlopLeafMode = 'neural_current_reach' | 'pure_equity' | 'equity_realization';

export interface FlopSolverSession extends RiverSolverSession {
  readonly usedNeuralLeaf: boolean;
  readonly leafMode: FlopLeafMode;
  getLeafRefreshCount(): number;
}

const DECK_INDEX = new Map<string, number>(HOLDEM_DECK.map((c, idx) => [c, idx]));
const COMBO_1326_INDEX = new Map<string, number>(HOLDEM_COMBOS.map((c, idx) => [c.id, idx]));

interface PrecomputedRunoutTable {
  readonly liveIdx: Int32Array;
  readonly card0: Int32Array;
  readonly card1: Int32Array;
  readonly bucketStarts: Int32Array;
  readonly bucketEnds: Int32Array;
}

/**
 * Builds a deterministic, unbiased (turn, river) runout set from all remaining pairs
 * (exact all 1,176 pairs for small ranges R <= 24, or 96 seeded Fisher-Yates pairs otherwise)
 * so true check-down equity captures flush draws, straight draws, and overcards accurately.
 */
function buildBalancedFlopRunouts(
  blockedSet: ReadonlySet<string>,
  comboCount: number,
): readonly [number, number, number, number][] {
  const remaining: { deckIdx: number; evalCode: number }[] = [];
  for (let i = 0; i < HOLDEM_DECK.length; i += 1) {
    const c = HOLDEM_DECK[i]!;
    if (!blockedSet.has(c)) {
      remaining.push({ deckIdx: i, evalCode: encodeCard(c) });
    }
  }
  const n = remaining.length;
  const allPairs: [number, number, number, number][] = [];
  for (let i = 0; i < n; i += 1) {
    const a = remaining[i]!;
    for (let j = i + 1; j < n; j += 1) {
      const b = remaining[j]!;
      allPairs.push([a.deckIdx, b.deckIdx, a.evalCode, b.evalCode]);
    }
  }
  if (comboCount <= 24 || allPairs.length <= 96) {
    return allPairs;
  }
  // Deterministic Mulberry32 Fisher-Yates partial shuffle for unbiased 96-runout coverage
  let seed = 0x5f3759df ^ (n * 2654435761);
  const nextRand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const target = 96;
  for (let i = 0; i < target; i += 1) {
    const j = i + Math.floor(nextRand() * (allPairs.length - i));
    const tmp = allPairs[i]!;
    allPairs[i] = allPairs[j]!;
    allPairs[j] = tmp;
  }
  return allPairs.slice(0, target);
}

function buildRunoutShowdownTables(
  spec: FlopSubgameSpec,
  combos: RiverComboContext,
): readonly PrecomputedRunoutTable[] {
  const blockedSet = new Set<string>([...spec.flopBoard, ...(spec.deadCards ?? [])]);
  const runouts = buildBalancedFlopRunouts(blockedSet, combos.count);
  const b0 = encodeCard(spec.flopBoard[0]);
  const b1 = encodeCard(spec.flopBoard[1]);
  const b2 = encodeCard(spec.flopBoard[2]);
  const R = combos.count;
  const evalC0 = new Int32Array(R);
  const evalC1 = new Int32Array(R);
  for (let i = 0; i < R; i += 1) {
    evalC0[i] = encodeCard(combos.comboCards[i]![0]);
    evalC1[i] = encodeCard(combos.comboCards[i]![1]);
  }

  const tables: PrecomputedRunoutTable[] = [];
  for (let r = 0; r < runouts.length; r += 1) {
    const [tDeck, rDeck, tEval, rEval] = runouts[r]!;
    const entries: { idx: number; c0: number; c1: number; score: number }[] = [];
    for (let i = 0; i < R; i += 1) {
      const c0 = combos.card0[i]!;
      const c1 = combos.card1[i]!;
      if (c0 === tDeck || c1 === tDeck || c0 === rDeck || c1 === rDeck) continue;
      const sc = evaluateSevenCodesUnchecked(evalC0[i]!, evalC1[i]!, b0, b1, b2, tEval, rEval);
      entries.push({ idx: i, c0, c1, score: sc });
    }
    entries.sort((a, b) => a.score - b.score);
    const m = entries.length;
    const liveIdx = new Int32Array(m);
    const card0 = new Int32Array(m);
    const card1 = new Int32Array(m);
    const starts: number[] = [];
    const ends: number[] = [];
    for (let j = 0; j < m; j += 1) {
      const e = entries[j]!;
      liveIdx[j] = e.idx;
      card0[j] = e.c0;
      card1[j] = e.c1;
    }
    let cur = 0;
    while (cur < m) {
      let end = cur + 1;
      while (end < m && entries[end]!.score === entries[cur]!.score) end += 1;
      starts.push(cur);
      ends.push(end);
      cur = end;
    }
    tables.push({
      liveIdx,
      card0,
      card1,
      bucketStarts: Int32Array.from(starts),
      bucketEnds: Int32Array.from(ends),
    });
  }
  return tables;
}

/**
 * Builds a deterministic stratified 8-runout (turn, river) sample for coarse hand ordering.
 */
function buildStratifiedFlopRunouts(blockedSet: ReadonlySet<string>): readonly [number, number][] {
  const remaining: number[] = [];
  for (const c of HOLDEM_DECK) {
    if (!blockedSet.has(c)) remaining.push(encodeCard(c));
  }
  const n = remaining.length;
  const pairs: [number, number][] = [];
  const step = Math.max(1, Math.floor(n / 8));
  for (let k = 0; k < 8 && pairs.length < 8; k += 1) {
    const i1 = (k * step) % n;
    const i2 = (i1 + Math.max(1, Math.floor(n / 3)) + k) % n;
    if (i1 !== i2) {
      pairs.push([remaining[i1]!, remaining[i2]!]);
    }
  }
  return pairs;
}

export function buildFlopComboContext(spec: FlopSubgameSpec): RiverComboContext {
  assertCardArray(spec.flopBoard, 'flopSubgame.flopBoard');
  if (spec.flopBoard.length !== 3 || new Set(spec.flopBoard).size !== 3) {
    throw new RangeError('Flop subgame requires 3 unique board cards');
  }
  const deadCards = spec.deadCards ?? [];
  if (deadCards.length > 0) {
    assertCardArray(deadCards, 'flopSubgame.deadCards');
  }
  const blockedSet = new Set<string>([...spec.flopBoard, ...deadCards]);
  const runouts = buildStratifiedFlopRunouts(blockedSet);

  const b0 = encodeCard(spec.flopBoard[0]);
  const b1 = encodeCard(spec.flopBoard[1]);
  const b2 = encodeCard(spec.flopBoard[2]);

  const liveEntries: {
    c0: number;
    c1: number;
    idx1326: number;
    score: number;
    oopW: number;
    ipW: number;
    handClass: string;
    comboId: string;
    cards: readonly [string, string];
  }[] = [];

  for (let i = 0; i < HOLDEM_COMBOS.length; i += 1) {
    const combo = HOLDEM_COMBOS[i]!;
    if (blockedSet.has(combo.cards[0]) || blockedSet.has(combo.cards[1])) continue;
    const oopW = spec.oopRangeByCombo[combo.id] ?? 0;
    const ipW = spec.ipRangeByCombo[combo.id] ?? 0;
    if (oopW <= 0 && ipW <= 0) continue;

    const h0 = encodeCard(combo.cards[0]);
    const h1 = encodeCard(combo.cards[1]);
    let scoreSum = 0;
    let used = 0;
    for (let r = 0; r < runouts.length; r += 1) {
      const [tCard, rCard] = runouts[r]!;
      if (tCard === h0 || tCard === h1 || rCard === h0 || rCard === h1) continue;
      scoreSum += evaluateSevenCodesUnchecked(h0, h1, b0, b1, b2, tCard, rCard);
      used += 1;
    }
    const avgScore = used > 0 ? Math.round(scoreSum / used) : 0;

    liveEntries.push({
      c0: DECK_INDEX.get(combo.cards[0])!,
      c1: DECK_INDEX.get(combo.cards[1])!,
      idx1326: COMBO_1326_INDEX.get(combo.id)!,
      score: avgScore,
      oopW: Math.max(0, oopW),
      ipW: Math.max(0, ipW),
      handClass: combo.handClass,
      comboId: combo.id,
      cards: combo.cards,
    });
  }

  liveEntries.sort((a, b) => a.score - b.score);
  const count = liveEntries.length;
  const card0 = new Int32Array(count);
  const card1 = new Int32Array(count);
  const combo1326Idx = new Int32Array(count);
  const combo1326ToLiveIdx = new Int32Array(1326).fill(-1);
  const scores = new Float64Array(count);
  const oopPrior = new Float64Array(count);
  const ipPrior = new Float64Array(count);
  const handClasses: string[] = [];
  const comboIds: string[] = [];
  const comboCards: (readonly [string, string])[] = [];

  for (let i = 0; i < count; i += 1) {
    const e = liveEntries[i]!;
    card0[i] = e.c0;
    card1[i] = e.c1;
    combo1326Idx[i] = e.idx1326;
    combo1326ToLiveIdx[e.idx1326] = i;
    scores[i] = e.score;
    oopPrior[i] = e.oopW;
    ipPrior[i] = e.ipW;
    handClasses.push(e.handClass);
    comboIds.push(e.comboId);
    comboCards.push(e.cards);
  }

  const starts: number[] = [];
  const ends: number[] = [];
  let cursor = 0;
  while (cursor < count) {
    let end = cursor + 1;
    while (end < count && scores[end] === scores[cursor]) end += 1;
    starts.push(cursor);
    ends.push(end);
    cursor = end;
  }

  let z = 0;
  for (let i = 0; i < count; i += 1) {
    if (oopPrior[i]! <= 0) continue;
    const a0 = card0[i]!;
    const a1 = card1[i]!;
    for (let j = 0; j < count; j += 1) {
      if (ipPrior[j]! <= 0) continue;
      const b0c = card0[j]!;
      const b1c = card1[j]!;
      if (a0 === b0c || a0 === b1c || a1 === b0c || a1 === b1c) continue;
      z += oopPrior[i]! * ipPrior[j]!;
    }
  }
  if (z <= 0) {
    throw new RangeError('Flop subgame has zero disjoint OOP vs IP weight');
  }

  return {
    count,
    card0,
    card1,
    combo1326Idx,
    combo1326ToLiveIdx,
    scores,
    oopPrior,
    ipPrior,
    handClasses,
    comboIds,
    comboCards,
    bucketStarts: Int32Array.from(starts),
    bucketEnds: Int32Array.from(ends),
    normalizationZ: z,
  };
}

function normalizeActionVec(raw: readonly number[], numActions: number): Float64Array {
  const norm = new Float64Array(numActions);
  let sum = 0;
  for (let a = 0; a < numActions; a += 1) {
    const v = Math.max(0, raw[a] ?? 0);
    norm[a] = v;
    sum += v;
  }
  if (sum <= 0) {
    norm.fill(1 / numActions);
  } else {
    for (let a = 0; a < numActions; a += 1) {
      norm[a] = norm[a]! / sum;
    }
  }
  return norm;
}

/**
 * Depth-limited Flop DCFR solver.
 * Solves the full Flop betting tree explicitly and supports two clean, unblended leaf modes:
 * - `'neural_current_reach'`: re-queries `leafEvaluator` every `leafRefreshInterval` iterations
 *   using the ACTUAL conditioned OOP & IP reach vectors reaching each continuation leaf node
 *   (no frozen root priors and no arbitrary 65/35 equity hack).
 * - `'pure_equity'`: pure O(R) exact card-removal showdown equity baseline over stratified runouts.
 */
export function createFlopSolverSession(
  spec: FlopSubgameSpec,
  params: DcfrParams = DEFAULT_DCFR_PARAMS,
  leafEvaluator?: FlopLeafEvaluator | null,
  options?: {
    readonly leafMode?: FlopLeafMode;
    readonly leafRefreshInterval?: number;
  },
): FlopSolverSession {
  const combos = buildFlopComboContext(spec);
  const R = combos.count;
  const nodes: RiverTreeNode[] = buildRiverTree(spec.potBb, spec.effectiveStackBb, spec.flopBetMenu);
  const terminalScratch = createTerminalScratch(R);
  const requestedMode: FlopLeafMode =
    options?.leafMode ?? (leafEvaluator ? 'neural_current_reach' : 'pure_equity');
  const useNeural = requestedMode === 'neural_current_reach' && Boolean(leafEvaluator);
  const activeLeafMode: FlopLeafMode = useNeural
    ? 'neural_current_reach'
    : requestedMode === 'equity_realization'
      ? 'equity_realization'
      : 'pure_equity';
  const refreshInterval = Math.max(1, options?.leafRefreshInterval ?? 10);
  let leafRefreshCount = 0;

  // True multi-runout check-down equity tables (C4 fix: avoids 100/0 winner-takes-all strawman)
  const runoutTables = activeLeafMode === 'neural_current_reach' ? [] : buildRunoutShowdownTables(spec, combos);
  const runoutOppScratch = new Float64Array(R);
  const runoutCardSum = new Float64Array(52);
  const runoutLowerCard = new Float64Array(52);
  const runoutBucketCard = new Float64Array(52);
  const runoutByIdx = new Float64Array(R);
  const runoutBucketByIdx = new Float64Array(R);

  // Per-terminal-node EMA reaches (C5 fix: avoids raw current-iterate oscillation) and neural leaf EVs (C3 fix: no [0,1] clamp)
  const leafOopEmaByNode = new Map<number, Float64Array>();
  const leafIpEmaByNode = new Map<number, Float64Array>();
  const leafEvByNode = new Map<
    number,
    { readonly oopEvBb: Float32Array; readonly ipEvBb: Float32Array }
  >();
  const flooredOopScratch = new Float64Array(R);
  const flooredIpScratch = new Float64Array(R);

  for (const node of nodes) {
    if (!node.terminal || node.reason !== 'showdown') continue;
    leafOopEmaByNode.set(node.id, new Float64Array(combos.oopPrior));
    leafIpEmaByNode.set(node.id, new Float64Array(combos.ipPrior));
    if (useNeural) {
      leafEvByNode.set(node.id, {
        oopEvBb: new Float32Array(R),
        ipEvBb: new Float32Array(R),
      });
    }
  }

  function refreshLeafSharesFromCurrentReaches(): void {
    if (!useNeural || !leafEvaluator) return;
    leafRefreshCount += 1;
    for (const node of nodes) {
      if (!node.terminal || node.reason !== 'showdown') continue;
      const oopEma = leafOopEmaByNode.get(node.id)!;
      const ipEma = leafIpEmaByNode.get(node.id)!;
      // C5 fix: floor query reaches with 0.02 * prior so zero-reach leaves never feed all-zeros to the net
      let oopSum = 0;
      let ipSum = 0;
      for (let i = 0; i < R; i += 1) {
        const ow = 0.98 * oopEma[i]! + 0.02 * combos.oopPrior[i]!;
        const iw = 0.98 * ipEma[i]! + 0.02 * combos.ipPrior[i]!;
        flooredOopScratch[i] = ow;
        flooredIpScratch[i] = iw;
        oopSum += ow;
        ipSum += iw;
      }
      const totalPot = spec.potBb + node.invest0 + node.invest1;
      const remStack = Math.max(0, spec.effectiveStackBb - node.invest0);
      const pred = leafEvaluator({
        board: spec.flopBoard,
        potBb: totalPot,
        effectiveStackBb: remStack,
        scores: combos.scores,
        oopWeights: flooredOopScratch,
        ipWeights: flooredIpScratch,
      });
      // C3 fix: bound to physical range [-remStack, totalPot + remStack] (never [0, 1]*pot)
      // and re-apply zero-sum pot conservation across the floored reaches.
      const entry = leafEvByNode.get(node.id)!;
      const lo = -remStack;
      const hi = totalPot + remStack;
      let oopWeightedEv = 0;
      let ipWeightedEv = 0;
      for (let i = 0; i < R; i += 1) {
        const oe = Math.max(lo, Math.min(hi, pred.oopComboEvBb[i]!));
        const ie = Math.max(lo, Math.min(hi, pred.ipComboEvBb[i]!));
        entry.oopEvBb[i] = oe;
        entry.ipEvBb[i] = ie;
        oopWeightedEv += flooredOopScratch[i]! * oe;
        ipWeightedEv += flooredIpScratch[i]! * ie;
      }
      const oopMean = oopSum > 1e-12 ? oopWeightedEv / oopSum : totalPot * 0.5;
      const ipMean = ipSum > 1e-12 ? ipWeightedEv / ipSum : totalPot * 0.5;
      const drift = (oopMean + ipMean - totalPot) * 0.5;
      if (Math.abs(drift) > 1e-9) {
        for (let i = 0; i < R; i += 1) {
          entry.oopEvBb[i] = entry.oopEvBb[i]! - drift;
          entry.ipEvBb[i] = entry.ipEvBb[i]! - drift;
        }
      }
    }
  }

  if (useNeural) {
    refreshLeafSharesFromCurrentReaches();
  }

  const regretsByNode = new Map<number, Float64Array>();
  const cumStratByNode = new Map<number, Float64Array>();
  const sigmaByNode = new Map<number, Float64Array>();
  const actionCfvsByNode = new Map<number, readonly Float64Array[]>();
  const nextReachByNode = new Map<number, Float64Array>();
  const oppChildCfvByNode = new Map<number, Float64Array>();
  const lockedStratByNode = new Map<number, Float64Array>();

  for (const node of nodes) {
    if (!node.terminal) {
      const numActions = node.actions.length;
      const len = numActions * R;
      regretsByNode.set(node.id, new Float64Array(len));
      cumStratByNode.set(node.id, new Float64Array(len));
      sigmaByNode.set(node.id, new Float64Array(len));
      actionCfvsByNode.set(
        node.id,
        Array.from({ length: numActions }, () => new Float64Array(R)),
      );
      nextReachByNode.set(node.id, new Float64Array(R));
      oppChildCfvByNode.set(node.id, new Float64Array(R));
    }
  }

  if (spec.nodeLocks && spec.nodeLocks.length > 0) {
    const weakCutoff = Math.floor(R / 3);
    const strongCutoff = Math.floor((2 * R) / 3);
    for (const lock of spec.nodeLocks) {
      const node = nodes[lock.nodeId];
      if (!node || node.terminal) continue;
      const numActions = node.actions.length;
      if (lock.actionFrequencies.length !== numActions) continue;
      const baseNorm = normalizeActionVec(lock.actionFrequencies, numActions);
      const bMap = lock.bucketActionFrequencies;
      const weakNorm =
        bMap?.weak && bMap.weak.length === numActions
          ? normalizeActionVec(bMap.weak, numActions)
          : baseNorm;
      const medNorm =
        bMap?.medium && bMap.medium.length === numActions
          ? normalizeActionVec(bMap.medium, numActions)
          : baseNorm;
      const strongNorm =
        bMap?.strong && bMap.strong.length === numActions
          ? normalizeActionVec(bMap.strong, numActions)
          : baseNorm;

      const mat = new Float64Array(numActions * R);
      for (let i = 0; i < R; i += 1) {
        const vec = i < weakCutoff ? weakNorm : i < strongCutoff ? medNorm : strongNorm;
        for (let a = 0; a < numActions; a += 1) {
          mat[a * R + i] = vec[a]!;
        }
      }
      lockedStratByNode.set(lock.nodeId, mat);
    }
  }

  const leafCfvScratch = new Float64Array(R);

  function evalMultiRunoutEquityTerminal(
    node: Extract<RiverTreeNode, { terminal: true }>,
    traverser: 0 | 1,
    oppWeightedReach: Float64Array,
    outCfv: Float64Array,
    applyRealization: boolean,
  ): void {
    outCfv.fill(0);
    const totalPot = spec.potBb + node.invest0 + node.invest1;
    const rakePct = spec.rakePct ?? 0;
    const rakeCapBb = spec.rakeCapBb ?? 0;
    const rakeBb =
      rakePct > 0 ? Math.min(totalPot * rakePct, rakeCapBb > 0 ? rakeCapBb : totalPot) : 0;
    const netPot = Math.max(0, totalPot - rakeBb);
    const commit = node.invest0;

    // Optional fixed equity-realization shift (IP ~1.05x, OOP ~0.90x -> zero-sum +/- 0.05 * netPot shift)
    const eqrShift = applyRealization ? (traverser === 0 ? -0.05 * netPot : 0.05 * netPot) : 0;
    const winPayoff = netPot - commit + eqrShift;
    const tiePayoff = netPot * 0.5 - commit + eqrShift;
    const losePayoff = -commit + eqrShift;

    // Track per-combo valid opponent mass across non-colliding runouts to avoid card-removal shrinkage
    runoutOppScratch.fill(0);
    for (let rIdx = 0; rIdx < runoutTables.length; rIdx += 1) {
      const tbl = runoutTables[rIdx]!;
      const m = tbl.liveIdx.length;
      runoutCardSum.fill(0);
      let totalX = 0;
      for (let j = 0; j < m; j += 1) {
        const x = oppWeightedReach[tbl.liveIdx[j]!]!;
        runoutByIdx[j] = x;
        if (x === 0) continue;
        totalX += x;
        const c0 = tbl.card0[j]!;
        const c1 = tbl.card1[j]!;
        runoutCardSum[c0] = runoutCardSum[c0]! + x;
        runoutCardSum[c1] = runoutCardSum[c1]! + x;
      }
      if (totalX <= 0) continue;

      runoutLowerCard.fill(0);
      let lowerTotal = 0;
      for (let bk = 0; bk < tbl.bucketStarts.length; bk += 1) {
        const start = tbl.bucketStarts[bk]!;
        const end = tbl.bucketEnds[bk]!;
        let bucketTotal = 0;
        runoutBucketCard.fill(0);
        for (let j = start; j < end; j += 1) {
          const x = runoutByIdx[j]!;
          runoutBucketByIdx[j] = x;
          if (x === 0) continue;
          bucketTotal += x;
          const c0 = tbl.card0[j]!;
          const c1 = tbl.card1[j]!;
          runoutBucketCard[c0] = runoutBucketCard[c0]! + x;
          runoutBucketCard[c1] = runoutBucketCard[c1]! + x;
        }
        for (let i = start; i < end; i += 1) {
          const c0 = tbl.card0[i]!;
          const c1 = tbl.card1[i]!;
          const validOpp = totalX - runoutCardSum[c0]! - runoutCardSum[c1]! + runoutByIdx[i]!;
          const winReach = lowerTotal - runoutLowerCard[c0]! - runoutLowerCard[c1]!;
          const tieReach = bucketTotal - runoutBucketCard[c0]! - runoutBucketCard[c1]! + runoutBucketByIdx[i]!;
          const loseReach = validOpp - winReach - tieReach;
          const tIdx = tbl.liveIdx[i]!;
          outCfv[tIdx] = outCfv[tIdx]! + (winReach * winPayoff + tieReach * tiePayoff + loseReach * losePayoff);
          runoutOppScratch[tIdx] = runoutOppScratch[tIdx]! + validOpp;
        }
        if (bucketTotal !== 0) {
          lowerTotal += bucketTotal;
          for (let c = 0; c < 52; c += 1) {
            runoutLowerCard[c] = runoutLowerCard[c]! + runoutBucketCard[c]!;
          }
        }
      }
    }

    // Re-scale each combo's accumulated runout CFV to its exact flop-level validOpp weight
    const { cardSum, byLiveIdx } = terminalScratch;
    cardSum.fill(0);
    let directTotalX = 0;
    for (let j = 0; j < R; j += 1) {
      const x = oppWeightedReach[j]!;
      byLiveIdx[j] = x;
      if (x === 0) continue;
      directTotalX += x;
      cardSum[combos.card0[j]!] = cardSum[combos.card0[j]!]! + x;
      cardSum[combos.card1[j]!] = cardSum[combos.card1[j]!]! + x;
    }
    for (let i = 0; i < R; i += 1) {
      const denom = runoutOppScratch[i]!;
      if (denom > 1e-12) {
        const directValidOpp =
          directTotalX - cardSum[combos.card0[i]!]! - cardSum[combos.card1[i]!]! + byLiveIdx[i]!;
        outCfv[i] = (outCfv[i]! / denom) * directValidOpp;
      } else {
        outCfv[i] = 0;
      }
    }
  }

  function evalFlopTerminal(
    node: Extract<RiverTreeNode, { terminal: true }>,
    traverser: 0 | 1,
    oppWeightedReach: Float64Array,
    outCfv: Float64Array,
    recordReach = false,
  ): void {
    // C5 fix: update EMA of opponent reach reaching this continuation leaf (avoids raw iterate oscillation)
    if (recordReach && node.reason === 'showdown') {
      const targetEma = traverser === 0 ? leafIpEmaByNode.get(node.id) : leafOopEmaByNode.get(node.id);
      if (targetEma) {
        for (let i = 0; i < R; i += 1) {
          targetEma[i] = 0.85 * targetEma[i]! + 0.15 * oppWeightedReach[i]!;
        }
      }
    }

    if (node.reason === 'fold') {
      evalTerminalCfv(
        node,
        spec.potBb,
        traverser,
        combos,
        oppWeightedReach,
        outCfv,
        terminalScratch,
        spec.rakePct ?? 0,
        spec.rakeCapBb ?? 0,
      );
      return;
    }

    if (activeLeafMode === 'pure_equity' || activeLeafMode === 'equity_realization') {
      evalMultiRunoutEquityTerminal(
        node,
        traverser,
        oppWeightedReach,
        outCfv,
        activeLeafMode === 'equity_realization',
      );
      return;
    }

    const leaf = leafEvByNode.get(node.id);
    if (!leaf) {
      evalMultiRunoutEquityTerminal(node, traverser, oppWeightedReach, outCfv, false);
      return;
    }

    // Pure current-reach neural CFV leaf with exact O(R) card-removal validOpp scaling (unclamped physical bounds)
    const { cardSum, byLiveIdx } = terminalScratch;
    cardSum.fill(0);
    let totalX = 0;
    for (let j = 0; j < R; j += 1) {
      const x = oppWeightedReach[j]!;
      byLiveIdx[j] = x;
      if (x === 0) continue;
      totalX += x;
      const c0 = combos.card0[j]!;
      const c1 = combos.card1[j]!;
      cardSum[c0] = cardSum[c0]! + x;
      cardSum[c1] = cardSum[c1]! + x;
    }

    const totalPot = spec.potBb + node.invest0 + node.invest1;
    const rakePct = spec.rakePct ?? 0;
    const rakeCapBb = spec.rakeCapBb ?? 0;
    const rakeBb =
      rakePct > 0 ? Math.min(totalPot * rakePct, rakeCapBb > 0 ? rakeCapBb : totalPot) : 0;
    const rakeScale = totalPot > 0 ? Math.max(0, totalPot - rakeBb) / totalPot : 1;
    const commit = node.invest0;
    const leafEvs = traverser === 0 ? leaf.oopEvBb : leaf.ipEvBb;

    for (let i = 0; i < R; i += 1) {
      const validOpp =
        totalX - cardSum[combos.card0[i]!]! - cardSum[combos.card1[i]!]! + byLiveIdx[i]!;
      leafCfvScratch[i] = (leafEvs[i]! * rakeScale - commit) * validOpp;
    }
    outCfv.set(leafCfvScratch);
  }

  function currentStrategy(reg: Float64Array, numActions: number, outSigma: Float64Array): void {
    const uniform = 1 / numActions;
    for (let i = 0; i < R; i += 1) {
      let posSum = 0;
      for (let a = 0; a < numActions; a += 1) {
        const v = reg[a * R + i]!;
        if (v > 0) posSum += v;
      }
      if (posSum <= 0) {
        for (let a = 0; a < numActions; a += 1) outSigma[a * R + i] = uniform;
      } else {
        for (let a = 0; a < numActions; a += 1) {
          const v = reg[a * R + i]!;
          outSigma[a * R + i] = v > 0 ? v / posSum : 0;
        }
      }
    }
  }

  function traverse(
    nodeId: number,
    traverser: 0 | 1,
    ownReach: Float64Array,
    oppWeightedReach: Float64Array,
    posDisc: number,
    negDisc: number,
    stratWeight: number,
    outCfv: Float64Array,
  ): void {
    const node = nodes[nodeId]!;
    if (node.terminal) {
      evalFlopTerminal(node, traverser, oppWeightedReach, outCfv, true);
      return;
    }

    const numActions = node.actions.length;
    const reg = regretsByNode.get(nodeId)!;
    const cum = cumStratByNode.get(nodeId)!;
    const sigma = sigmaByNode.get(nodeId)!;
    const locked = lockedStratByNode.get(nodeId);
    if (locked) {
      sigma.set(locked);
    } else {
      currentStrategy(reg, numActions, sigma);
    }

    if (node.player === traverser) {
      const actionCfvs = actionCfvsByNode.get(nodeId)!;
      const nextOwn = nextReachByNode.get(nodeId)!;
      outCfv.fill(0);
      for (let a = 0; a < numActions; a += 1) {
        for (let i = 0; i < R; i += 1) {
          const s = sigma[a * R + i]!;
          nextOwn[i] = ownReach[i]! * s;
          cum[a * R + i] = cum[a * R + i]! + stratWeight * ownReach[i]! * s;
        }
        const childCfv = actionCfvs[a]!;
        traverse(
          node.actions[a]!.nextNodeId,
          traverser,
          nextOwn,
          oppWeightedReach,
          posDisc,
          negDisc,
          stratWeight,
          childCfv,
        );
        for (let i = 0; i < R; i += 1) {
          outCfv[i] = outCfv[i]! + sigma[a * R + i]! * childCfv[i]!;
        }
      }

      if (!locked) {
        for (let a = 0; a < numActions; a += 1) {
          const childCfv = actionCfvs[a]!;
          const base = a * R;
          for (let i = 0; i < R; i += 1) {
            const prev = reg[base + i]!;
            const discounted = prev >= 0 ? prev * posDisc : prev * negDisc;
            reg[base + i] = discounted + (childCfv[i]! - outCfv[i]!);
          }
        }
      }
    } else {
      outCfv.fill(0);
      const childCfv = oppChildCfvByNode.get(nodeId)!;
      const nextOpp = nextReachByNode.get(nodeId)!;
      for (let a = 0; a < numActions; a += 1) {
        for (let j = 0; j < R; j += 1) {
          nextOpp[j] = oppWeightedReach[j]! * sigma[a * R + j]!;
        }
        traverse(
          node.actions[a]!.nextNodeId,
          traverser,
          ownReach,
          nextOpp,
          posDisc,
          negDisc,
          stratWeight,
          childCfv,
        );
        for (let i = 0; i < R; i += 1) {
          outCfv[i] = outCfv[i]! + childCfv[i]!;
        }
      }
    }
  }

  const rootOnes = new Float64Array(R).fill(1);
  const cfvScratch = new Float64Array(R);
  let iteration = 0;

  function stepIterations(count: number): void {
    for (let k = 0; k < count; k += 1) {
      iteration += 1;
      const t = iteration;
      const posDisc =
        t === 1 ? 1 : Math.pow(t - 1, params.alpha) / (Math.pow(t - 1, params.alpha) + 1);
      const negDisc =
        t === 1
          ? 1
          : params.beta === 0
            ? 0.5
            : Math.pow(t - 1, params.beta) / (Math.pow(t - 1, params.beta) + 1);
      const stratWeight = Math.pow(t / (t + 1), params.gamma);

      traverse(0, 0, rootOnes, combos.ipPrior, posDisc, negDisc, stratWeight, cfvScratch);
      traverse(0, 1, rootOnes, combos.oopPrior, posDisc, negDisc, stratWeight, cfvScratch);
      if (useNeural && iteration % refreshInterval === 0) {
        refreshLeafSharesFromCurrentReaches();
      }
    }
  }

  function getInternalState(): RiverSolveInternal {
    const avgStrategyByNode = new Map<number, Float64Array>();
    for (const node of nodes) {
      if (node.terminal) continue;
      const numActions = node.actions.length;
      const avg = new Float64Array(numActions * R);
      const locked = lockedStratByNode.get(node.id);
      if (locked) {
        avg.set(locked);
      } else {
        const cum = cumStratByNode.get(node.id)!;
        const uniform = 1 / numActions;
        for (let i = 0; i < R; i += 1) {
          let sum = 0;
          for (let a = 0; a < numActions; a += 1) sum += cum[a * R + i]!;
          for (let a = 0; a < numActions; a += 1) {
            avg[a * R + i] = sum <= 0 ? uniform : cum[a * R + i]! / sum;
          }
        }
      }
      avgStrategyByNode.set(node.id, avg);
    }

    function evalAvgStrategy(
      nodeId: number,
      traverser: 0 | 1,
      oppWeightedReach: Float64Array,
      outCfv: Float64Array,
    ): void {
      const node = nodes[nodeId]!;
      if (node.terminal) {
        evalFlopTerminal(node, traverser, oppWeightedReach, outCfv);
        return;
      }
      const avg = avgStrategyByNode.get(nodeId)!;
      const numActions = node.actions.length;
      outCfv.fill(0);
      const childCfv = new Float64Array(R);
      if (node.player === traverser) {
        for (let a = 0; a < numActions; a += 1) {
          evalAvgStrategy(node.actions[a]!.nextNodeId, traverser, oppWeightedReach, childCfv);
          for (let i = 0; i < R; i += 1) {
            outCfv[i] = outCfv[i]! + avg[a * R + i]! * childCfv[i]!;
          }
        }
      } else {
        const nextOpp = new Float64Array(R);
        for (let a = 0; a < numActions; a += 1) {
          for (let j = 0; j < R; j += 1) nextOpp[j] = oppWeightedReach[j]! * avg[a * R + j]!;
          evalAvgStrategy(node.actions[a]!.nextNodeId, traverser, nextOpp, childCfv);
          for (let i = 0; i < R; i += 1) outCfv[i] = outCfv[i]! + childCfv[i]!;
        }
      }
    }

    const oopCfv = new Float64Array(R);
    const ipCfv = new Float64Array(R);
    evalAvgStrategy(0, 0, combos.ipPrior, oopCfv);
    evalAvgStrategy(0, 1, combos.oopPrior, ipCfv);
    let oopSum = 0;
    let ipSum = 0;
    for (let i = 0; i < R; i += 1) {
      oopSum += combos.oopPrior[i]! * oopCfv[i]!;
      ipSum += combos.ipPrior[i]! * ipCfv[i]!;
    }

    // Adapt spec to RiverSubgameSpec shape for standard inspectRiverNode & BR consumers
    const compatSpec = {
      spotId: spec.spotId,
      board: [
        spec.flopBoard[0],
        spec.flopBoard[1],
        spec.flopBoard[2],
        spec.flopBoard[0],
        spec.flopBoard[1],
      ] as readonly [string, string, string, string, string],
      deadCards: spec.deadCards,
      potBb: spec.potBb,
      effectiveStackBb: spec.effectiveStackBb,
      rakePct: spec.rakePct,
      rakeCapBb: spec.rakeCapBb,
      oopRangeByCombo: spec.oopRangeByCombo,
      ipRangeByCombo: spec.ipRangeByCombo,
      betMenu: spec.flopBetMenu,
      nodeLocks: spec.nodeLocks,
    };

    return {
      spec: compatSpec,
      combos,
      nodes,
      avgStrategyByNode,
      oopEvBb: oopSum / combos.normalizationZ,
      ipEvBb: ipSum / combos.normalizationZ,
    };
  }

  function computeExploitability(): RiverBestResponseResult {
    return computeRiverBestResponse(getInternalState());
  }

  return {
    usedNeuralLeaf: useNeural,
    leafMode: activeLeafMode,
    getLeafRefreshCount: () => leafRefreshCount,
    stepIterations,
    getIteration: () => iteration,
    getInternalState,
    computeExploitability,
  };
}
