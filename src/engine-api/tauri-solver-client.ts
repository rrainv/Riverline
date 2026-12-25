import {
  buildRiverComboContext,
  buildRiverTree,
  createTurnSolverSession,
  DEFAULT_DCFR_PARAMS,
  GOLDEN_V2_FLOP_MENU,
  inspectRiverNode,
  type DcfrParams,
  type FlopSubgameSpec,
  type RiverSolveInternal,
  type RiverSubgameSpec,
  type SolvedNodeInspection,
  type TurnConditionedRiverSpot,
  type TurnSolverSession,
  type TurnSubgameSpec,
} from '../../engine';
import { readNativeSolveProgress, tauriInvoke } from '../domain/desktop/desktopBridge';
import { FLOP_BASELINE_ITERATIONS, inspectFlopNode, solveFlopBaseline, type FlopBaselineSolve } from './flop-baseline';
import type { SolverClient, SolverCompletionResult, SolverProgressSnapshot } from './solver-client';

interface NativeTurnRunoutDto {
  readonly card: number;
  readonly weight: number;
  readonly oopEvBb: number;
  readonly ipEvBb: number;
}

interface NativeRiverSolveResponse {
  readonly stopReason: 'converged' | 'max_iterations' | 'cancelled';
  readonly iteration: number;
  readonly elapsedMs: number;
  readonly oopEvBb: number;
  readonly ipEvBb: number;
  readonly exploitabilityPctPot: number;
  readonly rootAvgStrategy: readonly number[];
  readonly rootOopComboEvs: readonly number[];
  readonly rootIpComboEvs: readonly number[];
  readonly riverRunouts?: readonly NativeTurnRunoutDto[];
}

function normalizeActionVec(vec: readonly number[], len: number): number[] {
  let sum = 0;
  for (let i = 0; i < len; i += 1) sum += Math.max(0, vec[i] ?? 0);
  if (sum <= 1e-12) return Array.from({ length: len }, () => 1 / Math.max(1, len));
  return Array.from({ length: len }, (_, i) => Math.max(0, vec[i] ?? 0) / sum);
}

/** Each action's value in bb per hand at a solved turn node, or null when the solve is gone. */
async function readTurnActionEvs(nodeId: number, expectedLength: number): Promise<Float64Array | null> {
  const flat = await tauriInvoke<readonly (number | null)[] | null>('inspect_native_turn_node_evs', { nodeId });
  return flat && flat.length === expectedLength ? Float64Array.from(flat, (v) => v ?? NaN) : null;
}

const PROGRESS_EVERY_MS = 400;

/** Runs a native solve and reports how far it is while it runs. */
async function withProgress<T>(
  run: () => Promise<T>,
  maxIterations: number,
  onProgress: ((progress: SolverProgressSnapshot) => void) | undefined,
): Promise<T> {
  if (!onProgress) return run();
  const started = Date.now();
  let running = true;
  const timer = setInterval(() => {
    void readNativeSolveProgress().then((now) => {
      if (!running || !now) return;
      onProgress({
        iteration: Math.round(now.fraction * maxIterations),
        maxIterations,
        elapsedMs: Date.now() - started,
        exploitabilityPctPot: null,
        rootInspection: null,
        secondsLeft: now.secondsLeft,
      });
    });
  }, PROGRESS_EVERY_MS);
  try {
    return await run();
  } finally {
    running = false;
    clearInterval(timer);
  }
}

/**
 * Solver client for the desktop app: river and turn go to the native Rust solver, a flop to the
 * neural flop solver. The network knows one bet menu and no locked hands, so a flop asked for with
 * anything else goes to the wrapped fallback client.
 */
