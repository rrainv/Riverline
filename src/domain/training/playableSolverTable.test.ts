import { describe, expect, it } from 'vitest';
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
  });
});
