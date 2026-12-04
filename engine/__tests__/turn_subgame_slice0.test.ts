import { describe, expect, it } from 'vitest';
import {
  createTurnSolverSession,
  estimateSubgameMemoryBytes,
  expandHandClassesToComboMap,
  HOLDEM_COMBOS,
  MAX_SOLVER_MEMORY_BYTES,
} from '../index';

describe('Slice 0 Turn->River solver memory guard and range conditioning', () => {
  it('models river leaves, distinct riverBetMenu, and rejects oversized turn subgames before allocation', () => {
    const wideRange: Record<string, number> = {};
    for (const c of HOLDEM_COMBOS) {
      wideRange[c.id] = 1;
    }
    const leanMenu = { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: true };
    const richMenu = {
      betPcts: [0.33, 0.5, 0.75, 1.0, 1.5],
      raisePcts: [0.5, 1.0],
      raiseCap: 2,
      includeAllIn: true,
    };

    const leanBytes = estimateSubgameMemoryBytes({
      potBb: 12,
      effectiveStackBb: 80,
      oopRangeByCombo: wideRange,
      ipRangeByCombo: wideRange,
      betMenu: leanMenu,
      riverBetMenu: leanMenu,
      riverCardCount: 16,
    });
    const richRiverBytes = estimateSubgameMemoryBytes({
      potBb: 12,
      effectiveStackBb: 80,
      oopRangeByCombo: wideRange,
      ipRangeByCombo: wideRange,
      betMenu: leanMenu,
      riverBetMenu: richMenu,
      riverCardCount: 48,
    });

    expect(richRiverBytes).toBeGreaterThan(leanBytes * 5);
    expect(richRiverBytes).toBeGreaterThan(MAX_SOLVER_MEMORY_BYTES);
    expect(() =>
      createTurnSolverSession({
        spotId: 'oversized-turn',
        turnBoard: ['Ks', 'Qd', '7c', '2h'],
        potBb: 12,
        effectiveStackBb: 80,
        oopRangeByCombo: wideRange,
        ipRangeByCombo: wideRange,
        turnBetMenu: leanMenu,
        riverBetMenu: richMenu,
        useAllRivers: true,
      }),
    ).toThrow(/over_memory/);
  });

  it('conditions river ranges, pot, and effective stack along the selected turn action branch', () => {
    const session = createTurnSolverSession(
      {
        spotId: 'turn-cond-test',
        turnBoard: ['Ks', 'Qd', '7c', '2h'],
        potBb: 12,
        effectiveStackBb: 30,
        oopRangeByCombo: expandHandClassesToComboMap(['QQ', 'JJ', 'AQo']),
        ipRangeByCombo: expandHandClassesToComboMap(['KK', 'AA', '98s']),
        turnBetMenu: { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: false },
        riverCardSubset: ['4s', '9c', 'Td', 'Ah'],
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 40 },
    );
    session.stepIterations(40);

    const rootInspection = session.inspectNode(0);
    const betAction = rootInspection.actions.find((a) => a.kind === 'bet');
    expect(betAction).toBeTruthy();

    const checkCheckRiver = session.getConditionedRiverSpot(0, '4s');
    const betCallRiver = session.getConditionedRiverSpot(betAction!.nextNodeId, '4s');

    // Bet 50% (6 bb) + Call (6 bb) doubles the pot from 12 bb to 24 bb and reduces stack to 24 bb
    expect(checkCheckRiver.potBb).toBe(12);
    expect(betCallRiver.potBb).toBe(24);
    expect(betCallRiver.effectiveStackBb).toBe(24);
    expect(Object.keys(betCallRiver.oopRangeByCombo).length).toBeGreaterThan(0);
    expect(Object.keys(betCallRiver.ipRangeByCombo).length).toBeGreaterThan(0);
    // Combos containing 4s must be stripped out
    for (const comboId of [
      ...Object.keys(betCallRiver.oopRangeByCombo),
      ...Object.keys(betCallRiver.ipRangeByCombo),
    ]) {
      expect(comboId).not.toContain('4s');
    }
  });
});
