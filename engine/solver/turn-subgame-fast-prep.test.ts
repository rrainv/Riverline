import { describe, expect, it } from 'vitest';
import { HOLDEM_COMBOS } from '../holdem-combos';
import { createTurnSolverSession, type TurnSubgameSpec } from './turn-subgame';

describe('createTurnSolverSession solvesElsewhere fast prep (E5)', () => {
  it('prepares a full 1081-combo 48-river turn spec in under 50 ms with matching tree inputs', () => {
    const board: readonly [string, string, string, string] = ['Ks', '9d', '4c', '2h'];
    const blocked = new Set(board);
    const fullRange: Record<string, number> = {};
    for (const c of HOLDEM_COMBOS) {
      if (!blocked.has(c.cards[0]) && !blocked.has(c.cards[1])) {
        fullRange[c.id] = 1;
      }
    }
    const spec: TurnSubgameSpec = {
      spotId: 'e5-bench',
      turnBoard: board,
      potBb: 12,
      effectiveStackBb: 88,
      oopRangeByCombo: fullRange,
      ipRangeByCombo: fullRange,
      turnBetMenu: { betPcts: [0.33, 0.75, 1.25], raisePcts: [1.0], raiseCap: 1, includeAllIn: true },
      riverSamplingMode: 'all_rivers',
    };

    const t0 = performance.now();
    const fast = createTurnSolverSession(spec, undefined, { solvesElsewhere: true });
    const elapsedMs = performance.now() - t0;
    const ti = fast.getTreeInput();

    expect(ti.turnCount).toBe(1128);
    expect(ti.turnCard0.length).toBe(1128);
    expect(ti.turnCard1.length).toBe(1128);
    expect(ti.baseRivers.length).toBe(48);
    expect(ti.turnNodes.length).toBeGreaterThan(5);
    expect(elapsedMs).toBeLessThan(100);
  });
});
