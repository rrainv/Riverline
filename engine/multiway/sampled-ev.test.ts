import { describe, expect, it } from 'vitest';
import { classCombos, classesForLine, effectiveContinueShare, OPPONENT_PRESETS, rangeClasses, type OpponentProfile } from './opponents';
import { evaluateMultiwayDecision } from './sampled-ev';

const profile = (continueAll: number, over: Partial<OpponentProfile> = {}): OpponentProfile => ({
  id: 'test',
  label: 'Test',
  rangeShare: 0.5,
  continueShare: { flop: continueAll, turn: continueAll, river: continueAll },
  sizeSensitivity: 0,
  betShare: 0.2,
  bluffFraction: 0,
  isoContinueShare: continueAll,
  raiseShare: 0,
  reraiseShare: 0,
  raiseVsBetShare: 0,
  ...over,
});

// Board A K Q J of spades and a deuce: Ts holds the royal flush, nothing else on this board can tie it.
const ROYAL_BOARD = ['As', 'Ks', 'Qs', 'Js', '2d'];

describe('opponent profiles', () => {
  it('builds a range as the top classes by exact equity, reaching the requested share of combos', () => {
    const classes = rangeClasses(0.14);
    expect(classes[0]).toBe('AA');
    expect(classes).not.toContain('72o');
    const combos = classes.reduce((a, c) => a + classCombos(c), 0);
    expect(combos).toBeGreaterThanOrEqual(0.14 * 1326);
    expect(combos).toBeLessThan(0.14 * 1326 + 13);
    expect(rangeClasses(1)).toHaveLength(169);
  });

  it('shrinks the continue share as the bet grows past half the pot', () => {
    const p = profile(0.8, { sizeSensitivity: 0.5 });
    expect(effectiveContinueShare(p, 'flop', 0.5)).toBeCloseTo(0.8, 12);
    expect(effectiveContinueShare(p, 'flop', 1)).toBeCloseTo(0.8 * 0.75, 12);
    expect(effectiveContinueShare(p, 'flop', 100)).toBe(0);
  });
});

describe('sampled EV against hand-worked cases', () => {
  const hero = ['Ts', '9s'] as const;

  it('a bet against an opponent who always calls wins the pot plus the bet; checking wins the pot', () => {
    const r = evaluateMultiwayDecision({
      heroCards: hero,
      board: ROYAL_BOARD,
      potBb: 10,
      opponents: [{ id: 'a', profile: profile(1), cards: ['3c', '4c'] }],
      facing: { kind: 'none' },
      betSizesBb: [5],
      samples: 200,
    });
    const check = r.options.find((o) => o.action === 'check')!;
    const bet = r.options.find((o) => o.action === 'bet')!;
    expect(check.evBb).toBeCloseTo(10, 10);
    expect(bet.evBb).toBeCloseTo(15, 10);
    expect(r.options[r.bestIndex]!.action).toBe('bet');
    expect(r.tier).toBe('estimated');
  });

  it('against an opponent who never calls, any bet wins just the pot', () => {
    const r = evaluateMultiwayDecision({
      heroCards: hero,
      board: ROYAL_BOARD,
      potBb: 10,
      opponents: [{ id: 'a', profile: profile(0), cards: ['3c', '4c'] }],
      facing: { kind: 'none' },
      betSizesBb: [5],
      samples: 200,
    });
    const bet = r.options.find((o) => o.action === 'bet')!;
    expect(bet.evBb).toBeCloseTo(10, 10);
    expect(bet.everyoneFoldsPct).toBeCloseTo(100, 10);
  });

  it('three-way, two callers each add a bet: the nuts win the pot plus two bets', () => {
    const r = evaluateMultiwayDecision({
      heroCards: hero,
      board: ROYAL_BOARD,
      potBb: 12,
      opponents: [
        { id: 'a', profile: profile(1), cards: ['3c', '4c'] },
        { id: 'b', profile: profile(1), cards: ['5h', '6h'] },
      ],
      facing: { kind: 'none' },
      betSizesBb: [6],
      samples: 200,
    });
    expect(r.options.find((o) => o.action === 'bet')!.evBb).toBeCloseTo(12 + 2 * 6, 10);
  });

  it('calling a bet when beaten loses exactly the call, and folding is the best option', () => {
    const r = evaluateMultiwayDecision({
      heroCards: ['7c', '8c'],
      board: ROYAL_BOARD,
      potBb: 10,
      opponents: [{ id: 'villain', profile: profile(1), cards: ['Ts', '9s'] }],
      facing: { kind: 'bet', betBb: 5, bettorId: 'villain' },
      samples: 200,
    });
    expect(r.options.find((o) => o.action === 'call')!.evBb).toBeCloseTo(-5, 10);
    expect(r.options[r.bestIndex]!.action).toBe('fold');
  });
});

