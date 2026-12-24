import { describe, expect, it } from 'vitest';
import { biggestPotHand } from './duelReport';
import type { DuelCompletedHandSummary } from './types';

const hand = (handNumber: number, netBb: number, payouts: Record<string, number>): DuelCompletedHandSummary =>
  ({
    handNumber,
    netBb,
    savedPayload: { pokerState: { potMilliBb: 0, players: [], terminal: { isTerminal: true, payoutsMilliBbByPlayer: payouts } } },
  }) as unknown as DuelCompletedHandSummary;

describe('the biggest pot of a match', () => {
  it('is found by the pot, not by who won it or when it was played', () => {
    const hands = [
      hand(1, -20, { astra: 40_000 }),
      hand(2, 0, { hero: 60_000, astra: 60_000 }),
      hand(3, 5, { hero: 10_000 }),
    ];
    expect(biggestPotHand(hands)?.handNumber).toBe(2);
    expect(biggestPotHand([])).toBeNull();
  });
});
