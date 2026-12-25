import { describe, expect, it, vi } from 'vitest';
import type { SolverClient } from '../../engine-api';
import { createSolverStore } from './solverStore';

function makeStubClient(): SolverClient {
  return {
    startFlopSolve: vi.fn(),
    startRiverSolve: vi.fn(),
    startTurnSolve: vi.fn(),
    inspectNode: vi.fn(async () => null),
    getConditionedRiverSpot: vi.fn(async () => null),
    cancel: vi.fn(),
    terminate: vi.fn(),
  };
}

describe('solverStore', () => {
  it('refuses to solve a board with a repeated or missing card and never calls the solver', async () => {
    const client = makeStubClient();
    const store = createSolverStore(client);
    store.streetSignal.value = 'river';
    store.boardSignal.value = ['Ks', 'Ks', '7c', '2h', '4s'];
    await store.confirmAndSolve();
    expect(store.statusSignal.value).toBe('error');
    expect(store.errorMessageSignal.value).toContain('5 different cards');
    store.streetSignal.value = 'flop';
    store.boardSignal.value = ['As', '7d'];
    await store.confirmAndSolve();
    expect(store.errorMessageSignal.value).toContain('3 different cards');
    expect(client.startRiverSolve).not.toHaveBeenCalled();
    expect(client.startFlopSolve).not.toHaveBeenCalled();
  });

  it('memoizes getRangeHitComparison on unchanged inputs and invalidates on board, dead card, or range changes', () => {
    const store = createSolverStore(makeStubClient());

    const first = store.getRangeHitComparison();
    const second = store.getRangeHitComparison();
    expect(first).not.toBeNull();
    expect(second).toBe(first);

    // Explicit argument parity & memoization
    const explicit1 = store.getRangeHitComparison(
      ['As', 'Kh', 'Qd'],
      [],
      'AA, KK, AKs',
      'QQ, JJ, 76s',
    );
    const explicit2 = store.getRangeHitComparison(
      ['As', 'Kh', 'Qd'],
      [],
      'AA, KK, AKs',
      'QQ, JJ, 76s',
    );
    expect(explicit2).toBe(explicit1);

    // Board change invalidates
    store.setBoardCard(0, 'Ac');
    const afterBoard = store.getRangeHitComparison();
    expect(afterBoard).not.toBe(first);
    expect(afterBoard).not.toBeNull();

    // Dead card change invalidates
    store.addDeadCard('Kc');
    const afterDead = store.getRangeHitComparison();
    expect(afterDead).not.toBe(afterBoard);

    // OOP range change invalidates
    store.oopRangeTextSignal.value = 'AA, KK';
    const afterOop = store.getRangeHitComparison();
    expect(afterOop).not.toBe(afterDead);
    expect(afterOop!.oop.onePairPct).toBeGreaterThan(0);

    // IP range change invalidates
    store.ipRangeTextSignal.value = '98s, 76s';
    const afterIp = store.getRangeHitComparison();
    expect(afterIp).not.toBe(afterOop);

    // Removing board below 3 cards returns null
    store.boardSignal.value = ['As', 'Kh'];
    expect(store.getRangeHitComparison()).toBeNull();
  });

  it('transitions cleanly to cancelled when SolverClient rejects with Solve cancelled', async () => {
    const client = makeStubClient();
    client.startRiverSolve = vi.fn(async () => {
      throw new Error('Solve cancelled');
    });
    const store = createSolverStore(client);
    await store.confirmAndSolve();
    expect(store.statusSignal.value).toBe('cancelled');
    expect(store.errorMessageSignal.value).toBeNull();
  });

  it('solves its spot again instead of showing the answers of a solve another room asked for', async () => {
    const root = { nodeId: 0, actions: [{ label: 'Check', nextNodeId: 1, isTerminal: false }], matrix169: [] };
    let latest = 0;
    const client = makeStubClient();
    client.latestSolveId = () => latest;
    client.startRiverSolve = vi.fn(async () => ({
      stopReason: 'converged',
      iteration: 1,
      elapsedMs: 1,
      oopEvBb: 1,
      ipEvBb: 1,
      exploitabilityPctPot: 0.1,
      rootInspection: root,
      solveId: ++latest,
    })) as never;
    client.inspectNode = vi.fn(async (nodeId: number) => ({ ...root, nodeId })) as never;
    const store = createSolverStore(client);
    store.streetSignal.value = 'river';
    store.boardSignal.value = ['Ks', 'Qd', '7c', '2h', '4s'];
    store.oopRangeTextSignal.value = 'AA, 77';
    store.ipRangeTextSignal.value = 'JJ, 98s';
    await store.confirmAndSolve();
    await store.navigateToChild(0);
    expect(store.activeInspectionSignal.value?.nodeId).toBe(1);

    latest += 1;
    await store.navigateToChild(0);
    expect(client.inspectNode).toHaveBeenCalledTimes(1);
    expect(client.startRiverSolve).toHaveBeenCalledTimes(2);
    expect(store.activeInspectionSignal.value?.nodeId).toBe(0);
  });

  const solved = (client: SolverClient) => {
    const root = { nodeId: 0, actions: [{ label: 'Check', kind: 'check', nextNodeId: 1, isTerminal: false }], matrix169: [{ handClass: 'AA' }] };
    const answer = async () => ({
      stopReason: 'converged',
      iteration: 1,
      elapsedMs: 1,
      oopEvBb: 1,
      ipEvBb: 1,
      exploitabilityPctPot: 0.1,
      rootInspection: root,
      solveId: 1,
    });
    client.startRiverSolve = vi.fn(answer) as never;
    client.startTurnSolve = vi.fn(answer) as never;
  };

  const spotInputs: readonly [string, (s: ReturnType<typeof createSolverStore>) => void][] = [
    ['board', (s) => s.setBoardCard(0, 'Ah')],
    ['street', (s) => (s.streetSignal.value = 'turn')],
    ['pot', (s) => (s.potBbSignal.value = 19)],
    ['stack', (s) => (s.effectiveStackBbSignal.value = 41)],
    ['first range', (s) => (s.oopRangeTextSignal.value = 'AA')],
    ['last range', (s) => (s.ipRangeTextSignal.value = 'KK')],
    ['dead card', (s) => s.addDeadCard('2c')],
    ['rake', (s) => (s.rakePctSignal.value += 1)],
    ['rake cap', (s) => (s.rakeCapBbSignal.value += 1)],
    ['bet sizes', (s) => (s.betMenuPresetSignal.value = 'rich')],
  ];

  it.each(spotInputs)('drops the answer when the %s changes, until the new spot is solved', async (_name, change) => {
    const client = makeStubClient();
    solved(client);
    const store = createSolverStore(client);
    await store.confirmAndSolve();
    await store.setCustomNodeLock(0, [1]);
    expect(store.statusSignal.value).toBe('solved');
    expect(store.activeInspectionSignal.value).not.toBeNull();

    change(store);
    expect(store.statusSignal.value).toBe('idle');
    expect(store.activeInspectionSignal.value).toBeNull();
    expect(store.evSummarySignal.value).toBeNull();
    expect(store.progressSignal.value).toBeNull();
    // Locks and the unlocked comparison name decisions of the tree that is gone.
    expect(store.nodeLocksSignal.value).toEqual([]);
    expect(store.exploitPresetSignal.value).toBe('gto');
    expect(store.baselineGtoEvSignal.value).toBeNull();
  });

  it('keeps the answer when an input is set to what it already was', async () => {
    const client = makeStubClient();
    solved(client);
    const store = createSolverStore(client);
    await store.confirmAndSolve();
    store.boardSignal.value = [...store.boardSignal.value];
    store.syncFromGameSettings();
    expect(store.statusSignal.value).toBe('solved');
  });

  it('drops the turn answer when its accuracy changes', async () => {
    const client = makeStubClient();
    solved(client);
    const store = createSolverStore(client);
    store.streetSignal.value = 'turn';
    store.boardSignal.value = ['Ks', 'Qd', '7c', '2h'];
    await store.confirmAndSolve();
    expect(store.statusSignal.value).toBe('solved');
    store.turnAccuracySignal.value = store.turnAccuracySignal.value === 'fast' ? 'exact' : 'fast';
    expect(store.statusSignal.value).toBe('idle');
  });

  it('stops a running solve when the spot changes and ignores its late answer', async () => {
    const client = makeStubClient();
    let finish: (v: unknown) => void = () => {};
    client.startRiverSolve = vi.fn(() => new Promise((resolve) => { finish = resolve; })) as never;
    const store = createSolverStore(client);
    const run = store.confirmAndSolve();
    store.potBbSignal.value = 30;
    expect(client.cancel).toHaveBeenCalledTimes(1);
    expect(store.statusSignal.value).toBe('idle');
    finish({ stopReason: 'converged', iteration: 1, elapsedMs: 1, oopEvBb: 1, ipEvBb: 1, exploitabilityPctPot: 0.1, solveId: 1 });
    await run;
    expect(store.statusSignal.value).toBe('idle');
    expect(store.evSummarySignal.value).toBeNull();
  });
});

