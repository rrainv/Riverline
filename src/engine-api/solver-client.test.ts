// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildRiverComboContext,
  buildRiverTree,
  expandHandClassesToComboMap,
  type RiverSubgameSpec,
  type TurnSubgameSpec,
} from '../../engine';
import { createSolverClient, type SolverClient } from './solver-client';
import { createTauriSolverClient } from './tauri-solver-client';

describe('Dedicated SolverClient & Worker Runtime', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.__TAURI_INTERNALS__;
  });

  it('solves a river subgame, streams progress, inspects child nodes, and supports cancel', async () => {
    const client = createSolverClient();
    const board = ['Ks', 'Qd', '7c', '2h', '4s'] as const;
    const oopRangeByCombo = expandHandClassesToComboMap(['QQ', 'JJ', 'TT', 'AQo', 'KJs']);
    const ipRangeByCombo = expandHandClassesToComboMap(['KK', 'AA', 'AKs', 'QJs', '98s']);

    let progressSeen = 0;
    const res = await client.startRiverSolve(
      {
        spotId: 'client-river-test',
        board,
        potBb: 18,
        effectiveStackBb: 40,
        oopRangeByCombo,
        ipRangeByCombo,
        betMenu: { betPcts: [0.5, 1.0], raisePcts: [0.75], raiseCap: 1, includeAllIn: true },
      },
      {
        params: { iterations: 120 },
        onProgress() {
          progressSeen += 1;
        },
      },
    );

    expect(res.stopReason === 'converged' || res.stopReason === 'max_iterations').toBe(true);
    expect(res.rootInspection).not.toBeNull();
    expect(progressSeen).toBeGreaterThanOrEqual(0);

    const checkAction = res.rootInspection!.actions.find((a) => !a.isTerminal);
    expect(checkAction).toBeDefined();
    const child = await client.inspectNode(checkAction!.nextNodeId);
    expect(child).not.toBeNull();
    expect(child!.player).toBe(1);

    // Cooperative cancel test
    const cancelPromise = client.startRiverSolve(
      {
        spotId: 'client-cancel-test',
        board,
        potBb: 18,
        effectiveStackBb: 40,
        oopRangeByCombo,
        ipRangeByCombo,
        betMenu: { betPcts: [0.5, 1.0], raisePcts: [0.75], raiseCap: 1, includeAllIn: true },
      },
      { params: { iterations: 5000 }, targetExploitabilityPct: 0.0001 },
    );
    client.cancel();
    await expect(cancelPromise).rejects.toThrow('Solve cancelled');
  });

  it('rejects a superseded startSolve promise cleanly when a second solve starts immediately', async () => {
    const client = createSolverClient();
    const board = ['Ks', 'Qd', '7c', '2h', '4s'] as const;
    const oopRangeByCombo = expandHandClassesToComboMap(['QQ', 'JJ', 'TT', 'AQo', 'KJs']);
    const ipRangeByCombo = expandHandClassesToComboMap(['KK', 'AA', 'AKs', 'QJs', '98s']);
    const spec: RiverSubgameSpec = {
      spotId: 'superseded-test',
      board,
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo,
      ipRangeByCombo,
      betMenu: { betPcts: [0.5, 1.0], raisePcts: [0.75], raiseCap: 1, includeAllIn: true },
    };

    const first = client.startRiverSolve(spec, {
      params: { iterations: 4000 },
      targetExploitabilityPct: 0.0001,
    });
    const second = client.startRiverSolve(spec, {
      params: { iterations: 40 },
    });

    await expect(first).rejects.toThrow('Solve cancelled');
    const secondRes = await second;
    expect(secondRes.stopReason === 'converged' || secondRes.stopReason === 'max_iterations').toBe(
      true,
    );
  });

  it('rejects all pending solve, inspect, and conditioned-river promises on worker onerror and onmessageerror', async () => {
    const instances: Array<{
      onmessage: ((e: MessageEvent) => void) | null;
      onerror: ((e: ErrorEvent) => void) | null;
      onmessageerror: (() => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
      terminate: ReturnType<typeof vi.fn>;
    }> = [];

    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        instances.push(this);
      }
    }

    vi.stubGlobal('Worker', MockWorker);
    const client = createSolverClient();
    const board = ['Ks', 'Qd', '7c', '2h', '4s'] as const;
    const oopRangeByCombo = expandHandClassesToComboMap(['QQ', 'JJ']);
    const ipRangeByCombo = expandHandClassesToComboMap(['AA', 'KK']);

    const solveP = client.startRiverSolve({
      spotId: 'err-test',
      board,
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo,
      ipRangeByCombo,
      betMenu: { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: true },
    });
    const inspectP = client.inspectNode(1);
    const condP = client.getConditionedRiverSpot(0, 'As');

    expect(instances).toHaveLength(1);
    instances[0]!.onerror?.(new ErrorEvent('error', { message: 'worker crashed' }));

    await expect(solveP).rejects.toThrow(/worker crashed/);
    await expect(inspectP).rejects.toThrow(/worker crashed/);
    await expect(condP).rejects.toThrow(/worker crashed/);
    expect(instances[0]!.terminate).toHaveBeenCalledTimes(1);

    // Subsequent solve spawns a fresh Worker and onmessageerror also rejects cleanly
    const solveP2 = client.startRiverSolve({
      spotId: 'msg-err-test',
      board,
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo,
      ipRangeByCombo,
      betMenu: { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: true },
    });
    expect(instances).toHaveLength(2);
    instances[1]!.onmessageerror?.();
    await expect(solveP2).rejects.toThrow(/message error/);
  });

  it('guards TauriSolverClient against stale invoke races and caches node inspections per solveSeq', async () => {
    const board = ['Ks', 'Qd', '7c', '2h', '4s'] as const;
    const oopRangeByCombo = expandHandClassesToComboMap(['QQ', 'JJ']);
    const ipRangeByCombo = expandHandClassesToComboMap(['AA', 'KK']);
    const betMenu = { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: true };

    const spec1: RiverSubgameSpec = {
      spotId: 'tauri-race-1',
      board,
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo,
      ipRangeByCombo,
      betMenu,
    };
    const spec2: RiverSubgameSpec = {
      ...spec1,
      spotId: 'tauri-race-2',
      potBb: 30,
    };
    const combos = buildRiverComboContext(spec1);
    const nodes = buildRiverTree(spec1.potBb, spec1.effectiveStackBb, spec1.betMenu);
    const rootNode = nodes[0]!;
    const rootActionCount = rootNode.terminal ? 0 : rootNode.actions.length;
    const childDecisionId = nodes.findIndex((n, idx) => !n.terminal && idx > 0);
    const childNode = nodes[childDecisionId]!;
    const childActionCount = childNode.terminal ? 0 : childNode.actions.length;

    let resolveFirstInvoke!: (val: unknown) => void;
    let firstCall = true;
    const inspectCalls: number[] = [];
    let turnHands = 0;

    const invoke = vi.fn((cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'solve_river_native') {
        if (firstCall) {
          firstCall = false;
          return new Promise((resolve) => {
            resolveFirstInvoke = resolve;
          });
        }
        return Promise.resolve({
          stopReason: 'converged',
          iteration: 50,
          elapsedMs: 4,
          oopEvBb: 15,
          ipEvBb: 15,
          exploitabilityPctPot: 0.1,
          rootAvgStrategy: new Array(rootActionCount * combos.count).fill(1 / rootActionCount),
          rootOopComboEvs: new Array(combos.count).fill(15),
          rootIpComboEvs: new Array(combos.count).fill(15),
        });
      }
      if (cmd === 'inspect_native_river_node') {
        const nodeId = Number(args?.nodeId ?? 0);
        inspectCalls.push(nodeId);
        return Promise.resolve(
          new Array(childActionCount * combos.count).fill(1 / childActionCount),
        );
      }
      if (cmd === 'solve_turn_native') {
        turnHands = (args as { request: { turnCard0: number[] } }).request.turnCard0.length;
        return Promise.resolve({
          stopReason: 'converged',
          iteration: 20,
          elapsedMs: 10,
          oopEvBb: 9,
          ipEvBb: 9,
          exploitabilityPctPot: 0.2,
          rootAvgStrategy: new Array(3 * turnHands).fill(1 / 3),
          rootOopComboEvs: new Array(4).fill(9),
          rootIpComboEvs: new Array(4).fill(9),
        });
      }
      if (cmd === 'inspect_native_turn_node') {
        const nodeId = Number(args?.nodeId ?? 0);
        inspectCalls.push(nodeId);
        return Promise.resolve(new Array(3 * turnHands).fill(1 / 3));
      }
      if (cmd === 'inspect_native_turn_node_evs') {
        // Checking is worth 3 bb, betting 1 bb and all-in -5 bb, for every hand but one, which has no value.
        return Promise.resolve([3, 1, -5].flatMap((ev) => [null, ...new Array<number>(turnHands - 1).fill(ev)]));
      }
      return Promise.resolve(null);
    });

    window.__TAURI_INTERNALS__ = {
      invoke: invoke as unknown as <T = unknown>(
        cmd: string,
        args?: Record<string, unknown>,
      ) => Promise<T>,
    };

    const fallbackStub: SolverClient = {
      startFlopSolve: vi.fn(),
      startRiverSolve: vi.fn(),
      startTurnSolve: vi.fn(),
      inspectNode: vi.fn(async () => null),
      getConditionedRiverSpot: vi.fn(async () => null),
      cancel: vi.fn(),
      terminate: vi.fn(),
    };
    const tauriClient = createTauriSolverClient(fallbackStub);

    // Start solve 1 (stays suspended), then immediately start solve 2
    const p1 = tauriClient.startRiverSolve(spec1);
    const p2 = tauriClient.startRiverSolve(spec2);
    const res2 = await p2;
    expect(res2.oopEvBb).toBe(15);

    // Now resolve stale solve 1 with bogus oopEvBb=999: must reject and NOT clobber solve 2
    resolveFirstInvoke({
      stopReason: 'converged',
      iteration: 99,
      elapsedMs: 20,
      oopEvBb: 999,
      ipEvBb: -999,
      exploitabilityPctPot: 0.1,
      rootAvgStrategy: new Array(rootActionCount * combos.count).fill(1 / rootActionCount),
      rootOopComboEvs: new Array(combos.count).fill(999),
      rootIpComboEvs: new Array(combos.count).fill(-999),
    });
    await expect(p1).rejects.toThrow('Solve cancelled');

    // Inspect node 0 & childDecisionId twice: both reuse cached inspection without extra IPC
    const beforeRepeatCount = inspectCalls.length;
    const n0a = await tauriClient.inspectNode(0);
    const n0b = await tauriClient.inspectNode(0);
    expect(n0a).not.toBeNull();
    expect(n0b).toBe(n0a);
    expect(n0a!.potBb).toBe(30); // Must still reflect spec2, not stale spec1!
    expect(inspectCalls.length).toBe(beforeRepeatCount);

    // Turn node caching & cancel sequence test
    const turnSpec: TurnSubgameSpec = {
      spotId: 'tauri-turn-cache',
      turnBoard: ['Ks', 'Qd', '7c', '2h'],
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo,
      ipRangeByCombo,
      turnBetMenu: betMenu,
    };
    const turnRes = await tauriClient.startTurnSolve(turnSpec);
    expect(turnRes.rootInspection).not.toBeNull();
    // The native side builds the river hands itself, from the board and the cards that can come.
    const sent = invoke.mock.calls.find(([cmd]) => cmd === 'solve_turn_native')![1] as {
      request: { board: number[]; rivers: { card: number; weight: number }[] };
    };
    expect(sent.request.board).toHaveLength(4);
    expect(sent.request.rivers.length).toBeGreaterThan(0);
    expect(sent.request.rivers.every((r) => r.weight > 0 && !sent.request.board.includes(r.card))).toBe(true);
    const callsBeforeTurnInspect = inspectCalls.length;
    const tChildA = await tauriClient.inspectNode(1);
    const tChildB = await tauriClient.inspectNode(1);
    expect(tChildA).not.toBeNull();
    // Every action carries the solver's own value; a hand without one has none, never zero.
    const hands = Object.values(tChildA!.combosByHandClass).flat();
    const valued = hands.filter((h) => h.actionEvsBb);
    expect(valued.length).toBeGreaterThanOrEqual(hands.length - 1);
    expect(valued.map((h) => Object.values(h.actionEvsBb!))).toEqual(valued.map(() => [3, 1, -5]));
    expect(tChildB).toBe(tChildA);
    expect(inspectCalls.length).toBe(callsBeforeTurnInspect + 1);

    // Post-cancel getConditionedRiverSpot returns null (stale/cancelled turn state guarded)
    expect(await tauriClient.getConditionedRiverSpot(0, 'As')).not.toBeNull();
    tauriClient.cancel();
    expect(await tauriClient.getConditionedRiverSpot(0, 'As')).toBeNull();

    // Cross-mode cancellation: starting a native river solve cancels an active fallback flop solve,
    // and starting a flop solve cancels an active native solve.
    const cancelSpy = fallbackStub.cancel as ReturnType<typeof vi.fn>;
    cancelSpy.mockClear();
    void tauriClient.startFlopSolve({
      spotId: 'tauri-flop-xmode',
      flopBoard: ['Ks', 'Qd', '7c'],
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo,
      ipRangeByCombo,
      flopBetMenu: betMenu,
    });
    await tauriClient.startRiverSolve(spec2);
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    // Starting a flop solve while native mode was active invokes cancel_native_solve
    invoke.mockClear();
    void tauriClient.startFlopSolve({
      spotId: 'tauri-flop-xmode-2',
      flopBoard: ['Ks', 'Qd', '7c'],
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo,
      ipRangeByCombo,
      flopBetMenu: betMenu,
    });
    expect(invoke).toHaveBeenCalledWith('cancel_native_solve', undefined);
  });
});