describe('sampled EV behaves sensibly with unknown hands', () => {
  const input = (opponent: OpponentProfile) => ({
    heroCards: ['9c', '9d'] as const,
    board: ['9s', '5d', '2c'],
    potBb: 10,
    opponents: [{ id: 'a', profile: opponent }],
    facing: { kind: 'none' as const },
    betSizesBb: [6.5],
    samples: 6000,
  });

  it('a value bet is worth more against a calling station than against a nit', () => {
    const station = evaluateMultiwayDecision(input(OPPONENT_PRESETS.station));
    const nit = evaluateMultiwayDecision(input(OPPONENT_PRESETS.nit));
    const betEv = (r: typeof station) => r.options.find((o) => o.action === 'bet')!.evBb;
    expect(betEv(station)).toBeGreaterThan(betEv(nit));
    // Top set bets for value against both.
    expect(station.options[station.bestIndex]!.action).toBe('bet');
  });

  it('gives the same numbers for the same seed and reports a smaller error with more samples', () => {
    const a = evaluateMultiwayDecision(input(OPPONENT_PRESETS.regular));
    const b = evaluateMultiwayDecision(input(OPPONENT_PRESETS.regular));
    expect(b.options.map((o) => o.evBb)).toEqual(a.options.map((o) => o.evBb));
    const more = evaluateMultiwayDecision({ ...input(OPPONENT_PRESETS.regular), samples: 24000 });
    const se = (r: typeof a) => r.options.find((o) => o.action === 'bet')!.standardErrorBb;
    expect(se(more)).toBeLessThan(se(a));
  });

  it('states what it assumed', () => {
    const r = evaluateMultiwayDecision(input(OPPONENT_PRESETS.maniac));
    expect(r.assumptions.noReraiseAfterYourRaise).toBe(true);
    expect(r.assumptions.opponents[0]!.profile.id).toBe('maniac');
    expect(r.street).toBe('flop');
  });
});

describe('what a player did before the flop', () => {
  const p = OPPONENT_PRESETS.regular;

  it('keeps raisers at the top and limpers and callers below what they would have raised', () => {
    expect(classesForLine(p, 'raised')).toEqual(rangeClasses(p.raiseShare));
    expect(classesForLine(p, 'limped')).not.toContain('AA');
    expect(classesForLine(p, 'called_raise')).not.toContain('AA');
    expect(classesForLine(p, 'called_raise')).toContain('JTs');
    expect(classesForLine(p, 'checked_option')).toContain('72o');
    expect(classesForLine(p)).toEqual(rangeClasses(p.rangeShare));
  });

  it('changes what the same bet is worth', () => {
    const bet = (preflopLine: 'raised' | 'limped') =>
      evaluateMultiwayDecision({
        heroCards: ['Th', 'Td'],
        board: ['9s', '5d', '2c'],
        potBb: 10,
        opponents: [{ id: 'a', profile: p, preflopLine }, { id: 'b', profile: p, preflopLine }],
        facing: { kind: 'none' },
        betSizesBb: [6],
        samples: 4000,
      }).options.find((o) => o.action === 'bet')!;
    expect(bet('limped').evBb).toBeGreaterThan(bet('raised').evBb);
  });
});

describe('opponents who raise', () => {
  const run = (raiseVsBetShare: number, heroCards: readonly [string, string]) =>
    evaluateMultiwayDecision({
      heroCards,
      board: ['9s', '5d', '2c'],
      potBb: 10,
      heroStackBb: 100,
      opponents: [{ id: 'a', profile: profile(0.5, { raiseVsBetShare }) }],
      facing: { kind: 'none' },
      betSizesBb: [10],
      samples: 4000,
    }).options.find((o) => o.action === 'bet')!;

  it('makes a weak hand fold to the raise and lose by betting more often', () => {
    const passive = run(0, ['7h', '6h']);
    const raising = run(0.4, ['7h', '6h']);
    expect(passive.raisedPct).toBe(0);
    expect(raising.raisedPct).toBeGreaterThan(25);
    expect(raising.againstRaise).toBe('fold');
    expect(raising.evBb).toBeLessThan(passive.evBb);
  });

  it('calls a raise with the nuts and gains from it', () => {
    const raising = run(0.4, ['9h', '9d']);
    expect(raising.againstRaise).toBe('call');
    expect(raising.evBb).toBeGreaterThan(run(0, ['9h', '9d']).evBb);
  });
});
