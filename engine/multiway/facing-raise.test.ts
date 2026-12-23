import { describe, expect, it } from 'vitest';
import type { PokerPlayerState, PokerState } from '../schema';
import { multiwayFromState } from './from-state';
import { OPPONENT_PRESETS } from './opponents';
import { evaluateMultiwayDecision } from './sampled-ev';

const regular = OPPONENT_PRESETS.regular;
/** River, pot 9. Hero bet 6, one opponent raised to 18. */
const facing = (heroCards: readonly [string, string], villain: readonly [string, string]) =>
  evaluateMultiwayDecision({
    heroCards,
    board: ['9s', '5d', '2c', 'Jh', '3s'],
    potBb: 9,
    opponents: [{ id: 'a', profile: regular, cards: villain, streetPutBb: 18 }],
    facing: { kind: 'raise', toBb: 18, betBb: 6, raiserId: 'a', heroPutBb: 6 },
    samples: 200,
  });

describe('facing a raise', () => {
  it('counts only the chips still to go in: a winner collects the pot and both bets', () => {
    const call = facing(['9c', '9d'], ['Ac', 'Ad']).options.find((o) => o.action === 'call')!;
    expect(call.amountBb).toBe(12);
    expect(call.evBb).toBeCloseTo(9 + 18 + 18 - 12, 6);
  });

  it('loses exactly the call when behind, and folding is zero', () => {
    const result = facing(['4c', '4d'], ['Ac', 'Ad']);
    expect(result.options.find((o) => o.action === 'call')!.evBb).toBeCloseTo(-12, 6);
    expect(result.options.find((o) => o.action === 'fold')!.evBb).toBe(0);
    expect(result.options[result.bestIndex]!.action).toBe('fold');
  });

  it('takes a second raiser to hold only the strongest raising hands, with no bluffs', () => {
    const call = (reraise: boolean) =>
      evaluateMultiwayDecision({
        heroCards: ['Ac', 'Jd'],
        board: ['9s', '5d', '2c', 'Ah', '3s'],
        potBb: 9,
        opponents: [{ id: 'a', profile: { ...regular, bluffFraction: 0.5 }, streetPutBb: 18 }],
        facing: { kind: 'raise', toBb: 18, betBb: 6, raiserId: 'a', heroPutBb: 0, ...(reraise ? { reraise: true } : {}) },
        samples: 4000,
      }).options.find((o) => o.action === 'call')!.evBb;
    expect(call(true)).toBeLessThan(call(false));
  });

  it('does not let a short all-in reopen the raising', () => {
    const options = evaluateMultiwayDecision({
      heroCards: ['9c', '9d'],
      board: ['9s', '5d', '2c', 'Jh', '3s'],
      potBb: 9,
      opponents: [
        { id: 'a', profile: regular, cards: ['Ac', 'Ad'], streetPutBb: 45, stackBb: 45 },
        { id: 'b', profile: regular, cards: ['4c', '4d'], streetPutBb: 40 },
      ],
      // The last full raise was 22 (18 to 40); going to 45 adds only 5.
      facing: { kind: 'raise', toBb: 45, betBb: 40, raiserId: 'a', heroPutBb: 40, reraise: true, betRaiseByBb: 22 },
      samples: 100,
    }).options;
    expect(options.map((o) => o.action)).toEqual(['fold', 'call']);
  });

  it('draws the value hands of an unknown raiser from a narrower top than a bettor has', () => {
    const call = (kind: 'bet' | 'raise') =>
      evaluateMultiwayDecision({
        heroCards: ['Ac', 'Jd'],
        board: ['9s', '5d', '2c', 'Ah', '3s'],
        potBb: 9,
        opponents: [{ id: 'a', profile: { ...regular, bluffFraction: 0 }, ...(kind === 'raise' ? { streetPutBb: 6 } : {}) }],
        facing:
          kind === 'bet'
            ? { kind: 'bet', betBb: 6, bettorId: 'a' }
            : { kind: 'raise', toBb: 6, betBb: 2, raiserId: 'a', heroPutBb: 0 },
        samples: 4000,
      }).options.find((o) => o.action === 'call')!.evBb;
    expect(call('raise')).toBeLessThan(call('bet'));
  });
});

