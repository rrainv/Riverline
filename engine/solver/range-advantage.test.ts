import { describe, expect, it } from 'vitest';
import { holdemComboIdForCards } from '../holdem-combos';
import { computeRangeAdvantageBreakdown } from './range-advantage';

describe('computeRangeAdvantageBreakdown', () => {
  it('identifies range advantage, nut advantage, and value-blocker tilt accurately on a river board', () => {
    const board = ['Ks', '8s', '4s', '2d', '9c'] as const;
    // OOP holds strong flushes (AsQs, AsJs, AsTs) + KQ; IP holds mostly one-pair Kx and weak hands.
    const oopRange = {
      [holdemComboIdForCards(['As', 'Qs'])]: 1,
      [holdemComboIdForCards(['As', 'Js'])]: 1,
      [holdemComboIdForCards(['As', 'Ts'])]: 1,
      [holdemComboIdForCards(['Kh', 'Qd'])]: 1,
    };
    const ipRange = {
      [holdemComboIdForCards(['Kd', 'Jd'])]: 1,
      [holdemComboIdForCards(['Kc', 'Td'])]: 1,
      [holdemComboIdForCards(['Qh', 'Jh'])]: 1,
      [holdemComboIdForCards(['7c', '6c'])]: 1,
      [holdemComboIdForCards(['5c', '3c'])]: 1,
    };

    const res = computeRangeAdvantageBreakdown({
      board,
      oopRange,
      ipRange,
      heroCards: ['As', '5d'], // Blocks ALL of OOP's nut flushes!
      heroSide: 'ip',
    });

    expect(res).not.toBeNull();
    if (!res) return;
    expect(res.rangeLeader).toBe('oop');
    expect(res.oopRangeEquityPct).toBeGreaterThan(80);
    expect(res.nutLeader).toBe('oop');
    expect(res.oopNutSharePct).toBeGreaterThan(90);
    expect(res.blockerImpact?.netTilt).toBe('blocks_value');
    expect(res.blockerImpact?.valueRemovedPct).toBe(100);
  });
});
