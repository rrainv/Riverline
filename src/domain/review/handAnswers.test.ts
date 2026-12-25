import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateAppearance } from '../appearance';
import { createHandRecorderStore, type HandRecorderStore } from '../hand';
import { createMemoryStudyBackend, createStudyRepository } from '../storage';
import { createEngineClient } from '../../engine-api';
import { baselinesForDecision } from './decisionBaselines';
import { createHandAnswers, type HandAnswers, type HandAnswersOptions } from './handAnswers';
import { buildReviewReplaySession } from './reviewHelpers';
import type { StreetBaselineInputs, StreetBaselineState } from './streetBaseline';

const SETTLE = 400;
const verdict = (street: 'flop' | 'turn' | 'river', mark: number): StreetBaselineState => ({
  status: 'ready',
  street,
  options: [{ label: 'check', kind: 'check', amountBb: null, freqPct: mark }],
  playedIndex: 0,
  playedPct: mark,
  band: 'close',
  sizeMatch: null,
  potBb: 5,
  effectiveStackBb: 97,
  heroOutsideBaselineRange: false,
  assumedCallers: [],
  rareLine: false,
  heroLeftRangeOn: null,
});

describe('answers while a hand is entered', () => {
  let recorder: HandRecorderStore;
  let answers: HandAnswers;
  let asked: { input: StreetBaselineInputs; finish: (state: StreetBaselineState) => void }[];
  let cancelSolve: ReturnType<typeof vi.fn<() => void>>;

  const tell = (line: string) => {
    recorder.setShorthandTokens(line.split(' '));
    expect(recorder.applyShorthandLine()).toBe(true);
  };
  /** A solver that starts on the street asked about and ends when the test says so. */
  const judgeStreet: NonNullable<HandAnswersOptions['judgeStreet']> = (input) =>
    new Promise((resolve) => {
      const street = input.payload.recordedActions.find((a) => a.seq === input.decisionSeq)!.street;
      input.onPhase?.(street as 'flop');
      input.onSolving?.(true);
      asked.push({
        input,
        finish: (state) => {
          input.onSolving?.(false);
          resolve(state);
        },
      });
    });

  beforeEach(() => {
    vi.useFakeTimers();
    asked = [];
    cancelSolve = vi.fn<() => void>();
    recorder = createHandRecorderStore({
      engine: createEngineClient({ mode: 'inline' }),
      repository: createStudyRepository(createMemoryStudyBackend()),
      autoLoadSaved: false,
    });
    answers = createHandAnswers(recorder, { judgeStreet, cancelSolve, solverBusy: () => false, settleMs: SETTLE });
    updateAppearance({ handAnswers: true }, { persist: false });
  });
  afterEach(() => {
    answers.dispose();
    recorder.dispose();
    updateAppearance({ handAnswers: false }, { persist: false });
    vi.useRealTimers();
  });

  it('does nothing while it is off', async () => {
    updateAppearance({ handAnswers: false }, { persist: false });
    tell('f f f r2.5 f c / Qh7c2d x');
    await vi.advanceTimersByTimeAsync(SETTLE * 3);
    expect(answers.decisions.value).toEqual([]);
    expect(answers.current.value).toBeNull();
    expect(asked).toHaveLength(0);
  });

  it('answers the open preflop decision at once, with the mix Review gives for the saved hand', () => {
    tell('f f f');
    const open = answers.current.value!;
    expect(open.pending).toBe(true);
    const mix = answers.baselines.value.preflopVerdict;
    if (mix?.status !== 'ready') throw new Error('no preflop answer');

    tell('f f f r2.5 f c');
    const chosen = answers.current.value!;
    expect(chosen.pending).toBe(false);
    const shown = answers.baselines.value.preflopVerdict;

    const record = { ...chosen.snap.record, payload: recorder.buildSavedPayload() };
    const snap = buildReviewReplaySession(recorder.engine, record);
    const review = baselinesForDecision(recorder.engine, snap, snap.decisions[0]!).preflopVerdict;
    expect(shown).toEqual(review);
    if (review?.status !== 'ready') throw new Error('no answer in Review');
    expect(review.played).toBe('raise');
    expect(mix.mix).toEqual(review.mix);
  });

  it('solves a settled spot once, however quickly it was reached', async () => {
    tell('f f f r2.5 f c / Qh7c2d');
    expect(answers.current.value!.decision.street).toBe('preflop');
    tell('f f f r2.5 f c / Qh7c2d b3');
    await vi.advanceTimersByTimeAsync(SETTLE / 2);
    recorder.stepBack();
    tell('f f f r2.5 f c / Qh7c2d x');
    await vi.advanceTimersByTimeAsync(SETTLE - 1);
    expect(asked).toHaveLength(0);
    expect(answers.street.value.status).toBe('loading');
    await vi.advanceTimersByTimeAsync(SETTLE * 3);
    expect(asked).toHaveLength(1);
    recorder.setHandNote('a note is not a new question');
    await vi.advanceTimersByTimeAsync(SETTLE * 3);
    expect(asked).toHaveLength(1);
    asked[0]!.finish(verdict('flop', 60));
    await vi.advanceTimersByTimeAsync(0);
    expect(answers.street.value).toEqual(verdict('flop', 60));
  });

  it('never makes entry wait, and keeps a solve the next step still needs', async () => {
    tell('f f f r2.5 f c / Qh7c2d x');
    await vi.advanceTimersByTimeAsync(SETTLE);
    expect(asked).toHaveLength(1);
    recorder.selectTicket('check');
    expect(recorder.confirmTicketAction()).toBe(true);
    await vi.advanceTimersByTimeAsync(SETTLE);
    expect(cancelSolve).not.toHaveBeenCalled();
    expect(asked[0]!.input.abandoned!()).toBe(false);
    // The answer to the open question does not stand in for the one about the check.
    asked[0]!.finish(verdict('flop', 1));
    await vi.advanceTimersByTimeAsync(0);
    expect(answers.street.value.status).toBe('loading');
    asked.at(-1)!.finish(verdict('flop', 60));
    await vi.advanceTimersByTimeAsync(0);
    expect(answers.street.value).toEqual(verdict('flop', 60));
  });

  it('drops later answers when an earlier street changes, and ignores the late one', async () => {
    tell('f f f r2.5 f c / Qh7c2d x x / 9s x');
    await vi.advanceTimersByTimeAsync(SETTLE);
    expect(answers.decisions.value.map((d) => d.decision.street)).toEqual(['preflop', 'flop', 'turn']);
    const old = asked[0]!;
    tell('f f f r2.5 f c / Qh7c2d b3');
    expect(answers.decisions.value.map((d) => d.decision.street)).toEqual(['preflop', 'flop']);
    expect(cancelSolve).toHaveBeenCalledTimes(1);
    expect(old.input.abandoned!()).toBe(true);
    old.finish(verdict('turn', 99));
    await vi.advanceTimersByTimeAsync(SETTLE);
    expect(answers.street.value.status).toBe('loading');
    asked.at(-1)!.finish(verdict('flop', 40));
    await vi.advanceTimersByTimeAsync(0);
    expect(answers.street.value).toEqual(verdict('flop', 40));
  });

  it('asks again after another card for hero, and stops when it is turned off', async () => {
    tell('f f f r2.5 f c / Qh7c2d x');
    await vi.advanceTimersByTimeAsync(SETTLE);
    recorder.setHeroCards(['Js', 'Jd']);
    expect(cancelSolve).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SETTLE);
    expect(asked).toHaveLength(2);
    expect(asked[1]!.input.payload.heroCards).toEqual(['Js', 'Jd']);
    updateAppearance({ handAnswers: false }, { persist: false });
    expect(cancelSolve).toHaveBeenCalledTimes(2);
    expect(answers.current.value).toBeNull();
  });

  it('shows an earlier decision until the hand moves on, without stopping the solve', async () => {
    tell('f f f r2.5 f c / Qh7c2d x');
    await vi.advanceTimersByTimeAsync(SETTLE);
    answers.look(answers.decisions.value[0]!.key);
    expect(answers.current.value!.decision.street).toBe('preflop');
    expect(cancelSolve).not.toHaveBeenCalled();
    recorder.stepBack();
    recorder.selectTicket('check');
    recorder.confirmTicketAction();
    expect(answers.current.value!.decision.street).toBe('flop');
  });

  it('stops on request and starts again on request', async () => {
    tell('f f f r2.5 f c / Qh7c2d x');
    await vi.advanceTimersByTimeAsync(SETTLE);
    answers.cancel();
    expect(cancelSolve).toHaveBeenCalledTimes(1);
    asked[0]!.finish({ status: 'idle' });
    await vi.advanceTimersByTimeAsync(SETTLE * 5);
    expect(asked).toHaveLength(1);
    expect(answers.street.value.status).toBe('idle');
    answers.solve();
    await vi.advanceTimersByTimeAsync(SETTLE);
    expect(asked).toHaveLength(2);
  });

  it('prices several players with their types and solves nothing', async () => {
    tell('f f f r2.5 c c / Qh7c2d x x');
    await vi.advanceTimersByTimeAsync(SETTLE * 3);
    expect(answers.baselines.value).toMatchObject({ showMultiway: true, multiwaySpot: { status: 'ready' } });
    expect(asked).toHaveLength(0);
    answers.setOpponentType('seat-1', 'maniac');
    const { multiwaySpot } = answers.baselines.value;
    if (multiwaySpot?.status !== 'ready') throw new Error('not priced');
    expect(multiwaySpot.seats.find((s) => s.playerId === 'seat-1')?.type).toBe('maniac');
  });

  it('gives a reason, a price and an equity where there is no baseline', async () => {
    vi.useRealTimers();
    answers.dispose();
    answers = createHandAnswers(recorder, {
      judgeStreet: async () => ({ status: 'unavailable', reason: 'desktop_only' }),
      cancelSolve,
      solverBusy: () => false,
      settleMs: 0,
    });
    tell('f f f r2.5 f c / Qh7c2d b3');
    await vi.waitFor(() => expect(answers.equity.value?.heroEquityPct).toBeGreaterThan(0));
    expect(answers.street.value).toEqual({ status: 'unavailable', reason: 'desktop_only' });
    expect(answers.equity.value!.requiredEquityPct).toBeCloseTo((100 * 3) / 11.5, 0);
  });
});
