import { describe, expect, it, vi } from 'vitest';
import {
  buildRiverTree,
  GOLDEN_V2_BET_MENU,
  holdemComboIdForCards,
  type SolvedNodeInspection,
} from '../../engine';
import {
  isRareLine,
  judgeStreetDecision,
  narrowRangesAlongStreet,
  solveExactStreet,
  type StreetNodeStrategy,
  type StreetSolve,
} from './street-baseline';
import type { SolverClient } from './solver-client';

const tree = buildRiverTree(12, 42, GOLDEN_V2_BET_MENU);
const A = holdemComboIdForCards(['Qh', 'Jh']);
const B = holdemComboIdForCards(['8d', '8c']);

function fakeSolve(strategies: Record<number, StreetNodeStrategy>): StreetSolve {
  return { street: 'turn', tree, strategyAt: async (id) => strategies[id] ?? null };
}

describe('judgeStreetDecision', () => {
  const root: StreetNodeStrategy = {
    byCombo: new Map([[A, [0.6, 0.4, 0, 0, 0]]]),
    evsByCombo: new Map([[A, [1.0, 0.8, 0.1, -0.2, -1]]]),
  };

  it('bands the played action and reports the EV gap to the best action', async () => {
    const solve = fakeSolve({ 0: root });
    const bet = await judgeStreetDecision(solve, [{ type: 'bet', amountToBb: 4, actorIsOop: true }], 0, A);
    expect(bet.status).toBe('ready');
    if (bet.status !== 'ready') return;
    expect(bet.verdict.playedPct).toBe(40);
    expect(bet.verdict.band).toBe('close');
    expect(bet.verdict.evGapBb).toBeCloseTo(0.2, 10);
    const check = await judgeStreetDecision(solve, [{ type: 'check', actorIsOop: true }], 0, A);
    expect(check.status === 'ready' && check.verdict.evGapBb).toBe(0);
  });

  it('leaves the EV gap out when the solver gave no EVs, and says when the hand is missing', async () => {
    const noEv = fakeSolve({ 0: { byCombo: new Map([[A, [0.6, 0.4, 0, 0, 0]]]) } });
    const r = await judgeStreetDecision(noEv, [{ type: 'check', actorIsOop: true }], 0, A);
    expect(r.status === 'ready' && r.verdict.evGapBb).toBeUndefined();
    expect(await judgeStreetDecision(noEv, [{ type: 'check', actorIsOop: true }], 0, B)).toEqual({
      status: 'unavailable',
      reason: 'hand_not_in_range',
    });
  });
});

describe('narrowRangesAlongStreet', () => {
  it('multiplies each actor range by the solver frequency of the action they took', async () => {
    const solve = fakeSolve({
      0: { byCombo: new Map([[A, [0.2, 0, 0, 0, 0]], [B, [0.8, 0, 0, 0, 0]]]) },
      1: { byCombo: new Map([[A, [0, 0.5, 0, 0, 0]], [B, [0, 0.1, 0, 0, 0]]]) },
    });
    const out = await narrowRangesAlongStreet(
      solve,
      [
        { type: 'check', actorIsOop: true },
        { type: 'bet', amountToBb: 4, actorIsOop: false },
      ],
      { oopRange: { [A]: 1, [B]: 0.5 }, ipRange: { [A]: 1, [B]: 1 } },
    );
    if ('failure' in out) throw new Error(out.failure);
    expect(out.ranges.oopRange[A]).toBeCloseTo(0.2, 12);
    expect(out.ranges.oopRange[B]).toBeCloseTo(0.4, 12);
    expect(out.ranges.ipRange[A]).toBeCloseTo(0.5, 12);
    expect(out.ranges.ipRange[B]).toBeCloseTo(0.1, 12);
  });

  it('refuses instead of narrowing by a guess when a strategy is missing or the action does not fit', async () => {
    const missing = await narrowRangesAlongStreet(
      fakeSolve({}),
      [{ type: 'check', actorIsOop: true }],
      { oopRange: { [A]: 1 }, ipRange: { [B]: 1 } },
    );
    expect(missing).toEqual({ failure: 'no_strategy' });
    const wrongActor = await narrowRangesAlongStreet(
      fakeSolve({ 0: { byCombo: new Map() } }),
      [{ type: 'check', actorIsOop: false }],
      { oopRange: { [A]: 1 }, ipRange: { [B]: 1 } },
    );
    expect(wrongActor).toEqual({ failure: 'wrong_actor' });
  });
});

