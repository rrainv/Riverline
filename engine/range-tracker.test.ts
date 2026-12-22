import { describe, expect, it } from 'vitest';
import { holdemComboIdForCards } from './holdem-combos';
import {
  comboRangeFromClassFrequencies,
  includeCombo,
  narrowRange,
  rangeWeight,
  removeDeadCards,
} from './range-tracker';

describe('range tracker', () => {
  it('spreads a class over its suit combos and drops dead cards', () => {
    expect(Object.keys(comboRangeFromClassFrequencies({ AA: 1 }, [])).length).toBe(6);
    expect(Object.keys(comboRangeFromClassFrequencies({ AKs: 1 }, [])).length).toBe(4);
    expect(Object.keys(comboRangeFromClassFrequencies({ AKo: 1 }, [])).length).toBe(12);
    expect(Object.keys(comboRangeFromClassFrequencies({ AA: 1 }, ['As'])).length).toBe(3);
    expect(rangeWeight(comboRangeFromClassFrequencies({ AA: 0.5 }, []))).toBeCloseTo(3, 10);
  });

  it('narrows by the probability of the observed action', () => {
    const range = comboRangeFromClassFrequencies({ AA: 1, KK: 1 }, []);
    const narrowed = narrowRange(range, (id) => (id.includes('A') ? 0.5 : 0.25));
    expect(rangeWeight(narrowed)).toBeCloseTo(6 * 0.5 + 6 * 0.25, 10);
    expect(rangeWeight(narrowRange(range, () => 0))).toBe(0);
  });

  it('removes dead cards from an existing range', () => {
    const range = comboRangeFromClassFrequencies({ AKs: 1 }, []);
    expect(Object.keys(removeDeadCards(range, ['Ah', 'Kd'])).length).toBe(2);
  });

  it('adds a missing combo once and reports it', () => {
    const base = comboRangeFromClassFrequencies({ AA: 1 }, []);
    const added = includeCombo(base, ['7c', '2d'], 0.02);
    expect(added.added).toBe(true);
    expect(added.range[holdemComboIdForCards(['7c', '2d'])]).toBe(0.02);
    expect(includeCombo(added.range, ['7c', '2d'], 0.5).added).toBe(false);
  });
});
