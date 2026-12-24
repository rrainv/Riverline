import { describe, expect, it } from 'vitest';
import { HOLDEM_COMBOS } from '../holdem-combos';
import { GOLDEN_V2_BET_MENU } from './abstractions';
import { createTurnSolverSession, type TurnSubgameSpec } from './turn-subgame';

/** A deep flop-to-turn spot with wide ranges, as Review meets it: too big to solve in the browser. */
const spec: TurnSubgameSpec = {
  spotId: 'review-turn',
  turnBoard: ['Kh', '9s', '4d', '2c'],
  potBb: 9.5,
  effectiveStackBb: 95.5,
  oopRangeByCombo: Object.fromEntries(HOLDEM_COMBOS.map((c) => [c.id, 1])),
  ipRangeByCombo: Object.fromEntries(HOLDEM_COMBOS.map((c) => [c.id, 1])),
  turnBetMenu: GOLDEN_V2_BET_MENU,
  riverBetMenu: GOLDEN_V2_BET_MENU,
  riverSamplingMode: 'all_rivers',
};

describe('a turn solved by the native solver', () => {
  it('is still refused when the browser would have to solve it', () => {
    expect(() => createTurnSolverSession(spec)).toThrow(/over_memory/);
  });

  it('builds the tree to send without the memory of an in-browser solve', () => {
    const session = createTurnSolverSession(spec, undefined, { solvesElsewhere: true });
    const tree = session.getTreeInput();
    expect(tree.baseRivers).toHaveLength(48);
    expect(new Set([...tree.board, ...tree.baseRivers.map((r) => r.card)]).size).toBe(52);
    expect(tree.turnCount).toBeGreaterThan(1000);
    expect([...tree.branchesByLeaf.values()].every((branches) => branches.length === 48)).toBe(true);
    expect(() => session.stepIterations(1)).toThrow(/elsewhere/);
  });
});

describe('going on to the river from a natively solved turn', () => {
  it('narrows the ranges with the strategies the native solver found', () => {
    const session = createTurnSolverSession(spec, undefined, { solvesElsewhere: true });
    const tree = session.getTreeInput();
    const root = tree.turnNodes[0]!;
    if (root.terminal) throw new Error('root');
    const check = root.actions.findIndex((a) => a.kind === 'check');
    // Every combo checks except the first, which always bets.
    const rootAvg = new Float64Array(root.actions.length * tree.turnCount);
    rootAvg.fill(1, check * tree.turnCount, (check + 1) * tree.turnCount);
    rootAvg[check * tree.turnCount] = 0;
    const first = Object.keys(session.getConditionedRiverSpot(0, 'Ah', new Map([[0, new Float64Array(rootAvg.length).fill(1)]])).oopRangeByCombo)[0]!;
    const spot = session.getConditionedRiverSpot(0, 'Ah', new Map([[0, rootAvg]]));
    expect(spot.oopRangeByCombo[first]).toBeUndefined();
    expect(Object.keys(spot.oopRangeByCombo).length).toBeGreaterThan(1000);
  });
});
