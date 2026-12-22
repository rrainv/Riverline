import { describe, expect, it } from 'vitest';
import { buildDailySpot } from './dailySpot';

describe('daily spot', () => {
  it('gives the same solved spot for the same day', () => {
    expect(buildDailySpot(4)).toEqual(buildDailySpot(4));
  });

  it('has complete strategies and values for the hand and the range', () => {
    for (let day = 0; day < 15; day += 1) {
      const spot = buildDailySpot(day);
      const handTotal = spot.options.reduce((sum, o) => sum + o.frequency, 0);
      const rangeTotal = spot.rangeMix.reduce((sum, o) => sum + o.share, 0);
      expect(handTotal).toBeCloseTo(1, 2);
      expect(rangeTotal).toBeCloseTo(1, 2);
      expect(spot.options.every((o) => o.evBb !== null)).toBe(true);
    }
  });
});