const player = (id: string, position: string, seat: number, stack: number, street = 0) =>
  ({
    playerId: id, position, seat, dealtIn: true, folded: false, actedThisStreet: street > 0,
    currentStackMilliBb: stack * 1000, streetContributionMilliBb: street * 1000,
  }) as PokerPlayerState;
const aggression = (playerId: string, before: number, after: number) => ({
  street: 'flop', playerId, currentBetBeforeMilliBb: before * 1000, currentBetAfterMilliBb: after * 1000,
});

describe('a raised flop from a poker state', () => {
  const raised = (history: ReturnType<typeof aggression>[], folded = false) =>
    ({
      street: 'flop', board: ['9s', '5d', '2c'], actingPlayerId: 'hero', buttonSeat: 4,
      currentBetMilliBb: 18000, lastAggressorPlayerId: 'b', potMilliBb: (folded ? 39 : 33) * 1000,
      actionHistory: history,
      players: [
        player('hero', 'BTN', 4, 84, 6),
        player('a', 'SB', 0, 54, 6),
        player('b', 'BB', 1, 102, 18),
        ...(folded ? [{ ...player('c', 'CO', 3, 50, 6), folded: true }] : []),
      ],
    }) as unknown as PokerState;
  const one = [aggression('a', 0, 6), aggression('b', 6, 18)];
  const map = (s: PokerState) => multiwayFromState({ state: s, heroId: 'hero', heroCards: ['9c', '9d'] });

  it('maps a bet and one raise, with who put what in', () => {
    const r = map(raised(one));
    if (r.kind !== 'postflop') throw new Error(r.kind);
    expect(r.input.potBb).toBe(3);
    expect(r.input.facing).toEqual({ kind: 'raise', toBb: 18, betBb: 6, raiserId: 'b', heroPutBb: 6 });
    expect(r.input.heroStackBb).toBe(90);
    expect(r.input.opponents.map((o) => [o.id, o.streetPutBb, o.hasBet ?? false])).toEqual([['a', 6, true], ['b', 18, false]]);
  });

  it('keeps the chips of a player who folded to the raise in the pot', () => {
    const r = map(raised(one, true));
    if (r.kind !== 'postflop') throw new Error(r.kind);
    expect(r.input.potBb).toBe(9);
  });

  it('reads a re-raise as a raise of the raise', () => {
    // a bet 6, b raised to 18, a raised to 40; hero had 6 in.
    const s = raised([...one, aggression('a', 18, 40)]);
    const r = map({
      ...s,
      currentBetMilliBb: 40000,
      lastAggressorPlayerId: 'a',
      potMilliBb: 67000,
      players: [s.players[0]!, player('a', 'SB', 0, 20, 40), s.players[2]!],
    } as PokerState);
    if (r.kind !== 'postflop') throw new Error(r.kind);
    expect(r.input.facing).toEqual({ kind: 'raise', toBb: 40, betBb: 18, raiserId: 'a', heroPutBb: 6, reraise: true, betRaiseByBb: 12 });
    expect(r.input.opponents.map((o) => [o.id, o.hasRaised ?? false, o.hasBet ?? false])).toEqual([['a', false, false], ['b', true, false]]);
  });
});

