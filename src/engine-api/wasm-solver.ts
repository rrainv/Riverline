import {
  buildRiverComboContext,
  buildRiverTree,
  DEFAULT_DCFR_PARAMS,
  type DcfrParams,
  type RiverBestResponseResult,
  type RiverSolveInternal,
  type RiverSolverSession,
  type RiverSubgameSpec,
} from '../../engine';

export interface WasmSolverExports {
  readonly memory: WebAssembly.Memory;
  wasm_solver_abi_version(): number;
  wasm_eval_seven_codes(
    c0: number,
    c1: number,
    c2: number,
    c3: number,
    c4: number,
    c5: number,
    c6: number,
  ): number;
  wasm_alloc_u8(len: number): number;
  wasm_free_u8(ptr: number, len: number): void;
  wasm_alloc_u32(len: number): number;
  wasm_free_u32(ptr: number, len: number): void;
  wasm_alloc_f64(len: number): number;
  wasm_free_f64(ptr: number, len: number): void;
  river_create(
    potBb: number,
    rakePct: number,
    rakeCapBb: number,
    alpha: number,
    beta: number,
    gamma: number,
    r: number,
    card0Ptr: number,
    card1Ptr: number,
    scoresPtr: number,
    oopPriorPtr: number,
    ipPriorPtr: number,
    numBuckets: number,
    bucketStartsPtr: number,
    bucketEndsPtr: number,
    normalizationZ: number,
    numNodes: number,
    nodeIsTerminalPtr: number,
    nodePlayerPtr: number,
    nodeReasonPtr: number,
    nodeInvest0Ptr: number,
    nodeInvest1Ptr: number,
    nodeActionOffsetPtr: number,
    nodeActionCountPtr: number,
    totalActions: number,
    actionNextNodePtr: number,
  ): number;
  river_set_lock(handle: number, nodeId: number, matPtr: number, matLen: number): void;
  river_step(handle: number, count: number): void;
  river_get_iteration(handle: number): number;
  river_copy_avg_strategy(handle: number, nodeId: number, outPtr: number, outLen: number): number;
  river_compute_best_response(handle: number, out6Ptr: number): void;
  river_compute_root_combo_evs(handle: number, outOopPtr: number, outIpPtr: number, r: number): void;
  river_destroy(handle: number): void;
}

let cachedWasmExports: WasmSolverExports | null = null;
let loadingPromise: Promise<WasmSolverExports | null> | null = null;

/** Instantiates the Rust/WASM solver from raw bytes (used by Node/Vitest/benchmarks and browser fetch). */
export async function instantiateWasmSolverFromBytes(
  bytes: BufferSource,
): Promise<WasmSolverExports> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const exports = instance.exports as unknown as WasmSolverExports;
  if (exports.wasm_solver_abi_version() !== 1) {
    throw new Error(`Unsupported riverline-solver WASM ABI version: ${exports.wasm_solver_abi_version()}`);
  }
  cachedWasmExports = exports;
  return exports;
}

/** Lazily loads `/assets/wasm/riverline-solver.wasm` in browser/worker contexts. Returns null if unavailable. */
export async function loadWasmSolver(url = '/assets/wasm/riverline-solver.wasm'): Promise<WasmSolverExports | null> {
  if (cachedWasmExports) return cachedWasmExports;
  if (loadingPromise) return loadingPromise;
  if (typeof fetch !== 'function' || typeof WebAssembly === 'undefined') {
    return null;
  }
  loadingPromise = (async () => {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const buf = await resp.arrayBuffer();
      return await instantiateWasmSolverFromBytes(buf);
    } catch {
      return null;
    }
  })();
  return loadingPromise;
}

