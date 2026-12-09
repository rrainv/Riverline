import { describe, expect, it } from 'vitest';
import {
  expandHandClassesToComboMap,
  inspectRiverNode,
  solveRiverSubgame,
} from '../../../engine/solver';
import type { QuantizedFlopGeometryPack, QuantizedFlopPackRow } from '../../engine-api';
import {
  buildFlopPackQuizHand,
  buildNodeQuizHands,
  createSolverQuizStore,
} from './solverQuizStore';

describe('Solver Quiz store', () => {
  it('builds 5 stratified quiz hands from a solved River node with exact EV-loss grading', () => {
    const board: readonly [string, string, string, string, string] = ['Ks', 'Qd', '7c', '2h', '4s'];
    const oop = expandHandClassesToComboMap(['KK', 'QJs', '98s', 'AQo', 'TT']);
    const ip = expandHandClassesToComboMap(['AA', 'AQo', '87s', 'JJ']);
    const solved = solveRiverSubgame(
      {
        spotId: 'quiz-unit-test',
        board,
        potBb: 12,
        effectiveStackBb: 24,
        oopRangeByCombo: oop,
        ipRangeByCombo: ip,
        betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: false },
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 120 },
    );
    const inspection = inspectRiverNode(solved, 0);

    const hands = buildNodeQuizHands({
      inspection,
      board,
      potBb: 12,
      stackBb: 24,
      lineSummary: 'Root (OOP)',
      seed: 1,
      count: 5,
    });
    expect(hands.length).toBe(5);
    for (const h of hands) {
      expect(h.options.length).toBe(inspection.actions.length);
      expect(h.bestEvBb).not.toBeNull();
      for (const opt of h.options) {
        expect(opt.evBb).not.toBeNull();
      }
    }

    const store = createSolverQuizStore();
    store.startNodeQuiz({
      inspection,
      board,
      potBb: 12,
      stackBb: 24,
      lineSummary: 'Root (OOP)',
      seed: 1,
    });
    expect(store.openSignal.value).toBe(true);
    expect(store.handsSignal.value.length).toBe(5);

    // Answer all 5 hands with the solver's best action
    for (let i = 0; i < 5; i += 1) {
      const h = store.currentHandSignal.value!;
      store.submitChoice(h.bestActionLabel);
      const ans = store.currentAnswerSignal.value!;
      expect(ans.isAligned).toBe(true);
      expect(ans.evLossBb).not.toBeNull();
      expect(ans.evLossBb!).toBeGreaterThanOrEqual(0);
      if (i < 4) store.nextHand();
    }
    expect(store.isCompleteSignal.value).toBe(true);
    expect(store.alignedCountSignal.value).toBe(5);
    expect(store.totalEvLossBbSignal.value).toBeGreaterThanOrEqual(0);

    // Restart with a new seed
    const prevSeed = store.seedSignal.value;
    store.restartWithNewSeed();
    expect(store.seedSignal.value).toBe(prevSeed + 1);
    expect(store.answersSignal.value.length).toBe(0);
    expect(store.currentIndexSignal.value).toBe(0);

    store.closeQuiz();
    expect(store.openSignal.value).toBe(false);
  });

  it('builds a valid quiz hand from a Flop pack geometry row', () => {
    const row: QuantizedFlopPackRow = {
      flopId: 'K72r',
      cards: ['Ks', '7d', '2c'],
      textureTag: 'king_high_two_tone',
      oopEvBb: 3.1,
      ipEvBb: 2.9,
      exploitabilityPctPot: 0.9,
      oopActions: [
        { label: 'Check', qFreq: 204 },
        { label: 'Bet 33%', qFreq: 51 },
      ],
    };
    const pack: QuantizedFlopGeometryPack = {
      geometryId: 'btn_vs_bb_srp_100bb',
      label: 'SRP BTN vs BB 100bb',
      potBb: 6,
      effectiveStackBb: 97,
      abstractionLabel: '33% / 75%',
      provenanceId: 'flop-subset-12-dcfr-v1',
      flops: [row],
    };
    const hand = buildFlopPackQuizHand(pack, row);
    expect(hand.board.length).toBe(3);
    expect(hand.options.length).toBe(row.oopActions.length);
    expect(hand.potBb).toBe(pack.potBb);
    expect(hand.bestActionLabel).toBe('Check');
  });
});
