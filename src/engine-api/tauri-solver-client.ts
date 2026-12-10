import {
  buildRiverComboContext,
  buildRiverTree,
  DEFAULT_DCFR_PARAMS,
  inspectRiverNode,
  type DcfrParams,
  type FlopSubgameSpec,
  type RiverSolveInternal,
  type RiverSubgameSpec,
  type SolvedNodeInspection,
  type TurnConditionedRiverSpot,
  type TurnSubgameSpec,
} from '../../engine';
import { tauriInvoke } from '../domain/desktop/desktopBridge';
import type { SolverClient, SolverCompletionResult, SolverProgressSnapshot } from './solver-client';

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
}

function normalizeActionVec(vec: readonly number[], len: number): number[] {
  let sum = 0;
  for (let i = 0; i < len; i += 1) sum += Math.max(0, vec[i] ?? 0);
  if (sum <= 1e-12) return Array.from({ length: len }, () => 1 / Math.max(1, len));
  return Array.from({ length: len }, (_, i) => Math.max(0, vec[i] ?? 0) / sum);
}

/**
 * Native Tauri v2 SolverClient.
 * Routes River subgames directly to the native Rust `crates/riverline-solver` core over IPC
 * (10-30x faster than WASM), while delegating Turn/Flop to the wrapped fallback client
 * until Turn/ONNX native commands are enabled.
 */
export function createTauriSolverClient(fallbackClient: SolverClient): SolverClient {
  let activeRiverInternal: RiverSolveInternal | null = null;
  let activeStrategyMap: Map<number, Float64Array> | null = null;
  let activeMode: 'native_river' | 'fallback' = 'fallback';

  return {
    async startRiverSolve(
      spec: RiverSubgameSpec,
      options?: {
        readonly params?: Partial<DcfrParams>;
        readonly targetExploitabilityPct?: number;
        readonly onProgress?: (progress: SolverProgressSnapshot) => void;
      },
    ): Promise<SolverCompletionResult> {
      activeMode = 'native_river';
      const combos = buildRiverComboContext(spec);
      const nodes = buildRiverTree(spec.potBb, spec.effectiveStackBb, spec.betMenu);
      const params: DcfrParams = { ...DEFAULT_DCFR_PARAMS, ...(options?.params ?? {}) };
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
      const response = await tauriInvoke<NativeRiverSolveResponse>('solve_river_native', {
        request: {
          potBb: spec.potBb,
          rakePct: spec.rakePct ?? 0,
          rakeCapBb: spec.rakeCapBb ?? 0,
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
      });

      const avgStrategyByNode = new Map<number, Float64Array>();
      avgStrategyByNode.set(0, Float64Array.from(response.rootAvgStrategy));
      activeStrategyMap = avgStrategyByNode;

      activeRiverInternal = {
        spec,
        combos,
        nodes,
        avgStrategyByNode,
        oopEvBb: response.oopEvBb,
        ipEvBb: response.ipEvBb,
      };

      const rootInspection = inspectRiverNode(activeRiverInternal, 0);
      options?.onProgress?.({
        iteration: response.iteration,
        maxIterations,
        elapsedMs: response.elapsedMs,
        exploitabilityPctPot: response.exploitabilityPctPot,
        rootInspection,
      });

      return {
        stopReason: response.stopReason,
        iteration: response.iteration,
        elapsedMs: response.elapsedMs,
        oopEvBb: response.oopEvBb,
        ipEvBb: response.ipEvBb,
        exploitabilityPctPot: response.exploitabilityPctPot,
        rootInspection,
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
      activeMode = 'fallback';
      activeRiverInternal = null;
      return fallbackClient.startTurnSolve(spec, options);
    },

    async startFlopSolve(
      spec: FlopSubgameSpec,
      options?: {
        readonly params?: Partial<DcfrParams>;
        readonly targetExploitabilityPct?: number;
        readonly onProgress?: (progress: SolverProgressSnapshot) => void;
      },
    ): Promise<SolverCompletionResult> {
      activeMode = 'fallback';
      activeRiverInternal = null;
      return fallbackClient.startFlopSolve(spec, options);
    },

    async inspectNode(nodeId: number): Promise<SolvedNodeInspection | null> {
      if (activeMode !== 'native_river' || !activeRiverInternal || !activeStrategyMap) {
        return fallbackClient.inspectNode(nodeId);
      }
      if (!activeStrategyMap.has(nodeId)) {
        const flat = await tauriInvoke<number[] | null>('inspect_native_river_node', { nodeId });
        if (!flat || flat.length === 0) return null;
        activeStrategyMap.set(nodeId, Float64Array.from(flat));
      }
      return inspectRiverNode(activeRiverInternal, nodeId);
    },

    async getConditionedRiverSpot(
      nodeId: number,
      riverCard: string,
    ): Promise<TurnConditionedRiverSpot | null> {
      return fallbackClient.getConditionedRiverSpot(nodeId, riverCard);
    },

    cancel(): void {
      if (activeMode === 'native_river') {
        void tauriInvoke('cancel_native_solve').catch(() => {});
      }
      fallbackClient.cancel();
    },

    terminate(): void {
      activeRiverInternal = null;
      fallbackClient.terminate();
    },
  };
}