describe('what the solver can honestly answer', () => {
  it('allows locked hands on desktop turn and river, and keeps none on desktop flop', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke: () => Promise.resolve(null) } });
    try {
      const store = createSolverStore(makeStubClient());
      store.streetSignal.value = 'flop';
      store.boardSignal.value = ['Ks', 'Qd', '7c'];
      expect(store.locksApplySignal.value).toBe(false);
      await store.setCustomNodeLock(0, [1, 0, 0]);
      expect(store.nodeLocksSignal.value).toEqual([]);
      store.streetSignal.value = 'turn';
      store.boardSignal.value = ['Ks', 'Qd', '7c', '2h'];
      expect(store.locksApplySignal.value).toBe(true);
      store.streetSignal.value = 'river';
      expect(store.locksApplySignal.value).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('solves a spot from Review with the rake and bet sizes Review used', () => {
    const store = createSolverStore(makeStubClient());
    store.rakePctSignal.value = 5;
    store.loadExternalSpot({
      sourceRoomLabel: 'Review', board: ['Ks', 'Qd', '7c'], oopRangeText: 'AA', ipRangeText: 'KK',
      potBb: 10, effectiveStackBb: 50, summaryLine: 'x', asReviewed: true,
    });
    expect(store.rakePctSignal.value).toBe(0);
    expect(store.betMenuPresetSignal.value).toBe('standard');
  });
});
