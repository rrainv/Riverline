import { describe, expect, it } from 'vitest';
import { holdemComboIdForCards, type ComboRange } from '../../engine';
import {
  buildFlopBaselineRequest,
  judgeFlopDecision,
  solveFlopBaseline,
  type FlopNeuralBridge,
  type NativeFlopNeuralResponse,
} from './flop-baseline';

const BOARD = ['Kh', '9s', '4d'] as const;
const hero = holdemComboIdForCards(['Qh', 'Jh']);
const other = holdemComboIdForCards(['8d', '8c']);
const villain = holdemComboIdForCards(['Ac', 'Kc']);

const oopRange: ComboRange = { [hero]: 1, [other]: 1 };
const ipRange: ComboRange = { [villain]: 1, [hero]: 0.5 };

function response(overrides: Partial<NativeFlopNeuralResponse> = {}): NativeFlopNeuralResponse {
  return {
    iterations: 150,
    cancelled: false,
    elapsedMs: 1234,
    modelName: 'fake.onnx',
    rootAvgStrategy: [],
    oracleCalls: 100,
    oracleRows: 4900,
    cacheHits: 0,
    outOfBoxRefreshes: 10,
    maxOod: 3,
    oodRowsOverThreshold: 0,
    trust: 'estimated',
    ...overrides,
  };
}

describe('buildFlopBaselineRequest', () => {
  const built = buildFlopBaselineRequest({
    board: BOARD,
    potBb: 12,
    effectiveStackBb: 42,
    oopRange,
    ipRange,
  });

  it('lists each combo once, never uses a board card, and normalises both priors', () => {
    const { request, comboIds } = built;
    expect(comboIds).toHaveLength(3);
    expect(request.card0).toHaveLength(3);
    expect(request.card1).toHaveLength(3);
    const boardIdx = new Set(request.board);
    for (let i = 0; i < 3; i += 1) {
      expect(boardIdx.has(request.card0[i]!)).toBe(false);
      expect(boardIdx.has(request.card1[i]!)).toBe(false);
    }
    expect(request.oopPrior.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(request.ipPrior.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(request.abstraction).toBe('golden_v2');
  });

  it('sends the golden_v2 tree (57 nodes at pot 12, stack 42) with fold and showdown reasons', () => {
    expect(built.request.nodes).toHaveLength(57);
    expect(built.tree).toHaveLength(57);
    const terminals = built.request.nodes.filter((n) => n.isTerminal);
    expect(terminals.some((n) => n.terminalReason === 1)).toBe(true);
    expect(terminals.some((n) => n.terminalReason === 0)).toBe(true);
  });

  it('rejects an unknown board card', () => {
    expect(() =>
      buildFlopBaselineRequest({ board: ['Xx', '9s', '4d'], potBb: 12, effectiveStackBb: 42, oopRange, ipRange }),
    ).toThrow(/unknown card/);
  });
});

describe('solveFlopBaseline and judgeFlopDecision', () => {
  function fakeBridge(strategyFor: (na: number, comboCount: number) => number[]): FlopNeuralBridge {
    let comboCount = 0;
    return {
      async solve(request) {
        comboCount = request.card0.length;
        return response();
      },
      async inspect(nodeId) {
        if (nodeId !== 0) return null;
        return strategyFor(5, comboCount);
      },
    };
  }

  // Root has 5 actions: check, bet 33%, bet 75%, bet 125%, all-in. Every combo checks 60%, bets 33% 40%.
  const rootStrategy = (na: number, n: number) => {
    const s = new Array<number>(na * n).fill(0);
    for (let i = 0; i < n; i += 1) {
      s[0 * n + i] = 0.6;
      s[1 * n + i] = 0.4;
    }
    return s;
  };

  it('carries the solve stats and refuses a cancelled solve', async () => {
    const solve = await solveFlopBaseline(
      { board: BOARD, potBb: 12, effectiveStackBb: 42, oopRange, ipRange },
      fakeBridge(rootStrategy),
    );
    expect(solve.stats.trust).toBe('estimated');
    expect(solve.stats.outOfBoxRefreshes).toBe(10);
    const cancelled: FlopNeuralBridge = { solve: async () => response({ cancelled: true }), inspect: async () => null };
    await expect(
      solveFlopBaseline({ board: BOARD, potBb: 12, effectiveStackBb: 42, oopRange, ipRange }, cancelled),
    ).rejects.toThrow(/cancelled/);
  });

  it('bands the played action from the strategy at the hero node', async () => {
    const solve = await solveFlopBaseline(
      { board: BOARD, potBb: 12, effectiveStackBb: 42, oopRange, ipRange },
      fakeBridge(rootStrategy),
    );
    const check = await judgeFlopDecision(solve, [{ type: 'check', actorIsOop: true }], 0, hero);
    expect(check.status).toBe('ready');
    if (check.status !== 'ready') return;
    expect(check.verdict.playedPct).toBe(60);
    expect(check.verdict.band).toBe('close');
    expect(check.actorIsOop).toBe(true);

    const jam = await judgeFlopDecision(solve, [{ type: 'all_in', amountToBb: 42, actorIsOop: true }], 0, hero);
    expect(jam.status === 'ready' && jam.verdict.band).toBe('far');
  });

  it('says why it cannot judge instead of guessing', async () => {
    const solve = await solveFlopBaseline(
      { board: BOARD, potBb: 12, effectiveStackBb: 42, oopRange, ipRange },
      fakeBridge(rootStrategy),
    );
    const missing = holdemComboIdForCards(['7c', '2d']);
    expect(await judgeFlopDecision(solve, [{ type: 'check', actorIsOop: true }], 0, missing)).toEqual({
      status: 'unavailable',
      reason: 'hand_not_in_range',
    });
    expect(await judgeFlopDecision(solve, [{ type: 'check', actorIsOop: false }], 0, hero)).toEqual({
      status: 'unavailable',
      reason: 'wrong_actor',
    });
  });
});