describe('a player all in from an earlier street', () => {
  // Earlier streets: short 10, deep and hero 30 each. Pot 70, of which short can win 30.
  const river = (short: readonly [string, string]) =>
    evaluateMultiwayDecision({
      heroCards: ['9c', '9d'],
      board: ['9s', '5d', '2c', 'Jh', '3s'],
      potBb: 70,
      heroPriorBb: 30,
      opponents: [
        { id: 'short', profile: regular, cards: short, stackBb: 0, priorBb: 10 },
        { id: 'deep', profile: regular, cards: ['4c', '4d'], stackBb: 70, priorBb: 30 },
      ],
      facing: { kind: 'none' },
      betSizesBb: [],
      samples: 100,
    }).options[0]!.evBb;

  it('can only win the pot they paid into', () => {
    expect(river(['Jc', 'Jd'])).toBeCloseTo(40, 6);
    expect(river(['Ac', 'Ad'])).toBeCloseTo(70, 6);
  });

  it('is read from the state instead of being refused', () => {
    const at = (p: PokerPlayerState, total: number) => ({ ...p, totalPotContributionMilliBb: total * 1000 });
    const r = multiwayFromState({
      state: {
        street: 'turn', board: ['9s', '5d', '2c', 'Jh'], actingPlayerId: 'hero', buttonSeat: 4,
        currentBetMilliBb: 0, lastAggressorPlayerId: null, potMilliBb: 72000,
        players: [
          at(player('hero', 'BTN', 4, 70), 30),
          at(player('a', 'SB', 0, 0), 10),
          at(player('b', 'BB', 1, 70), 30),
          { ...at(player('c', 'CO', 3, 50), 2), folded: true },
        ],
      } as unknown as PokerState,
      heroId: 'hero',
      heroCards: ['9c', '9d'],
    });
    if (r.kind !== 'postflop') throw new Error(r.kind);
    expect(r.input.heroPriorBb).toBe(30);
    expect(r.input.foldedPriorBb).toEqual([2]);
    expect(r.input.opponents.map((o) => [o.priorBb, o.stackBb])).toEqual([[10, 0], [30, 70]]);
  });
});

describe('raising a bet yourself', () => {
  // River, pot 9, one opponent bets 6. Known cards, so who calls a raise follows from the profile alone.
  const facingBet = (heroCards: readonly [string, string], extra: { stack?: number; heroStack?: number; raiseTo?: number } = {}) =>
    evaluateMultiwayDecision({
      heroCards,
      board: ['9s', '5d', '2c', 'Jh', '3s'],
      potBb: 9,
      ...(extra.heroStack !== undefined ? { heroStackBb: extra.heroStack } : {}),
      opponents: [{ id: 'a', profile: regular, cards: ['Ac', 'Ad'], ...(extra.stack !== undefined ? { stackBb: extra.stack } : {}) }],
      facing: { kind: 'bet', betBb: 6, bettorId: 'a' },
      ...(extra.raiseTo !== undefined ? { playedRaiseToBb: extra.raiseTo } : {}),
      samples: 200,
    });
  const raises = (result: ReturnType<typeof facingBet>) => result.options.filter((o) => o.action === 'raise');

  it('prices three times the bet, a pot raise and the size you used', () => {
    expect(raises(facingBet(['9c', '9d'], { raiseTo: 30 })).map((o) => o.amountBb)).toEqual([18, 27, 30]);
  });

  it('collects the pot and the matched chips when called and ahead', () => {
    const raise = raises(facingBet(['9c', '9d']))[0]!;
    // A known hand is the whole range, so it is always called.
    expect(raise.evBb).toBeCloseTo(9 + 18, 6);
    expect(raise.everyoneFoldsPct).toBe(0);
  });

  it('never risks more than hero has, and offers no raise without the chips', () => {
    expect(raises(facingBet(['9c', '9d'], { heroStack: 10 })).map((o) => o.amountBb)).toEqual([10]);
    expect(raises(facingBet(['9c', '9d'], { heroStack: 6 }))).toEqual([]);
  });

  it('offers no raise when nobody has chips left to put in', () => {
    expect(raises(facingBet(['9c', '9d'], { stack: 6 }))).toEqual([]);
  });

  it('can raise again after being raised, counting only the new chips', () => {
    const result = facing(['9c', '9d'], ['Ac', 'Ad']);
    const again = result.options.find((o) => o.action === 'raise')!;
    expect(again.amountBb).toBe(54);
    expect(again.evBb).toBeCloseTo(9 + 6 + 54, 6);
  });
});