describe('solveExactStreet', () => {
  const inspection: SolvedNodeInspection = {
    nodeId: 0,
    player: 0,
    invest0: 0,
    invest1: 0,
    potBb: 12,
    actions: [
      { actionIndex: 0, label: 'Check', kind: 'check', amountBb: null, nextNodeId: 1, isTerminal: false, frequency: 0.7 },
      { actionIndex: 1, label: 'Bet 33%', kind: 'bet', amountBb: 4, nextNodeId: 30, isTerminal: false, frequency: 0.3 },
    ],
    matrix169: [],
    combosByHandClass: {
      QJs: [
        {
          comboId: A,
          cards: ['Qh', 'Jh'],
          handClass: 'QJs',
          weight: 1,
          actionFrequencies: { Check: 0.7, 'Bet 33%': 0.3 },
          actionEvsBb: { Check: 2, 'Bet 33%': 1.5 },
          evBb: 1.9,
          evGapBb: 0.1,
          isCloseCall: false,
        },
      ],
    },
  };

  function fakeClient() {
    const startTurnSolve = vi.fn(async () => ({}) as never);
    const startRiverSolve = vi.fn(async () => ({}) as never);
    const client = {
      startTurnSolve,
      startRiverSolve,
      inspectNode: vi.fn(async () => inspection),
    } as unknown as SolverClient;
    return { client, startTurnSolve, startRiverSolve };
  }

  it('solves the turn with the golden_v2 menu on both streets and reads strategies by label', async () => {
    const { client, startTurnSolve } = fakeClient();
    const solve = await solveExactStreet(client, {
      street: 'turn',
      board: ['Kh', '9s', '4d', '2c'],
      potBb: 12,
      effectiveStackBb: 42,
      oopRange: { [A]: 1 },
      ipRange: { [B]: 1 },
      spotId: 'test',
    });
    const spec = (startTurnSolve.mock.calls[0] as unknown as [{ turnBetMenu: unknown; riverBetMenu: unknown; riverSamplingMode: string }])[0];
    expect(spec.turnBetMenu).toEqual(GOLDEN_V2_BET_MENU);
    expect(spec.riverBetMenu).toEqual(GOLDEN_V2_BET_MENU);
    expect(spec.riverSamplingMode).toBe('all_rivers');
    expect(solve.tree).toHaveLength(57);
    const strategy = await solve.strategyAt(0);
    expect(strategy?.byCombo.get(A)).toEqual([0.7, 0.3]);
    expect(strategy?.evsByCombo?.get(A)).toEqual([2, 1.5]);
  });

  it('routes the river to the river solver and rejects a wrong board length', async () => {
    const { client, startRiverSolve } = fakeClient();
    await solveExactStreet(client, {
      street: 'river',
      board: ['Kh', '9s', '4d', '2c', 'Jd'],
      potBb: 30,
      effectiveStackBb: 30,
      oopRange: { [A]: 1 },
      ipRange: { [B]: 1 },
      spotId: 'test-river',
    });
    expect(startRiverSolve).toHaveBeenCalledTimes(1);
    await expect(
      solveExactStreet(client, { street: 'river', board: ['Kh', '9s', '4d', '2c'], potBb: 30, effectiveStackBb: 30, oopRange: {}, ipRange: {}, spotId: 'x' }),
    ).rejects.toThrow(/five board cards/);
  });
});

describe('isRareLine', () => {
  const check = [{ type: 'check' as const, actorIsOop: true }];
  const ranges = { oopRange: { [A]: 1, [B]: 1 }, ipRange: { [A]: 1 } };
  const checking = (a: number, b: number) =>
    fakeSolve({ 0: { byCombo: new Map([[A, [a, 1 - a, 0, 0, 0]], [B, [b, 1 - b, 0, 0, 0]]]) } });

  it('is true only when the solver hardly ever plays the actions so far', async () => {
    expect(await isRareLine(checking(0.01, 0.01), check, ranges)).toBe(true);
    expect(await isRareLine(checking(0.2, 0), check, ranges)).toBe(false);
    expect(await isRareLine(checking(0, 0), [], ranges)).toBe(false);
  });

  it('is true when hero cards block almost all of the opponent combos that take the line (bug 123)', async () => {
    // OOP checks with A (QhJh, blocked by hero's QhKd) 100% of the time and with B (8d8c) 0.1% of the time.
    // Marginally OOP checks ~50% of the time, but when IP holds QhKd, OOP's non-blocking reach is 0.1% (< 2%).
    expect(await isRareLine(checking(1, 0.001), check, ranges)).toBe(false);
    expect(
      await isRareLine(checking(1, 0.001), check, ranges, { cards: ['Qh', 'Kd'], isOop: false }),
    ).toBe(true);
  });
});
