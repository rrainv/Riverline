import { describe, expect, it } from 'vitest';
import { buildDailySpot } from './dailySpot';

describe('daily spot', () => {
  it('gives the same solved spot for the same day', () => {
    expect(buildDailySpot(4)).toEqual(buildDailySpot(4));
  });

  it('has complete strategies and values for the hand and the range', () => {
    for (let day = 0; day < 60; day += 1) {
      const spot = buildDailySpot(day);
      const handTotal = spot.options.reduce((sum, o) => sum + o.frequency, 0);
      const rangeTotal = spot.rangeMix.reduce((sum, o) => sum + o.share, 0);
      expect(handTotal).toBeCloseTo(1, 2);
      expect(rangeTotal).toBeCloseTo(1, 2);
      expect(spot.options.every((o) => o.evBb !== null)).toBe(true);
      // A hand never uses a card already on the board.
      expect(spot.cards.some((c) => (spot.scenario.board as readonly string[]).includes(c))).toBe(false);
    }
  });

  it('does not repeat a board and hand for two months', () => {
    const seen = new Set(
      Array.from({ length: 60 }, (_, day) => {
        const spot = buildDailySpot(day);
        return `${spot.scenario.id}|${spot.cards.join('')}`;
      }),
    );
    expect(seen.size).toBe(60);
  });
});
