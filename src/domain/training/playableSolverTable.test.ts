import { describe, expect, it } from 'vitest';
import { createFullHandSolverStore } from './fullHandSolverStore';
import {
  createPlayableSolverTableStore,
  PLAYABLE_TABLE_SCENARIOS,
} from './playableSolverTableStore';

describe('Playable Solver Table Store', () => {
  it('deals 5 hands, grades exact EV loss, supports rewind in live_coach, and debriefs in play_blind', () => {
    const store = createPlayableSolverTableStore();
    store.dealSession(1);
    expect(store.handsSignal.value.length).toBe(5);
    expect(store.currentHandSignal.value).not.toBeNull();

    // Live Coach mode: submit then rewind & pick solver's best action
    store.coachModeSignal.value = 'live_coach';
    const firstHand = store.currentHandSignal.value!;
    const firstOpt = firstHand.options[0]!;
    store.submitAction(firstOpt.label);
    expect(store.currentAnswerSignal.value?.chosenLabel).toBe(firstOpt.label);

    store.rewindCurrentHand();
    expect(store.currentAnswerSignal.value).toBeNull();

    store.submitAction(firstHand.bestActionLabel);
    expect(store.currentAnswerSignal.value?.isAligned).toBe(true);
    expect(store.currentAnswerSignal.value?.evLossBb).toBeGreaterThanOrEqual(0);

    // Switch to tournament bubble scenario + realistic_rec opponent + play_blind
    const bubbleScenario = PLAYABLE_TABLE_SCENARIOS.find((s) => s.format === 'tourney')!;
    store.coachModeSignal.value = 'play_blind';
    store.selectScenario(bubbleScenario.id);
    store.selectOpponent('realistic_rec');
    expect(store.handsSignal.value.length).toBe(5);

    for (let i = 0; i < 5; i += 1) {
      const h = store.currentHandSignal.value!;
      store.submitAction(h.bestActionLabel);
    }
    expect(store.isCompleteSignal.value).toBe(true);
    expect(store.alignedCountSignal.value).toBe(5);
    expect(store.biggestMistakeSignal.value).not.toBeNull();
  }, 30_000);

  it('plays a continuous Flop -> Turn -> River hand with 3-street EV-loss ledger and rewind', () => {
    const fh = createFullHandSolverStore();
    fh.dealNewHand(1, 'gto');
    expect(fh.stateSignal.value?.street).toBe('flop');
    expect(fh.stateSignal.value?.board.length).toBe(3);

    // Check flop -> advances to turn
    fh.submitStreetAction('Check');
    expect(fh.stateSignal.value?.street).toBe('turn');
    expect(fh.stateSignal.value?.board.length).toBe(4);
    expect(fh.stateSignal.value?.history.length).toBe(1);

    // Rewind back to flop
    fh.rewindLastStreet();
    expect(fh.stateSignal.value?.street).toBe('flop');
    expect(fh.stateSignal.value?.history.length).toBe(0);

    // Play Flop -> Turn -> River to showdown
    fh.submitStreetAction('Check');
    fh.submitStreetAction('Check');
    fh.submitStreetAction('Check');
    expect(fh.stateSignal.value?.street).toBe('showdown');
    expect(fh.stateSignal.value?.board.length).toBe(5);
    expect(fh.stateSignal.value?.history.length).toBe(3);
    expect(fh.totalEvLossBbSignal.value).toBeGreaterThanOrEqual(0);
  }, 30_000);

  it('solves the turn street on the four-card board, also against a locked opponent', () => {
    for (const opponent of ['gto', 'calling_station'] as const) {
      const fh = createFullHandSolverStore();
      fh.dealNewHand(2, opponent);
      fh.submitStreetAction('Check');
      const turn = fh.stateSignal.value;
      expect(turn?.street).toBe('turn');
      expect(turn?.board.length).toBe(4);
      expect(turn?.options.length).toBeGreaterThan(1);
      expect(Number.isFinite(turn?.bestEvBb)).toBe(true);
    }
  });
});