export function getCachedWasmSolver(): WasmSolverExports | null {
  return cachedWasmExports;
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

export interface WasmRiverSolverSession extends RiverSolverSession {
  getRootComboEvs(): { readonly oopEvByCombo: Float64Array; readonly ipEvByCombo: Float64Array };
  dispose(): void;
}

/**
 * Creates a RiverSolverSession backed by the compiled Rust/WASM G1c core.
 * Produces identical `RiverSolveInternal` and `RiverBestResponseResult` shapes as `createRiverSolverSession`.
 */
export function createWasmRiverSolverSession(
  wasm: WasmSolverExports,
  spec: RiverSubgameSpec,
  params: DcfrParams = DEFAULT_DCFR_PARAMS,
): WasmRiverSolverSession {
  const combos = buildRiverComboContext(spec);
  const R = combos.count;
  const nodes = buildRiverTree(spec.potBb, spec.effectiveStackBb, spec.betMenu);
  const numNodes = nodes.length;
  const numBuckets = combos.bucketStarts.length;

  const nodeIsTerminal = new Uint8Array(numNodes);
  const nodePlayer = new Uint8Array(numNodes);
  const nodeReason = new Uint8Array(numNodes);
  const nodeInvest0 = new Float64Array(numNodes);
  const nodeInvest1 = new Float64Array(numNodes);
  const nodeActionOffset = new Uint32Array(numNodes);
  const nodeActionCount = new Uint32Array(numNodes);
  const flatActions: number[] = [];

  for (let id = 0; id < numNodes; id += 1) {
    const n = nodes[id]!;
    nodeInvest0[id] = n.invest0;
    nodeInvest1[id] = n.invest1;
    if (n.terminal) {
      nodeIsTerminal[id] = 1;
      nodePlayer[id] = n.folder ?? 0;
      nodeReason[id] = n.reason === 'fold' ? 0 : 1;
      nodeActionOffset[id] = 0;
      nodeActionCount[id] = 0;
    } else {
      nodeIsTerminal[id] = 0;
      nodePlayer[id] = n.player;
      nodeReason[id] = 0;
      nodeActionOffset[id] = flatActions.length;
      nodeActionCount[id] = n.actions.length;
      for (const act of n.actions) {
        flatActions.push(act.nextNodeId);
      }
    }
  }

  const totalActions = flatActions.length;
  const actionNextArr = Uint32Array.from(flatActions);

  // Allocate transient transfer buffers in WASM linear memory
  const allocU8 = (src: ArrayLike<number>): [number, number] => {
    const len = src.length;
    const ptr = wasm.wasm_alloc_u8(len);
    if (len > 0) {
      const view = new Uint8Array(wasm.memory.buffer, ptr, len);
      for (let i = 0; i < len; i += 1) view[i] = src[i]!;
    }
    return [ptr, len];
  };
  const allocU32 = (src: ArrayLike<number>): [number, number] => {
    const len = src.length;
    const ptr = wasm.wasm_alloc_u32(len);
    if (len > 0) {
      const view = new Uint32Array(wasm.memory.buffer, ptr, len);
      for (let i = 0; i < len; i += 1) view[i] = src[i]!;
    }
    return [ptr, len];
  };
  const allocF64 = (src: ArrayLike<number>): [number, number] => {
    const len = src.length;
    const ptr = wasm.wasm_alloc_f64(len);
    if (len > 0) {
      const view = new Float64Array(wasm.memory.buffer, ptr, len);
      for (let i = 0; i < len; i += 1) view[i] = src[i]!;
    }
    return [ptr, len];
  };

  const [c0Ptr, c0Len] = allocU8(combos.card0);
  const [c1Ptr, c1Len] = allocU8(combos.card1);
  const [scPtr, scLen] = allocF64(combos.scores);
  const [oopPtr, oopLen] = allocF64(combos.oopPrior);
  const [ipPtr, ipLen] = allocF64(combos.ipPrior);
  const [bsPtr, bsLen] = allocU32(combos.bucketStarts);
  const [bePtr, beLen] = allocU32(combos.bucketEnds);
  const [ntPtr, ntLen] = allocU8(nodeIsTerminal);
  const [npPtr, npLen] = allocU8(nodePlayer);
  const [nrPtr, nrLen] = allocU8(nodeReason);
  const [ni0Ptr, ni0Len] = allocF64(nodeInvest0);
  const [ni1Ptr, ni1Len] = allocF64(nodeInvest1);
  const [naoPtr, naoLen] = allocU32(nodeActionOffset);
  const [nacPtr, nacLen] = allocU32(nodeActionCount);
  const [anPtr, anLen] = allocU32(actionNextArr);

  const handle = wasm.river_create(
    spec.potBb,
    spec.rakePct ?? 0,
    spec.rakeCapBb ?? 0,
    params.alpha,
    params.beta,
    params.gamma,
    R,
    c0Ptr,
    c1Ptr,
    scPtr,
    oopPtr,
    ipPtr,
    numBuckets,
    bsPtr,
    bePtr,
    combos.normalizationZ,
    numNodes,
    ntPtr,
    npPtr,
    nrPtr,
    ni0Ptr,
    ni1Ptr,
    naoPtr,
    nacPtr,
    totalActions,
    anPtr,
  );

  // Free transient transfer buffers immediately (Rust cloned them into Vecs)
  wasm.wasm_free_u8(c0Ptr, c0Len);
  wasm.wasm_free_u8(c1Ptr, c1Len);
  wasm.wasm_free_f64(scPtr, scLen);
  wasm.wasm_free_f64(oopPtr, oopLen);
  wasm.wasm_free_f64(ipPtr, ipLen);
  wasm.wasm_free_u32(bsPtr, bsLen);
  wasm.wasm_free_u32(bePtr, beLen);
  wasm.wasm_free_u8(ntPtr, ntLen);
  wasm.wasm_free_u8(npPtr, npLen);
  wasm.wasm_free_u8(nrPtr, nrLen);
  wasm.wasm_free_f64(ni0Ptr, ni0Len);
  wasm.wasm_free_f64(ni1Ptr, ni1Len);
  wasm.wasm_free_u32(naoPtr, naoLen);
  wasm.wasm_free_u32(nacPtr, nacLen);
  wasm.wasm_free_u32(anPtr, anLen);

  // Apply bucket-aware or uniform node locks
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
      const [mPtr, mLen] = allocF64(mat);
      wasm.river_set_lock(handle, lock.nodeId, mPtr, mLen);
      wasm.wasm_free_f64(mPtr, mLen);
    }
  }

  let disposed = false;
  let lastOopEvBb = 0;
  let lastIpEvBb = 0;

  function computeExploitability(): RiverBestResponseResult {
    const out6Ptr = wasm.wasm_alloc_f64(6);
    wasm.river_compute_best_response(handle, out6Ptr);
    const view = new Float64Array(wasm.memory.buffer, out6Ptr, 6);
    const res: RiverBestResponseResult = {
      oopEvBb: view[0]!,
      ipEvBb: view[1]!,
      oopBestResponseEvBb: view[2]!,
      ipBestResponseEvBb: view[3]!,
      exploitabilityBb: view[4]!,
      exploitabilityPctPot: view[5]!,
    };
    wasm.wasm_free_f64(out6Ptr, 6);
    lastOopEvBb = res.oopEvBb;
    lastIpEvBb = res.ipEvBb;
    return res;
  }

  function getInternalState(): RiverSolveInternal {
    const avgStrategyByNode = new Map<number, Float64Array>();
    for (const node of nodes) {
      if (node.terminal) continue;
      const len = node.actions.length * R;
      const outPtr = wasm.wasm_alloc_f64(len);
      wasm.river_copy_avg_strategy(handle, node.id, outPtr, len);
      const copy = new Float64Array(new Float64Array(wasm.memory.buffer, outPtr, len));
      wasm.wasm_free_f64(outPtr, len);
      avgStrategyByNode.set(node.id, copy);
    }
    return {
      spec,
      combos,
      nodes,
      avgStrategyByNode,
      oopEvBb: lastOopEvBb,
      ipEvBb: lastIpEvBb,
    };
  }

  return {
    stepIterations(count: number) {
      if (disposed) return;
      wasm.river_step(handle, count);
    },
    getIteration() {
      if (disposed) return 0;
      return wasm.river_get_iteration(handle);
    },
    getInternalState,
    computeExploitability,
    getRootComboEvs() {
      const oopPtrOut = wasm.wasm_alloc_f64(R);
      const ipPtrOut = wasm.wasm_alloc_f64(R);
      wasm.river_compute_root_combo_evs(handle, oopPtrOut, ipPtrOut, R);
      const oopEvByCombo = new Float64Array(new Float64Array(wasm.memory.buffer, oopPtrOut, R));
      const ipEvByCombo = new Float64Array(new Float64Array(wasm.memory.buffer, ipPtrOut, R));
      wasm.wasm_free_f64(oopPtrOut, R);
      wasm.wasm_free_f64(ipPtrOut, R);
      return { oopEvByCombo, ipEvByCombo };
    },
    dispose() {
      if (!disposed) {
        disposed = true;
        wasm.river_destroy(handle);
      }
    },
  };
}
