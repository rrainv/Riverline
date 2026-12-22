import { describe, expect, it } from 'vitest';
import { buildPreflopVerdict } from './preflop-verdict';

const facingJam = (stackBb: number, sized = true) =>
  buildPreflopVerdict({
    actions: [
      { positionLabel: 'UTG', type: 'fold' },
      { positionLabel: 'HJ', type: 'fold' },
      { positionLabel: 'CO', type: 'fold' },
      { positionLabel: 'BTN', type: 'all_in', ...(sized ? { amountToMilliBb: stackBb * 1000 } : {}) },
      { positionLabel: 'SB', type: 'fold' },
      { positionLabel: 'BB', type: 'call' },
    ],
    decisionIndex: 5,
    seatCount: 6,
    stackBb,
    heroCards: ['As', 'Kd'],
  });

describe('facing an all-in before the flop', () => {
  it('never advises a raise', () => {
    for (const stackBb of [10, 20, 25, 40, 60, 100, 200]) {
      const verdict = facingJam(stackBb);
      if (verdict.status === 'ready') expect(verdict.mix.raise, `${stackBb} bb`).toBe(0);
      else expect(verdict.reason, `${stackBb} bb`).toBe('facing_all_in');
    }
  });

  it('answers where the ladder solved the all-in and says so where it did not', () => {
    expect(facingJam(20).status).toBe('ready');
    expect(facingJam(100).status).toBe('unsupported');
    expect(facingJam(100, false).status).toBe('unsupported');
    expect(facingJam(20, false)).toEqual(facingJam(20));
  });
});
