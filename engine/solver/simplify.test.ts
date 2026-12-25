import { describe, expect, it } from 'vitest';
import { holdemComboIdForCards } from '../holdem-combos';
import { createRiverSolverSession } from './river-subgame';
import type { RiverSubgameSpec } from './types';
import { evaluateSingleSizeSimplification } from './simplify';

describe('evaluateSingleSizeSimplification', () => {
  it('ranks candidate single bet sizes by exact EV cost vs a multi-size river baseline', () => {
    const aa = holdemComboIdForCards(['As', 'Ah']);
    const kk = holdemComboIdForCards(['Ks', 'Kh']);
    const qq = holdemComboIdForCards(['Qs', 'Qh']);
    const air = holdemComboIdForCards(['6c', '5c']);
    const spec: RiverSubgameSpec = {
      spotId: 'simplify-river-test',
      board: ['Jc', '8d', '4s', '2h', '9c'],
      potBb: 10,
      effectiveStackBb: 20,
      oopRangeByCombo: { [aa]: 1, [qq]: 1, [air]: 1 },
      ipRangeByCombo: { [kk]: 1, [qq]: 1 },
      betMenu: {
        betPcts: [0.33, 0.75, 1.25],
        raisePcts: [1.0],
        raiseCap: 1,
        includeAllIn: true,
      },
    };
    const full = createRiverSolverSession(spec, { alpha: 1.5, beta: 0, gamma: 2, iterations: 200 });
    full.stepIterations(200);
    const baseline = full.computeExploitability();

    const report = evaluateSingleSizeSimplification(spec, 'oop', baseline.oopEvBb, [0.33, 0.75, 1.25], {
      iterations: 200,
    });

    expect(report.options).toHaveLength(3);
    expect(report.bestSingleSizePctPot).toBe(report.options[0]!.betSizePctPot);
    expect(report.options[0]!.evLossBb).toBeLessThanOrEqual(report.options[1]!.evLossBb);
    expect(report.options[1]!.evLossBb).toBeLessThanOrEqual(report.options[2]!.evLossBb);
    for (const opt of report.options) {
      expect(Number.isFinite(opt.heroEvBb)).toBe(true);
      expect(opt.evLossBb).toBeGreaterThanOrEqual(0);
      expect(opt.evLossPctPot).toBeGreaterThanOrEqual(0);
    }
  });
});