export function createTauriSolverClient(fallbackClient: SolverClient): SolverClient {
  let currentSeq = 0;
  let activeSolveSeq = 0;
  let activeRiverInternal: RiverSolveInternal | null = null;
  let activeTurnSession: TurnSolverSession | null = null;
  let activeStrategyMap: Map<number, Float64Array> | null = null;
  let activeInspectionCache: Map<number, SolvedNodeInspection> | null = null;
  let activeFlop: FlopBaselineSolve | null = null;
  let activeMode: 'native_river' | 'native_turn' | 'native_flop' | 'fallback' = 'fallback';

  return {
    async startRiverSolve(
      spec: RiverSubgameSpec,
      options?: {
        readonly params?: Partial<DcfrParams>;
        readonly targetExploitabilityPct?: number;
        readonly onProgress?: (progress: SolverProgressSnapshot) => void;
      },
    ): Promise<SolverCompletionResult> {
      const seq = ++currentSeq;
      fallbackClient.cancel();
      activeMode = 'native_river';
      activeRiverInternal = null;
      activeTurnSession = null;
      activeStrategyMap = null;
      activeInspectionCache = null;
      const combos = buildRiverComboContext(spec);
      const nodes = buildRiverTree(spec.potBb, spec.effectiveStackBb, spec.betMenu);
      const params: DcfrParams = { ...DEFAULT_DCFR_PARAMS, ...options?.params };
      const R = combos.count;

      const flatNodes = nodes.map((node) => ({
        isTerminal: node.terminal,
        player: node.terminal ? (node.folder ?? 0) : node.player,
        terminalReason: node.terminal && node.reason === 'showdown' ? 1 : 0,
        invest0: node.invest0,
        invest1: node.invest1,
        actionNext: node.terminal ? [] : node.actions.map((a) => a.nextNodeId),
      }));

      const locks: Array<{ nodeId: number; matrixFlat: number[] }> = [];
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
          const matrixFlat = new Array<number>(numActions * R);
          for (let i = 0; i < R; i += 1) {
            const vec = i < weakCutoff ? weakNorm : i < strongCutoff ? medNorm : strongNorm;
            for (let a = 0; a < numActions; a += 1) {
              matrixFlat[a * R + i] = vec[a]!;
            }
          }
          locks.push({ nodeId: lock.nodeId, matrixFlat });
        }
      }

      const maxIterations = params.iterations;
      const response = await withProgress(() => tauriInvoke<NativeRiverSolveResponse>('solve_river_native', {
        request: {
          potBb: spec.potBb,
          rakePct: spec.rakePct ?? 0,
          rakeCapBb: spec.rakeCapBb ?? 0,
          oopBubbleFactor: spec.oopBubbleFactor ?? 1.0,
          ipBubbleFactor: spec.ipBubbleFactor ?? 1.0,
          alpha: params.alpha,
          beta: params.beta,
          gamma: params.gamma,
          card0: Array.from(combos.card0),
          card1: Array.from(combos.card1),
          scores: Array.from(combos.scores),
          oopPrior: Array.from(combos.oopPrior),
          ipPrior: Array.from(combos.ipPrior),
          bucketStarts: Array.from(combos.bucketStarts),
          bucketEnds: Array.from(combos.bucketEnds),
          normalizationZ: combos.normalizationZ,
          nodes: flatNodes,
          locks,
          maxIterations,
          targetExploitabilityPct: options?.targetExploitabilityPct ?? 0.35,
        },
      }), maxIterations, options?.onProgress);
      if (seq !== currentSeq) {
        throw new Error('Solve cancelled');
      }

      const avgStrategyByNode = new Map<number, Float64Array>();
      avgStrategyByNode.set(0, Float64Array.from(response.rootAvgStrategy));
      const childDecisionIds = nodes
        .map((n, idx) => (!n.terminal && idx > 0 ? idx : -1))
        .filter((idx) => idx > 0);
      if (childDecisionIds.length > 0) {
        const fetched = await Promise.all(
          childDecisionIds.map(async (nodeId) => {
            if (seq !== currentSeq) return { nodeId, vec: null };
            try {
              const vec = await tauriInvoke<number[] | null>('inspect_native_river_node', { nodeId });
              return { nodeId, vec };
            } catch {
              return { nodeId, vec: null };
            }
          }),
        );
        if (seq !== currentSeq) {
          throw new Error('Solve cancelled');
        }
        for (const { nodeId, vec } of fetched) {
          if (vec && vec.length > 0) {
            avgStrategyByNode.set(nodeId, Float64Array.from(vec));
          }
        }
      }

      const riverInternal: RiverSolveInternal = {
        spec,
        combos,
        nodes,
        avgStrategyByNode,
        oopEvBb: response.oopEvBb,
        ipEvBb: response.ipEvBb,
      };
      const inspectionCache = new Map<number, SolvedNodeInspection>();
      const rootInspection = inspectRiverNode(riverInternal, 0);
      if (rootInspection) {
        inspectionCache.set(0, rootInspection);
      }

      activeMode = 'native_river';
      activeSolveSeq = seq;
      activeStrategyMap = avgStrategyByNode;
      activeRiverInternal = riverInternal;
      activeInspectionCache = inspectionCache;

      options?.onProgress?.({
        iteration: response.iteration,
        maxIterations,
        elapsedMs: response.elapsedMs,
        exploitabilityPctPot: response.exploitabilityPctPot,
        rootInspection,
      });

      const RANKS_STR = '23456789TJQKA';
      const SUITS_STR = 'cdhs';
      const riverRunouts =
        response.riverRunouts && response.riverRunouts.length > 0
          ? response.riverRunouts.map((r) => ({
              riverCard: `${RANKS_STR[Math.floor(r.card / 4)]!}${SUITS_STR[r.card % 4]!}`,
              weight: r.weight,
              oopEvBb: Math.round(r.oopEvBb * 1000) / 1000,
              ipEvBb: Math.round(r.ipEvBb * 1000) / 1000,
              oopDeltaBb: Math.round((r.oopEvBb - response.oopEvBb) * 1000) / 1000,
            }))
          : undefined;

      return {
        stopReason: response.stopReason,
        iteration: response.iteration,
        elapsedMs: response.elapsedMs,
        oopEvBb: response.oopEvBb,
        ipEvBb: response.ipEvBb,
        exploitabilityPctPot: response.exploitabilityPctPot,
        rootInspection,
        ...(riverRunouts ? { riverRunouts } : {}),
      };
    },

    async startTurnSolve(
      spec: TurnSubgameSpec,
      options?: {
        readonly params?: Partial<DcfrParams>;
        readonly targetExploitabilityPct?: number;
        readonly onProgress?: (progress: SolverProgressSnapshot) => void;
      },
    ): Promise<SolverCompletionResult> {
      const seq = ++currentSeq;
      fallbackClient.cancel();
      activeMode = 'native_turn';
      activeRiverInternal = null;
      activeTurnSession = null;
      activeStrategyMap = null;
      activeInspectionCache = null;
      const params: DcfrParams = { ...DEFAULT_DCFR_PARAMS, ...options?.params };
      const session = createTurnSolverSession(spec, params, { solvesElsewhere: true });
      const bi = session.getTreeInput();
      const R = bi.turnCount;

      const turnCard0 = new Array<number>(R).fill(0);
      const turnCard1 = new Array<number>(R).fill(0);
      for (const rb of bi.baseRivers) {
        for (let j = 0; j < rb.ctx.count; j += 1) {
          const tIdx = rb.riverToTurnIdx[j]!;
          turnCard0[tIdx] = rb.ctx.card0[j]!;
          turnCard1[tIdx] = rb.ctx.card1[j]!;
        }
      }

      const mapFlatNodes = (nodes: typeof bi.turnNodes) =>
        nodes.map((node) => ({
          isTerminal: node.terminal,
          player: node.terminal ? (node.folder ?? 0) : node.player,
          terminalReason: node.terminal && node.reason === 'showdown' ? 1 : 0,
          invest0: node.invest0,
          invest1: node.invest1,
          actionNext: node.terminal ? [] : node.actions.map((a) => a.nextNodeId),
        }));

      const turnNodesFlat = mapFlatNodes(bi.turnNodes);
      const rivers = bi.baseRivers.map(({ card, weight }) => ({ card, weight }));

      const riverTemplates = bi.turnNodes.map((tn, id) => {
        const leafBranches = bi.branchesByLeaf.get(id);
        if (!leafBranches || leafBranches.length === 0) return null;
        return {
          potAtRiver: bi.potBb + 2 * tn.invest0,
          commit: tn.invest0,
          nodes: mapFlatNodes(leafBranches[0]!.riverNodes),
        };
      });

      const locks: Array<{ readonly nodeId: number; readonly matrixFlat: number[] }> = [];
      if (spec.nodeLocks && spec.nodeLocks.length > 0) {
        const weakCutoff = Math.floor(R / 3);
        const strongCutoff = Math.floor((2 * R) / 3);
        for (const lock of spec.nodeLocks) {
          const node = bi.turnNodes[lock.nodeId];
          if (!node || node.terminal) continue;
          const numActions = node.actions.length;
          if (lock.actionFrequencies.length !== numActions) continue;
          const baseNorm = normalizeActionVec(lock.actionFrequencies, numActions);
          const bMap = lock.bucketActionFrequencies;
          const weakNorm =
            bMap?.weak && bMap.weak.length === numActions ? normalizeActionVec(bMap.weak, numActions) : baseNorm;
          const medNorm =
            bMap?.medium && bMap.medium.length === numActions ? normalizeActionVec(bMap.medium, numActions) : baseNorm;
          const strongNorm =
            bMap?.strong && bMap.strong.length === numActions ? normalizeActionVec(bMap.strong, numActions) : baseNorm;
          const matrixFlat = new Array<number>(numActions * R);
          for (let i = 0; i < R; i += 1) {
            const vec = i < weakCutoff ? weakNorm : i < strongCutoff ? medNorm : strongNorm;
            for (let a = 0; a < numActions; a += 1) {
              matrixFlat[a * R + i] = vec[a]!;
            }
          }
          locks.push({ nodeId: lock.nodeId, matrixFlat });
        }
      }

      const maxIterations = params.iterations;
      const response = await withProgress(() => tauriInvoke<NativeRiverSolveResponse>('solve_turn_native', {
        request: {
          potBb: bi.potBb,
          rakePct: spec.rakePct ?? 0,
          rakeCapBb: spec.rakeCapBb ?? 0,
          oopBubbleFactor: spec.oopBubbleFactor ?? 1.0,
          ipBubbleFactor: spec.ipBubbleFactor ?? 1.0,
          alpha: params.alpha,
          beta: params.beta,
          gamma: params.gamma,
          turnCard0,
          turnCard1,
          oopPrior: Array.from(bi.oopPrior),
          ipPrior: Array.from(bi.ipPrior),
          turnNodes: turnNodesFlat,
          board: bi.board,
          rivers,
          riverTemplates,
          locks,
          maxIterations,
          targetExploitabilityPct: options?.targetExploitabilityPct ?? 0.5,
        },
      }), maxIterations, options?.onProgress);
      if (seq !== currentSeq) {
        throw new Error('Solve cancelled');
      }

      const avgStrategyByNode = new Map<number, Float64Array>();
      const rootAvg = Float64Array.from(response.rootAvgStrategy);
      const rootEvs = await readTurnActionEvs(0, rootAvg.length);
      if (seq !== currentSeq) throw new Error('Solve cancelled');
      avgStrategyByNode.set(0, rootAvg);
      const inspectionCache = new Map<number, SolvedNodeInspection>();
      const rootInspection = rootEvs ? session.inspectNodeWithExternalStrategy(0, new Map([[0, rootAvg]]), rootEvs) : null;
      if (rootInspection) {
        inspectionCache.set(0, rootInspection);
      }

      activeMode = 'native_turn';
      activeSolveSeq = seq;
      activeStrategyMap = avgStrategyByNode;
      activeTurnSession = session;
      activeInspectionCache = inspectionCache;

      options?.onProgress?.({
        iteration: response.iteration,
        maxIterations,
        elapsedMs: response.elapsedMs,
        exploitabilityPctPot: response.exploitabilityPctPot,
        rootInspection,
      });

      const RANKS_STR = '23456789TJQKA';
      const SUITS_STR = 'cdhs';
      const riverRunouts =
        response.riverRunouts && response.riverRunouts.length > 0
          ? response.riverRunouts.map((r) => ({
              riverCard: `${RANKS_STR[Math.floor(r.card / 4)]!}${SUITS_STR[r.card % 4]!}`,
              weight: r.weight,
              oopEvBb: Math.round(r.oopEvBb * 1000) / 1000,
              ipEvBb: Math.round(r.ipEvBb * 1000) / 1000,
              oopDeltaBb: Math.round((r.oopEvBb - response.oopEvBb) * 1000) / 1000,
            }))
          : undefined;

      return {
        stopReason: response.stopReason,
        iteration: response.iteration,
        elapsedMs: response.elapsedMs,
        oopEvBb: response.oopEvBb,
        ipEvBb: response.ipEvBb,
        exploitabilityPctPot: response.exploitabilityPctPot,
        rootInspection,
        ...(riverRunouts ? { riverRunouts } : {}),
      };
    },

    async startFlopSolve(
      spec: FlopSubgameSpec,
      options?: {
        readonly params?: Partial<DcfrParams>;
        readonly targetExploitabilityPct?: number;
        readonly onProgress?: (progress: SolverProgressSnapshot) => void;
      },
    ): Promise<SolverCompletionResult> {
      const seq = ++currentSeq;
      if (activeMode !== 'fallback') void tauriInvoke('cancel_native_solve').catch(() => {});
      activeRiverInternal = null;
      activeTurnSession = null;
      activeStrategyMap = null;
      activeInspectionCache = null;
      activeFlop = null;
      if (spec.flopBetMenu === GOLDEN_V2_FLOP_MENU && !spec.nodeLocks?.length) {
        fallbackClient.cancel();
        activeMode = 'native_flop';
        const solve = await withProgress(
          () =>
            solveFlopBaseline({
              board: spec.flopBoard,
              potBb: spec.potBb,
              effectiveStackBb: spec.effectiveStackBb,
              oopRange: spec.oopRangeByCombo,
              ipRange: spec.ipRangeByCombo,
              rakePct: spec.rakePct,
              rakeCapBb: spec.rakeCapBb,
            }),
          FLOP_BASELINE_ITERATIONS,
          options?.onProgress,
        );
        if (seq !== currentSeq) throw new Error('Solve cancelled');
        const rootInspection = await inspectFlopNode(solve, 0);
        if (seq !== currentSeq) throw new Error('Solve cancelled');
        if (solve.oopEvBb === null || solve.ipEvBb === null) throw new Error('The flop solve gave no values.');
        activeSolveSeq = seq;
        activeFlop = solve;
        activeInspectionCache = new Map(rootInspection ? [[0, rootInspection]] : []);
        return {
          stopReason: 'max_iterations',
          iteration: FLOP_BASELINE_ITERATIONS,
          elapsedMs: solve.stats.elapsedMs,
          oopEvBb: solve.oopEvBb,
          ipEvBb: solve.ipEvBb,
          exploitabilityPctPot: null,
          rootInspection,
          usedNeuralLeaf: true,
          outsideTraining: solve.stats.trust === 'out_of_distribution',
        };
      }
      activeMode = 'fallback';
      activeSolveSeq = seq;
      return fallbackClient.startFlopSolve(spec, options);
    },

    async inspectNode(nodeId: number): Promise<SolvedNodeInspection | null> {
      const seq = activeSolveSeq;
      if (seq !== currentSeq) return null;
      if (activeInspectionCache?.has(nodeId)) {
        return activeInspectionCache.get(nodeId)!;
      }
      if (activeMode === 'native_river' && activeRiverInternal && activeStrategyMap) {
        if (!activeStrategyMap.has(nodeId)) {
          const flat = await tauriInvoke<number[] | null>('inspect_native_river_node', { nodeId });
          if (seq !== currentSeq || activeSolveSeq !== seq || !activeRiverInternal || !activeStrategyMap) {
            return null;
          }
          if (!flat || flat.length === 0) return null;
          activeStrategyMap.set(nodeId, Float64Array.from(flat));
        }
        const inspection = inspectRiverNode(activeRiverInternal, nodeId);
        if (inspection && seq === currentSeq && activeSolveSeq === seq) {
          activeInspectionCache?.set(nodeId, inspection);
        }
        return inspection;
      }
      if (activeMode === 'native_turn' && activeTurnSession && activeStrategyMap) {
        // The nodes on the way there say how often each hand arrives.
        for (const id of [...activeTurnSession.nodesOnTheWayTo(nodeId), nodeId]) {
          if (activeStrategyMap.has(id)) continue;
          const flat = await tauriInvoke<number[] | null>('inspect_native_turn_node', { nodeId: id });
          if (seq !== currentSeq || activeSolveSeq !== seq || !activeTurnSession || !activeStrategyMap) {
            return null;
          }
          if (!flat || flat.length === 0) return null;
          activeStrategyMap.set(id, Float64Array.from(flat));
        }
        const evs = await readTurnActionEvs(nodeId, activeStrategyMap.get(nodeId)!.length);
        if (!evs || seq !== currentSeq || activeSolveSeq !== seq || !activeTurnSession || !activeStrategyMap) return null;
        const inspection = activeTurnSession.inspectNodeWithExternalStrategy(nodeId, activeStrategyMap, evs);
        if (inspection && seq === currentSeq && activeSolveSeq === seq) {
          activeInspectionCache?.set(nodeId, inspection);
        }
        return inspection;
      }
      if (activeMode === 'native_flop' && activeFlop) {
        const inspection = await inspectFlopNode(activeFlop, nodeId);
        if (seq !== currentSeq || activeSolveSeq !== seq) return null;
        if (inspection) activeInspectionCache?.set(nodeId, inspection);
        return inspection;
      }
      return fallbackClient.inspectNode(nodeId);
    },

    async getConditionedRiverSpot(
      nodeId: number,
      riverCard: string,
    ): Promise<TurnConditionedRiverSpot | null> {
      if (activeSolveSeq !== currentSeq) return null;
      if (activeMode === 'native_turn' && activeTurnSession && activeStrategyMap) {
        // The strategies live in the native solver; fetch them so the ranges narrow by what it found.
        const seq = activeSolveSeq;
        const session = activeTurnSession;
        const solved = new Map(activeStrategyMap);
        await Promise.all(
          session.getTreeInput().turnNodes.map(async (node, id) => {
            if (node.terminal || solved.has(id)) return;
            const flat = await tauriInvoke<number[] | null>('inspect_native_turn_node', { nodeId: id });
            if (flat && flat.length > 0) solved.set(id, Float64Array.from(flat));
          }),
        );
        if (seq !== currentSeq) return null;
        return session.getConditionedRiverSpot(nodeId, riverCard, solved);
      }
      return fallbackClient.getConditionedRiverSpot(nodeId, riverCard);
    },

    cancel(): void {
      currentSeq += 1;
      activeInspectionCache?.clear();
      if (activeMode !== 'fallback') void tauriInvoke('cancel_native_solve').catch(() => {});
      fallbackClient.cancel();
    },

    terminate(): void {
      currentSeq += 1;
      activeRiverInternal = null;
      activeTurnSession = null;
      activeStrategyMap = null;
      activeInspectionCache = null;
      activeFlop = null;
      fallbackClient.terminate();
    },
  };
}
