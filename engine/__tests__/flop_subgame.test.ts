import { describe, expect, it } from 'vitest';
import { computeMultiwayPostflopGuidance } from '../personal-strategy/multiway-heuristic';
import {
  createFlopSolverSession,
  expandHandClassesToComboMap,
  inspectRiverNode,
  solveRiverSubgameExactIcm,
  type FlopSubgameSpec,
} from '../solver';
import { parseCfvLeafNetBinary, predictCfvLeaf } from '../../src/engine-api/cfv-leaf-net';

async function loadCfvModel() {
  const fsId = 'node:fs';
  const pathId = 'node:path';
  const fs = (await import(/* @vite-ignore */ fsId)) as { readFileSync(p: string): Uint8Array };
  const path = (await import(/* @vite-ignore */ pathId)) as { resolve(...p: string[]): string };
  const bytes = new Uint8Array(fs.readFileSync(path.resolve('public/assets/models/cfv-leaf-v1.bin')));
  return parseCfvLeafNetBinary(bytes.buffer);
}

describe('Depth-Limited Flop DCFR, Exact River ICM & Multiway Heuristics', () => {
  it('re-queries Flop neural leaves dynamically with current reaches and provides a pure_equity baseline', async () => {
    const model = await loadCfvModel();
    const spec: FlopSubgameSpec = {
      spotId: 'flop-a72r-test',
      flopBoard: ['As', '7d', '2c'],
      potBb: 6,
      effectiveStackBb: 45,
      oopRangeByCombo: expandHandClassesToComboMap(['AA', 'AKs', 'AQs', '77', 'QJs', '98s']),
      ipRangeByCombo: expandHandClassesToComboMap(['AJo', 'ATo', 'KJs', 'JJ', 'TT', '87s']),
      flopBetMenu: { betPcts: [0.33, 0.75], raisePcts: [], raiseCap: 0, includeAllIn: true },
    };

    const neuralSess = createFlopSolverSession(
      spec,
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 60 },
      (inp) => predictCfvLeaf(model, inp),
      { leafMode: 'neural_current_reach', leafRefreshInterval: 10 },
    );
    expect(neuralSess.usedNeuralLeaf).toBe(true);
    expect(neuralSess.leafMode).toBe('neural_current_reach');
    neuralSess.stepIterations(60);
    // Initial + 6 periodic current-reach refreshes = 7
    expect(neuralSess.getLeafRefreshCount()).toBe(7);

    const root = inspectRiverNode(neuralSess.getInternalState(), 0);
    expect(root.actions.length).toBeGreaterThanOrEqual(3);
    expect(root.matrix169.length).toBe(6);

    // Pure-equity baseline mode (0 neural refreshes)
    const eqSess = createFlopSolverSession(
      spec,
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 60 },
      null,
      { leafMode: 'pure_equity' },
    );
    expect(eqSess.leafMode).toBe('pure_equity');
    eqSess.stepIterations(60);
    expect(eqSess.getLeafRefreshCount()).toBe(0);
    const eqBr = eqSess.computeExploitability();
    expect(Number.isFinite(eqBr.oopEvBb)).toBe(true);
  });

  it('solves River under exact Malmuth-Harville ICM terminal utilities with low NashConv', () => {
    const board: readonly [string, string, string, string, string] = ['Ks', 'Qd', '7c', '2h', '4s'];
    const res = solveRiverSubgameExactIcm(
      {
        spotId: 'river-icm-bubble',
        board,
        potBb: 10,
        effectiveStackBb: 20,
        oopRangeByCombo: expandHandClassesToComboMap(['KK', 'QJs', '98s']),
        ipRangeByCombo: expandHandClassesToComboMap(['AA', 'AQo', '87s']),
        betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true },
      },
      {
        stacksBb: [20, 45, 12, 30],
        oopSeatIndex: 0,
        ipSeatIndex: 1,
        payouts: [50, 30, 20],
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 200 },
    );
    expect(res.oopEvPrize).toBeGreaterThan(0);
    expect(res.ipEvPrize).toBeGreaterThan(0);
    expect(res.nashConvPctPrizePool).toBeLessThan(0.5);
    expect(res.rootActions.length).toBeGreaterThanOrEqual(3);
  });

  it('computes strictly monotonic math-grounded multiway postflop guidance (shared-MDF + sandwich tax)', () => {
    const hu = computeMultiwayPostflopGuidance({
      playersInPot: 2,
      texture: 'dry',
      spr: 6,
      facingBetPctPot: 50,
    });
    const threeWayClosing = computeMultiwayPostflopGuidance({
      playersInPot: 3,
      texture: 'dry',
      spr: 6,
      facingBetPctPot: 50,
      defenderRole: 'closing_action',
    });
    const threeWayMiddle = computeMultiwayPostflopGuidance({
      playersInPot: 3,
      texture: 'dry',
      spr: 6,
      facingBetPctPot: 50,
      defenderRole: 'trapped_middle',
    });
    const fourWay = computeMultiwayPostflopGuidance({
      playersInPot: 4,
      texture: 'dry',
      spr: 6,
      facingBetPctPot: 50,
    });

    // C-bet frequency & bluff-to-value strictly decline as playersInPot rises
    expect(hu.recommendedCbetFreqPct).toBeGreaterThan(threeWayClosing.recommendedCbetFreqPct);
    expect(threeWayClosing.recommendedCbetFreqPct).toBeGreaterThan(fourWay.recommendedCbetFreqPct);
    expect(hu.bluffToValueRatio).toBeGreaterThan(fourWay.bluffToValueRatio);

    // Shared MDF strictly declines as defenders increase; trapped middle defends tighter than closing action
    expect(hu.sharedMdfPct).toBeGreaterThan(threeWayClosing.sharedMdfPct);
    expect(threeWayClosing.sharedMdfPct).toBeGreaterThan(fourWay.sharedMdfPct);
    expect(threeWayMiddle.adjustedDefendFreqPct).toBeLessThan(threeWayClosing.adjustedDefendFreqPct);
    expect(threeWayMiddle.sandwichTaxApplied).toBe(true);
  });
});
