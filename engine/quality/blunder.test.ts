import { describe, expect, it } from 'vitest';
import {
  bandOfRecommendation,
  recommendedAction,
  summarizeBlunders,
  summarizeByGroup,
  totalVariation,
  type ActionMix,
} from './blunder';

const mix = (raise: number, call: number, fold: number): ActionMix => ({ raise, call, fold });

describe('blunder metric', () => {
  it('recommends the most frequent action, preferring the aggressive one on a tie', () => {
    expect(recommendedAction(mix(0.2, 0.5, 0.3))).toBe('call');
    expect(recommendedAction(mix(0.5, 0.5, 0))).toBe('raise');
    expect(recommendedAction(mix(0, 0.1, 0.9))).toBe('fold');
  });

  it('bands the recommendation by how often the reference plays that action', () => {
    expect(bandOfRecommendation(mix(1, 0, 0), mix(0.6, 0.2, 0.2))).toBe('close');
    expect(bandOfRecommendation(mix(0, 1, 0), mix(0.8, 0.12, 0.08))).toBe('differs');
    expect(bandOfRecommendation(mix(0, 0, 1), mix(0.9, 0.1, 0))).toBe('far');
  });

  it('computes total variation distance', () => {
    expect(totalVariation(mix(1, 0, 0), mix(0, 0, 1))).toBeCloseTo(1, 12);
    expect(totalVariation(mix(0.5, 0.3, 0.2), mix(0.5, 0.3, 0.2))).toBe(0);
  });

  it('summarizes by weight: one hand with weight 3 outweighs three with weight 1', () => {
    const reference = mix(0.9, 0.1, 0);
    const s = summarizeBlunders([
      { weight: 3, policy: mix(0, 0, 1), reference },
      { weight: 1, policy: mix(1, 0, 0), reference },
    ]);
    expect(s.weight).toBe(4);
    expect(s.farRate).toBeCloseTo(0.75, 12);
    expect(s.closeRate).toBeCloseTo(0.25, 12);
    expect(s.topActionAgreement).toBeCloseTo(0.25, 12);
  });

  it('ignores zero-weight cases and groups results', () => {
    const reference = mix(0, 0, 1);
    const groups = summarizeByGroup([
      { weight: 0, policy: mix(1, 0, 0), reference, group: 'a' },
      { weight: 2, policy: mix(0, 0, 1), reference, group: 'a' },
      { weight: 1, policy: mix(1, 0, 0), reference, group: 'b' },
    ]);
    expect(groups.get('a')!.farRate).toBe(0);
    expect(groups.get('b')!.farRate).toBe(1);
  });
});
