// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SolverClient } from '../../engine-api';
import { keptSolvesSignal, refreshKeptSolves, restoreKeptSpots, searchKeptSolves, withKeptSpots, type KeptSolve } from './keptSolves';
import { createSolverStore } from './solverStore';

function kept(id: string, board: readonly string[], more: Partial<KeptSolve> = {}): KeptSolve {
  const street = board.length === 3 ? 'flop' : board.length === 4 ? 'turn' : 'river';
  return {
    id,
    street,
    savedAtMs: 1,
    pinned: false,
    complete: true,
    olderVersion: false,
    sizeBytes: 1,
    question: {
      street, board, deadCards: [], potBb: 12, effectiveStackBb: 44, oopRange: 'AA, KK', ipRange: 'QQ, JJ',
      rakePct: 5, rakeCapBb: 3, betMenu: 'standard', nodeLocks: [],
    },
    ...more,
  };
}

const RIVER = kept('r', ['As', '7d', '2c', 'Th', '3h']);

function desktop(answers: Record<string, unknown> = {}) {
  const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
  window.__TAURI_INTERNALS__ = {
    invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      calls.push({ cmd, args });
      return answers[cmd];
    }) as never,
  };
  return calls;
}

function client(stopReason: 'converged' | 'cancelled' = 'converged') {
  const startRiverSolve = vi.fn(async () => ({
    stopReason, iteration: 10, elapsedMs: 1, oopEvBb: 5, ipEvBb: 7, exploitabilityPctPot: 0.2, rootInspection: null,
  }));
  return { startRiverSolve, cancel: vi.fn(), terminate: vi.fn() } as unknown as SolverClient & { startRiverSolve: typeof startRiverSolve };
}

afterEach(() => {
  delete window.__TAURI_INTERNALS__;
  keptSolvesSignal.value = [];
});

describe('kept solves', () => {
  it('finds a board by its cards in any order', () => {
    const all = [RIVER, kept('b', ['Ah', 'Ad', '9c']), kept('c', ['Kh', '7s', '2d'])];
    const ids = (text: string) => searchKeptSolves(all, text).map((k) => k.id);
    expect(ids('')).toEqual(['r', 'b', 'c']);
    expect(ids('7dAs')).toEqual(['r']);
    expect(ids('a a')).toEqual(['b']);
    expect(ids('a as')).toEqual([]);
    expect(ids('2 7')).toEqual(['r', 'c']);
    expect(ids('10')).toEqual(['r']);
    expect(ids('flop')).toEqual(['b', 'c']);
    expect(ids('??')).toEqual([]);
  });

  it('opening one asks the same question again, from its file', async () => {
    const calls = desktop({ list_kept_solves: [RIVER] });
    const solver = client();
    const store = createSolverStore(solver);
    await store.openKeptSolve(RIVER);
    expect(calls[0]).toEqual({ cmd: 'open_kept_solve', args: { id: 'r' } });
    expect(solver.startRiverSolve.mock.calls[0]).toEqual([
      expect.objectContaining({ board: RIVER.question.board, potBb: 12, effectiveStackBb: 44, rakePct: 0.05, rakeCapBb: 3 }),
      expect.anything(),
    ]);
    const told = calls.find((c) => c.cmd === 'describe_kept_solve');
    expect(told?.args).toEqual({ street: 'river', question: RIVER.question });
  });

  it('a stopped solve and one in the browser are not put in the list', async () => {
    const calls = desktop();
    await createSolverStore(client('cancelled')).confirmAndSolve();
    expect(calls.some((c) => c.cmd === 'describe_kept_solve')).toBe(false);
    delete window.__TAURI_INTERNALS__;
    await createSolverStore(client()).confirmAndSolve();
    expect(calls.some((c) => c.cmd === 'describe_kept_solve')).toBe(false);
  });

  it('a backup carries the pinned questions, and import puts them back', async () => {
    const calls = desktop({ list_kept_solves: [RIVER, kept('p', ['Kh', '7s', '2d'], { pinned: true })] });
    const bundle = await withKeptSpots({ events: [] });
    expect(bundle.keptSpots?.map((q) => q.board)).toEqual([['Kh', '7s', '2d']]);
    await restoreKeptSpots(JSON.stringify(bundle));
    expect(calls.filter((c) => c.cmd === 'restore_kept_solve')).toEqual([
      { cmd: 'restore_kept_solve', args: { street: 'flop', question: bundle.keptSpots![0] } },
    ]);
  });

  it('leaves out an entry it cannot read', async () => {
    desktop({ list_kept_solves: [kept('bad', ['As', 'As', '2c']), RIVER] });
    await refreshKeptSolves();
    expect(keptSolvesSignal.value.map((k) => k.id)).toEqual(['r']);
  });
});
