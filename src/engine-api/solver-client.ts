import type {
  DcfrParams,
  FlopSubgameSpec,
  RiverSamplingMode,
  RiverSubgameSpec,
  SolvedNodeInspection,
  SolvedRootActionSummary,
  TurnConditionedRiverSpot,
  TurnRiverRunoutImpact,
  TurnSubgameSpec,
} from '../../engine';
import { isTauriDesktop } from '../domain/desktop/desktopBridge';
import {
  createSolverWorkerRuntime,
  type SolverWorkerRequest,
  type SolverWorkerResponse,
} from './solver.worker';
import { createTauriSolverClient } from './tauri-solver-client';

export interface SolverProgressSnapshot {
  readonly iteration: number;
  readonly maxIterations: number;
  readonly elapsedMs: number;
  readonly exploitabilityPctPot: number | null;
  readonly rootInspection: SolvedNodeInspection | null;
  /** Only from the native solver, once it can tell. */
  readonly secondsLeft?: number | null;
}

export interface SolverCompletionResult {
  readonly stopReason: 'converged' | 'max_iterations' | 'cancelled';
  readonly iteration: number;
  readonly elapsedMs: number;
  readonly oopEvBb: number;
  readonly ipEvBb: number;
  readonly exploitabilityPctPot: number | null;
  readonly rootInspection: SolvedNodeInspection | null;
  readonly turnRootActions?: readonly SolvedRootActionSummary[];
  readonly riverCardsEvaluated?: number;
  readonly rawRiverCount?: number;
  readonly compressedRiverCount?: number;
  readonly samplingMode?: RiverSamplingMode | 'custom_subset';
  readonly riverRunouts?: readonly TurnRiverRunoutImpact[];
  readonly usedNeuralLeaf?: boolean;
  /** The flop asked about positions the network was not trained on, so its answer is less sure. */
  readonly outsideTraining?: boolean;
  /** Which solve of a shared client this was; see `latestSolveId`. */
  readonly solveId?: number;
}

export interface SolverClient {
  /**
   * The solve `inspectNode` and `getConditionedRiverSpot` answer for. A client keeps only its latest
   * solve and rooms share one client, so compare it with the `solveId` you were given before asking.
   */
  latestSolveId?(): number;
  startFlopSolve(
    spec: FlopSubgameSpec,
    options?: {
      readonly params?: Partial<DcfrParams>;
      readonly targetExploitabilityPct?: number;
      readonly onProgress?: (progress: SolverProgressSnapshot) => void;
    },
  ): Promise<SolverCompletionResult>;
  startRiverSolve(
    spec: RiverSubgameSpec,
    options?: {
      readonly params?: Partial<DcfrParams>;
      readonly targetExploitabilityPct?: number;
      readonly onProgress?: (progress: SolverProgressSnapshot) => void;
    },
  ): Promise<SolverCompletionResult>;
  startTurnSolve(
    spec: TurnSubgameSpec,
    options?: {
      readonly params?: Partial<DcfrParams>;
      readonly targetExploitabilityPct?: number;
      readonly onProgress?: (progress: SolverProgressSnapshot) => void;
    },
  ): Promise<SolverCompletionResult>;
  inspectNode(nodeId: number): Promise<SolvedNodeInspection | null>;
  getConditionedRiverSpot(nodeId: number, riverCard: string): Promise<TurnConditionedRiverSpot | null>;
  cancel(): void;
  terminate(): void;
}

export function createSolverClient(): SolverClient {
  const webClient = createWebSolverClient();
  return isTauriDesktop() ? createTauriSolverClient(webClient) : webClient;
}

