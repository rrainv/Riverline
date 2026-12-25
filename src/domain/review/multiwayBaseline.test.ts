import { describe, expect, it, vi } from 'vitest';
import type { PokerPlayerState, PokerState } from '../../../engine';
import type { RecordedActionMeta, SavedHandPayload } from '../storage/types';
import { createEngineClient } from '../../engine-api';
import { createHandRecorderStore } from '../hand';
import { createMemoryStudyBackend, createStudyRepository } from '../storage';
import { buildReviewReplaySession } from './reviewHelpers';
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
    const verdict = await judgeMultiway(spot);
    expect(verdict.options[verdict.playedIndex]).toMatchObject({ action: 'bet', amountBb: 6 });
    expect(verdict.options[verdict.bestIndex]!.action).toBe('bet');
    expect(verdict.tooClose).toContain(verdict.bestIndex);
  });
});

describe('a flop raise in a hand recorded in the app', () => {
  it('prices fold, call and a re-raise for hero after betting and being raised', async () => {
    const engine = createEngineClient({ mode: 'inline' });
    const recorder = createHandRecorderStore({
      engine,
      repository: createStudyRepository(createMemoryStudyBackend()),
      autoLoadSaved: false,
      initialPreset: 'raise',
    });
    const act = (type: 'call' | 'fold' | 'bet' | 'raise' | 'check') => {
      recorder.selectTicket(type);
      expect(recorder.confirmTicketAction()).toBe(true);
    };
    // Hero raises the button, both blinds call; checked to hero, who bets, and the small blind raises.
    act('raise');
    act('call');
    act('call');
    for (const card of ['9s', '5d', '2c']) recorder.togglePendingBoardCard(card);
    expect(recorder.commitPendingBoardCards()).toBe(true);
    act('check');
    act('check');
    act('bet');
    act('raise');
    act('fold');
    act('call');
    const saved = await recorder.saveCurrentHand();
    const decision = saved.payload.recordedActions.filter((a) => a.isHero).at(-1)!;
    const snap = buildReviewReplaySession(engine, saved);
    const review = snap.decisions.find((d) => d.actionMeta.seq === decision.seq)!;
    const projected = engine.sync.projectReplayState(snap.replaySource, review.preActionFrameIndex);
    if (!projected.ok) throw new Error('replay');
    const spot = buildMultiwaySpot(saved.payload, decision.seq, projected.data);
    if (spot.status !== 'ready') throw new Error(spot.reason);
    const verdict = await judgeMultiway(spot);
    expect(verdict.options.map((o) => o.action)).toEqual(['fold', 'call', 'raise', 'raise']);
    expect(verdict.playedIndex).toBe(1);
    // The equity shown is against the hands the call is priced with: pot 33, call 12.
    const call = verdict.options[1]!;
    expect((verdict.equity!.heroPct / 100) * 45 - 12).toBeCloseTo(call.evBb, 1);
    expect(await multiwayEquity(spot, 'hero', engine)).toBeNull();
    recorder.dispose();
    engine.dispose();
  });
});

describe('going all in', () => {
  // An all-in is recorded without an amount; it is hero's whole stack.
  const shove = act(4, 'flop', 'hero', 'all_in');
  const short = (hero: number, current = 0) =>
    ({
      ...state,
      currentBetMilliBb: current,
      lastAggressorPlayerId: current ? 'a' : null,
      potMilliBb: 9000 + current,
      players: [
        { ...state.players[0]!, streetContributionMilliBb: current },
        state.players[1]!,
        { ...state.players[2]!, currentStackMilliBb: hero },
      ],
    }) as PokerState;
  const judge = async (s: PokerState) => {
    const spot = buildMultiwaySpot({ ...payload, recordedActions: [...actions.slice(0, 3), shove] }, 4, s);
    if (spot.status !== 'ready') throw new Error(spot.reason);
    const verdict = await judgeMultiway(spot);
    return verdict.options[verdict.playedIndex];
  };

  it('is priced as a bet of the whole stack', async () => {
    expect(await judge(short(25_000))).toMatchObject({ action: 'bet', amountBb: 25 });
  });

  it('is the call when the stack does not cover the bet', async () => {
    expect(await judge(short(4_000, 6_000))).toMatchObject({ action: 'call' });
  });
});

describe('3-player exact river on desktop', () => {
  it('populates exactThreeWayRiver when Tauri desktop solves a 3-player river spot', async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd !== 'solve_river_three_native') return null;
      return {
        stopReason: 'converged',
        passes: 80,
        elapsedMs: 120,
        valuesBb: [3.2, 2.9, 2.9],
        gainsBb: [0.02, 0.02, 0.01],
        worstGainPctPot: 0.22,
        nodes: [
          {
            id: 0,
            player: 0,
            invested: [0, 0, 0],
            folded: [false, false, false],
            kids: [1, 2],
            actionLabels: ['check', 'to 6.5'],
          },
        ],
        // 9c (28) and 9d (29)
        handsByPlayer: [[[28, 29]], [[48, 49]], [[44, 45]]],
        rootStrategy: [0.35, 0.65],
        rootReachShare: 1.0,
        rootActionFreqs: [0.35, 0.65],
      };
    });
    vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } });
    try {
      const riverState = {
        ...state,
        street: 'river' as const,
        board: ['Kh', '8d', '4c', '2s', '7h'],
      } as PokerState;
      const riverAction = act(4, 'river', 'hero', 'check');
      const spot = buildMultiwaySpot(
        { ...payload, recordedActions: [...actions.slice(0, 3), riverAction] },
        4,
        riverState,
      );
      expect(spot.status).toBe('ready');
      if (spot.status !== 'ready') return;
      const verdict = await judgeMultiway(spot);
      expect(invoke).toHaveBeenCalledWith('solve_river_three_native', expect.anything());
      expect(verdict.exactThreeWayRiver).toEqual({
        options: [
          { label: 'check', freqPct: 35 },
          { label: 'to 6.5', freqPct: 65 },
        ],
        worstGainPctPot: 0.22,
        reachShare: 1.0,
        passes: 80,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
