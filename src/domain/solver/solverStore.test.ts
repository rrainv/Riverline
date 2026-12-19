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
});
