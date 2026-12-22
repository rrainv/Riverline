import { describe, expect, it } from 'vitest';
import type { PokerPlayerState, PokerState } from '../../../engine';
import type { RecordedActionMeta, SavedHandPayload } from '../storage/types';
import { createEngineClient } from '../../engine-api';
import { buildMultiwaySpot, isMultiwayDecision, judgeMultiway, multiwayEquity } from './multiwayBaseline';

const player = (id: string, position: string, seat: number) =>
  ({
    playerId: id, position, seat, dealtIn: true, folded: false, actedThisStreet: false,
    currentStackMilliBb: 97_000, streetContributionMilliBb: 0,
  }) as PokerPlayerState;

const state = {
  street: 'flop', board: ['9s', '5d', '2c'], actingPlayerId: 'hero', buttonSeat: 4,
  currentBetMilliBb: 0, lastAggressorPlayerId: null, potMilliBb: 9000,
  players: [player('a', 'SB', 0), player('b', 'BB', 1), player('hero', 'BTN', 4)],
} as unknown as PokerState;

const act = (seq: number, street: string, playerId: string, type: string, amountMilliBb?: number) =>
  ({ seq, street, playerId, type, seatIndex: 0, positionLabel: playerId, isHero: playerId === 'hero', amountMilliBb }) as unknown as RecordedActionMeta;

const actions = [
  act(1, 'preflop', 'hero', 'raise', 3000),
  act(2, 'preflop', 'a', 'call', 3000),
  act(3, 'preflop', 'b', 'call', 3000),
  act(4, 'flop', 'hero', 'bet', 6000),
];

const payload = { heroPlayerId: 'hero', heroCards: ['9c', '9d'], recordedActions: actions } as unknown as SavedHandPayload;

describe('multiway decisions in a recorded hand', () => {
  it('is multiway when three players saw the flop', () => {
    expect(isMultiwayDecision(state, actions, 'hero')).toBe(true);
    const headsUp = { ...state, players: [{ ...state.players[0]!, folded: true }, ...state.players.slice(1)] };
    expect(isMultiwayDecision(headsUp, actions, 'hero')).toBe(false);
    expect(isMultiwayDecision(headsUp, [...actions, act(5, 'flop', 'a', 'fold')], 'hero')).toBe(true);
  });

  it('moves the equity with the chosen types', async () => {
    const engine = createEngineClient();
    const equityAgainst = async (type: 'nit' | 'maniac') => {
      const spot = buildMultiwaySpot(payload, 4, state, { a: type, b: type });
      if (spot.status !== 'ready') throw new Error(spot.reason);
      return (await multiwayEquity(spot, 'hero', engine))!;
    };
    const tight = await equityAgainst('nit');
    const loose = await equityAgainst('maniac');
    expect(Object.keys(tight.villainPct)).toEqual(['a', 'b']);
    expect(loose.heroPct).not.toBe(tight.heroPct);
  });

  it('prices the played size against the chosen types', async () => {
    const spot = buildMultiwaySpot(payload, 4, state, { a: 'station' });
    if (spot.status !== 'ready') throw new Error(spot.reason);
    expect(spot.seats.map((s) => [s.positionLabel, s.type])).toEqual([['SB', 'station'], ['BB', 'regular']]);
    const verdict = await judgeMultiway(spot, actions[3]!);
    expect(verdict.options[verdict.playedIndex]).toMatchObject({ action: 'bet', amountBb: 6 });
    expect(verdict.options[verdict.bestIndex]!.action).toBe('bet');
    expect(verdict.tooClose).toContain(verdict.bestIndex);
  });
});