function createWebSolverClient(): SolverClient {
  let worker: Worker | null = null;
  let inlineRuntime: ReturnType<typeof createSolverWorkerRuntime> | null = null;
  let seq = 0;
  let activeRunId: string | null = null;
  let activeResolve: ((res: SolverCompletionResult) => void) | null = null;
  let activeReject: ((err: Error) => void) | null = null;
  let activeProgressCb: ((p: SolverProgressSnapshot) => void) | undefined;
  const inspectResolvers = new Map<
    string,
    { resolve: (ins: SolvedNodeInspection | null) => void; reject: (err: Error) => void }
  >();
  const conditionedRiverResolvers = new Map<
    string,
    { resolve: (spot: TurnConditionedRiverSpot | null) => void; reject: (err: Error) => void }
  >();

  function rejectAllPending(err: Error): void {
    const rejectActive = activeReject;
    activeRunId = null;
    activeResolve = null;
    activeReject = null;
    activeProgressCb = undefined;
    rejectActive?.(err);

    for (const entry of inspectResolvers.values()) {
      entry.reject(err);
    }
    inspectResolvers.clear();

    for (const entry of conditionedRiverResolvers.values()) {
      entry.reject(err);
    }
    conditionedRiverResolvers.clear();
  }

  function onMessage(msg: SolverWorkerResponse): void {
    if (msg.type === 'solver/inspect_result') {
      const entry = inspectResolvers.get(msg.requestId);
      if (entry) {
        inspectResolvers.delete(msg.requestId);
        entry.resolve(msg.inspection);
      }
      return;
    }

    if (msg.type === 'solver/conditioned_river_result') {
      const entry = conditionedRiverResolvers.get(msg.requestId);
      if (entry) {
        conditionedRiverResolvers.delete(msg.requestId);
        entry.resolve(msg.spot);
      }
      return;
    }

    if (msg.requestId !== activeRunId) return;

    if (msg.type === 'solver/progress') {
      activeProgressCb?.({
        iteration: msg.iteration,
        maxIterations: msg.maxIterations,
        elapsedMs: msg.elapsedMs,
        exploitabilityPctPot: msg.exploitabilityPctPot,
        rootInspection: msg.rootInspection,
      });
      return;
    }

    if (msg.type === 'solver/result') {
      const resolve = activeResolve;
      activeRunId = null;
      activeResolve = null;
      activeReject = null;
      activeProgressCb = undefined;
      resolve?.({
        stopReason: msg.stopReason,
        iteration: msg.iteration,
        elapsedMs: msg.elapsedMs,
        oopEvBb: msg.oopEvBb,
        ipEvBb: msg.ipEvBb,
        exploitabilityPctPot: msg.exploitabilityPctPot,
        rootInspection: msg.rootInspection,
        turnRootActions: msg.turnRootActions,
        riverCardsEvaluated: msg.riverCardsEvaluated,
        rawRiverCount: msg.rawRiverCount,
        compressedRiverCount: msg.compressedRiverCount,
        samplingMode: msg.samplingMode,
        riverRunouts: msg.riverRunouts,
        usedNeuralLeaf: msg.usedNeuralLeaf,
      });
      return;
    }

    if (msg.type === 'solver/error') {
      const reject = activeReject;
      activeRunId = null;
      activeResolve = null;
      activeReject = null;
      activeProgressCb = undefined;
      reject?.(new Error(`${msg.code}: ${msg.message}`));
    }
  }

  function dispatch(req: SolverWorkerRequest): void {
    if (typeof Worker !== 'undefined') {
      if (!worker) {
        worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent<SolverWorkerResponse>) => onMessage(event.data);
        worker.onerror = (event: ErrorEvent) => {
          const msg = event?.message ? `Solver worker error: ${event.message}` : 'Solver worker error';
          if (worker) {
            worker.terminate();
            worker = null;
          }
          rejectAllPending(new Error(msg));
        };
        worker.onmessageerror = () => {
          rejectAllPending(new Error('Solver worker message error'));
        };
      }
      worker.postMessage(req);
      return;
    }
    if (!inlineRuntime) {
      inlineRuntime = createSolverWorkerRuntime((msg) => onMessage(msg));
    }
    inlineRuntime.handleMessage(req);
  }

  function startSolve(
    reqWithoutId:
      | Omit<Extract<SolverWorkerRequest, { type: 'solver/start'; street: 'flop' }>, 'requestId'>
      | Omit<Extract<SolverWorkerRequest, { type: 'solver/start'; street: 'river' }>, 'requestId'>
      | Omit<Extract<SolverWorkerRequest, { type: 'solver/start'; street: 'turn' }>, 'requestId'>,
    onProgress?: (progress: SolverProgressSnapshot) => void,
  ): Promise<SolverCompletionResult> {
    if (activeRunId) {
      const priorRunId = activeRunId;
      const priorReject = activeReject;
      activeRunId = null;
      activeResolve = null;
      activeReject = null;
      activeProgressCb = undefined;
      dispatch({ type: 'solver/cancel', requestId: priorRunId });
      priorReject?.(new Error('Solve cancelled'));
    }
    seq += 1;
    const requestId = `solve-${seq}`;
    activeRunId = requestId;
    activeProgressCb = onProgress;
    return new Promise<SolverCompletionResult>((resolve, reject) => {
      activeResolve = resolve;
      activeReject = reject;
      dispatch({ ...reqWithoutId, requestId } as SolverWorkerRequest);
    });
  }

  return {
    startFlopSolve(spec, options) {
      return startSolve(
        {
          type: 'solver/start',
          street: 'flop',
          spec,
          params: options?.params,
          targetExploitabilityPct: options?.targetExploitabilityPct,
        },
        options?.onProgress,
      );
    },
    startRiverSolve(spec, options) {
      return startSolve(
        {
          type: 'solver/start',
          street: 'river',
          spec,
          params: options?.params,
          targetExploitabilityPct: options?.targetExploitabilityPct,
        },
        options?.onProgress,
      );
    },
    startTurnSolve(spec, options) {
      return startSolve(
        {
          type: 'solver/start',
          street: 'turn',
          spec,
          params: options?.params,
          targetExploitabilityPct: options?.targetExploitabilityPct,
        },
        options?.onProgress,
      );
    },
    inspectNode(nodeId) {
      seq += 1;
      const requestId = `inspect-${seq}`;
      return new Promise<SolvedNodeInspection | null>((resolve, reject) => {
        inspectResolvers.set(requestId, { resolve, reject });
        dispatch({ type: 'solver/inspect', requestId, nodeId });
      });
    },
    getConditionedRiverSpot(nodeId, riverCard) {
      seq += 1;
      const requestId = `cond-river-${seq}`;
      return new Promise<TurnConditionedRiverSpot | null>((resolve, reject) => {
        conditionedRiverResolvers.set(requestId, { resolve, reject });
        dispatch({ type: 'solver/conditioned_river', requestId, nodeId, riverCard });
      });
    },
    cancel() {
      if (activeRunId) {
        const priorRunId = activeRunId;
        const priorReject = activeReject;
        activeRunId = null;
        activeResolve = null;
        activeReject = null;
        activeProgressCb = undefined;
        dispatch({ type: 'solver/cancel', requestId: priorRunId });
        priorReject?.(new Error('Solve cancelled'));
      }
    },
    terminate() {
      if (worker) {
        worker.terminate();
        worker = null;
      }
      rejectAllPending(new Error('Solver terminated'));
    },
  };
}

let sharedSolverClient: SolverClient | null = null;
let sharedSolvesRunning = 0;

/** True while any caller has a solve running on the shared client. */
export function isSharedSolverBusy(): boolean {
  return sharedSolvesRunning > 0;
}

/** Counts solves in flight, so work done ahead of time never takes the solver from someone. */
function countingSolves(client: SolverClient): SolverClient {
  let latest = 0;
  const counted = <A extends unknown[]>(run: (...args: A) => Promise<SolverCompletionResult>) =>
    async (...args: A): Promise<SolverCompletionResult> => {
      sharedSolvesRunning += 1;
      const solveId = ++latest;
      try {
        return { ...(await run(...args)), solveId };
      } finally {
        sharedSolvesRunning -= 1;
      }
    };
  return {
    ...client,
    latestSolveId: () => latest,
    startFlopSolve: counted(client.startFlopSolve.bind(client)),
    startRiverSolve: counted(client.startRiverSolve.bind(client)),
    startTurnSolve: counted(client.startTurnSolve.bind(client)),
  };
}

export function getSharedSolverClient(): SolverClient {
  if (!sharedSolverClient) {
    sharedSolverClient = countingSolves(createSolverClient());
  }
  return sharedSolverClient;
}
