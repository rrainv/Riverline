import { describe, expect, it } from 'vitest';
import type { PokerPlayerState, PokerState } from '../schema';
import { multiwayFromState, preflopLinesOf } from './from-state';
import { evaluateIsoDecision } from './preflop-iso';
import { evaluateMultiwayDecision } from './sampled-ev';

// Amounts in bb; only the fields the mapping reads.
const player = (id: string, position: string, seat: number, stack: number, street = 0, over: Partial<PokerPlayerState> = {}) =>
  ({
    playerId: id, position, seat, dealtIn: true, folded: false, actedThisStreet: street > 0,
    currentStackMilliBb: stack * 1000, streetContributionMilliBb: street * 1000, ...over,
  }) as PokerPlayerState;

const state = (over: Partial<PokerState> & { players: PokerPlayerState[] }) =>
  ({
    street: 'flop', board: ['9s', '5d', '2c'], actingPlayerId: 'hero', buttonSeat: 4,
    currentBetMilliBb: 0, lastAggressorPlayerId: null, potMilliBb: 9000, ...over,
  }) as PokerState;

const cards = ['9c', '9d'] as const;

describe('multiway input from a poker state, postflop', () => {
  const trio = (hero = 0, a = 0, b = 0) => [
    player('hero', 'BTN', 4, 90 - hero, hero),
    player('a', 'SB', 0, 60 - a, a),
    player('b', 'BB', 1, 120 - b, b),
  ];

  it('nothing faced: pot, stacks and the played size', () => {
    const r = multiwayFromState({ state: state({ players: trio() }), heroId: 'hero', heroCards: cards, playedToBb: 5 });
    if (r.kind !== 'postflop') throw new Error(r.kind);
    expect(r.input.potBb).toBe(9);
    expect(r.input.heroStackBb).toBe(90);
    expect(r.input.betSizesBb).toEqual([3, 6, 9, 5]);
    expect(r.input.opponents.map((o) => o.stackBb)).toEqual([60, 120]);
    expect(evaluateMultiwayDecision({ ...r.input, samples: 500 }).options).toHaveLength(5);
  });

  it('a bet and a call in front: the caller is marked and the pot excludes this street', () => {
    const r = multiwayFromState({
      state: state({ players: trio(0, 6, 6), currentBetMilliBb: 6000, lastAggressorPlayerId: 'a', potMilliBb: 21000 }),
      heroId: 'hero',
      heroCards: cards,
    });
    if (r.kind !== 'postflop') throw new Error(r.kind);
    expect(r.input.potBb).toBe(9);
    expect(r.input.facing).toEqual({ kind: 'bet', betBb: 6, bettorId: 'a' });
    expect(r.input.opponents.map((o) => o.hasCalled ?? false)).toEqual([false, true]);
    expect(r.input.opponents.map((o) => o.stackBb)).toEqual([60, 120]);
  });

  it('refuses raises, earlier all-ins and heads-up', () => {
    const reason = (s: PokerState) => {
      const r = multiwayFromState({ state: s, heroId: 'hero', heroCards: cards });
      return r.kind === 'unsupported' ? r.reason : r.kind;
    };
    expect(reason(state({ players: trio(0, 6, 18), currentBetMilliBb: 18000, lastAggressorPlayerId: 'b' }))).toBe('raised');
    expect(reason(state({ players: [...trio().slice(0, 2), player('b', 'BB', 1, 0)] }))).toBe('earlier_all_in');
    expect(reason(state({ players: trio().slice(0, 2) }))).toBe('heads_up');
  });
});

describe('multiway input from a poker state, limped preflop', () => {
  const table = [
    player('limp', 'UTG', 2, 99, 1),
    player('folded', 'CO', 3, 100, 0, { folded: true }),
    player('hero', 'BTN', 4, 100, 0, { actedThisStreet: false }),
    player('sb', 'SB', 0, 99.5, 0.5, { actedThisStreet: false }),
    player('bbx', 'BB', 1, 99, 1, { actedThisStreet: false }),
  ];
  const preflop = state({ street: 'preflop', board: [], players: table, currentBetMilliBb: 1000, potMilliBb: 2500 });

  it('splits limpers from blinds and puts the button in position', () => {
    const r = multiwayFromState({ state: preflop, heroId: 'hero', heroCards: cards, playedToBb: 6 });
    if (r.kind !== 'preflop') throw new Error(r.kind);
    expect(r.input.opponents.map((o) => [o.id, o.kind, o.postedBb])).toEqual([
      ['limp', 'limper', 1],
      ['sb', 'blind', 0.5],
      ['bbx', 'blind', 1],
    ]);
    expect(r.input.heroInPosition).toBe(true);
    expect(r.input.deadBb).toBe(0);
    expect(r.input.raiseSizesBb).toEqual([3, 4, 5, 6]);
    expect(r.playersStillToAct).toBe(0);
    expect(evaluateIsoDecision({ ...r.input, samples: 500 }).options).toHaveLength(6);
  });

  it('says there is nothing to isolate when nobody limped', () => {
    const r = multiwayFromState({
      state: state({ ...preflop, players: table.slice(1) }),
      heroId: 'hero',
      heroCards: cards,
    });
    expect(r).toEqual({ kind: 'unsupported', reason: 'no_limpers' });
  });
});

describe('preflop lines', () => {
  const act = (playerId: string, type: string) => ({ playerId, type });

  it('names what each player did last', () => {
    expect(
      preflopLinesOf([
        act('limp', 'call'),
        act('open', 'raise'),
        act('flat', 'call'),
        act('out', 'fold'),
        act('limp', 'call'),
        act('bb', 'raise'),
        act('open', 'call'),
      ]),
    ).toEqual({ limp: 'called_raise', open: 'raised', flat: 'called_raise', bb: 'reraised' });
    expect(preflopLinesOf([act('a', 'call'), act('bb', 'check')])).toEqual({ a: 'limped', bb: 'checked_option' });
  });
});
