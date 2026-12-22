import { describe, expect, it } from 'vitest';
import { OPPONENT_PRESETS, type OpponentProfile } from './opponents';
import { evaluateIsoDecision, isoContinueShareFor, REALIZATION_IN_POSITION } from './preflop-iso';
import { evaluateMultiwayDecision } from './sampled-ev';
import { potShare } from './sampling';

const profile = (share: number): OpponentProfile => ({
  ...OPPONENT_PRESETS.limper,
  isoContinueShare: share,
  raiseShare: 0,
  reraiseShare: 0,
  sizeSensitivity: 0,
  continueShare: { flop: share, turn: share, river: share },
});

describe('side pots', () => {
  const e = (putIn: number, score: number, live = true) => ({ putIn, score, live });

  it('a short all-in can only win the pot it covered', () => {
    // 10 dead; the short stack (20) has the best hand, hero (50) second, a third player (50) worst.
    const entries = [e(50, 2), e(20, 3), e(50, 1)];
    expect(potShare(entries, 10, 1)).toBeCloseTo(70, 10); // 3 x 20 plus the dead money
    expect(potShare(entries, 10, 0)).toBeCloseTo(60, 10); // 2 x 30 side pot
    expect(potShare(entries, 10, 2)).toBeCloseTo(0, 10);
  });

  it('returns an unmatched amount, splits ties and leaves folded money to the winners', () => {
    expect(potShare([e(50, 1), e(20, 2)], 0, 0)).toBeCloseTo(30, 10);
    expect(potShare([e(10, 5), e(10, 5), e(4, 0, false)], 0, 0)).toBeCloseTo(12, 10);
  });
});

describe('postflop with stacks', () => {
  // Ts 9s holds the royal flush on this board; 3c 4c and 5h 6h only play it.
  const base = {
    heroCards: ['Ts', '9s'] as const,
    board: ['As', 'Ks', 'Qs', 'Js', '2d'],
    potBb: 12,
    facing: { kind: 'none' as const },
    samples: 100,
  };

  it('a short caller adds only their stack, and the bet is capped at hero stack', () => {
    const r = evaluateMultiwayDecision({
      ...base,
      heroStackBb: 30,
      betSizesBb: [6, 100],
      opponents: [
        { id: 'a', profile: profile(1), cards: ['3c', '4c'], stackBb: 2 },
        { id: 'b', profile: profile(1), cards: ['5h', '6h'] },
      ],
    });
    const bets = r.options.filter((o) => o.action === 'bet');
    expect(bets.map((o) => o.amountBb)).toEqual([6, 30]);
    expect(bets[0]!.evBb).toBeCloseTo(12 + 2 + 6, 10);
  });

  it('a player who is already all-in never folds', () => {
    const r = evaluateMultiwayDecision({
      ...base,
      betSizesBb: [6],
      opponents: [{ id: 'a', profile: profile(0), cards: ['3c', '4c'], stackBb: 0 }],
    });
    expect(r.options.find((o) => o.action === 'bet')!.everyoneFoldsPct).toBe(0);
  });
});

describe('iso-raise against limpers', () => {
  const hand = (share: number, samples = 20_000) =>
    evaluateIsoDecision({
      heroCards: ['Ah', 'As'],
      heroInPosition: true,
      opponents: [{ id: 'l', profile: profile(share), postedBb: 1, kind: 'limper' }],
      deadBb: 1.5,
      raiseSizesBb: [4],
      samples,
    });

  it('a limper who always folds gives up their blind and the dead money', () => {
    const raise = hand(0, 2000).options.find((o) => o.action === 'raise')!;
    // Hero gets their own 4 back plus 1 + 1.5.
    expect(raise.evBb).toBeCloseTo(2.5, 10);
    expect(raise.everyoneFoldsPct).toBeCloseTo(100, 10);
  });

  it('aces against a caller: pot 9.5 times equity times realization, less the raise', () => {
    const r = hand(1);
    const raise = r.options.find((o) => o.action === 'raise')!;
    // AA holds about 85% against a random hand and somewhat more or less against a limping range.
    const equity = (raise.evBb + 4) / (9.5 * REALIZATION_IN_POSITION);
    expect(equity).toBeGreaterThan(0.8);
    expect(equity).toBeLessThan(0.89);
    expect(r.options[r.bestIndex]!.action).toBe('raise');
  });

  it('a weak hand prefers folding to raising a station and the call share falls as the raise grows', () => {
    const r = evaluateIsoDecision({
      heroCards: ['7h', '2s'],
      heroInPosition: false,
      opponents: [{ id: 's', profile: OPPONENT_PRESETS.station, postedBb: 1, kind: 'limper' }],
      samples: 8000,
    });
    expect(r.options.filter((o) => o.action === 'raise').every((o) => o.evBb < 0)).toBe(true);
    expect(isoContinueShareFor(OPPONENT_PRESETS.nit, 6)).toBeLessThan(isoContinueShareFor(OPPONENT_PRESETS.nit, 3));
  });
});
