import { describe, expect, it } from 'vitest';
import { HOLDEM_COMBOS } from '../holdem-combos';
import {
  computeMultiwayFixedResponseBetEv,
  computeMultiwayPostflopGuidance,
} from '../personal-strategy/multiway-heuristic';
import {
  createFlopSolverSession,
  createTurnSolverSession,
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

describe('Depth-Limited Flop DCFR, Turn Suit-Mirror Gate, Exact River ICM & Multiway Heuristics', () => {
  it('enforces suit-mirror combo EV equality (< 1e-6) on Turn subgames (C2 regression gate)', () => {
    const oop = expandHandClassesToComboMap(['76s', '87s', 'A7s']);
    const ip = expandHandClassesToComboMap(['KK', 'QQ', '76s', 'A7s']);
    const sess = createTurnSolverSession(
      {
        spotId: 'c2-suit-mirror-gate',
        turnBoard: ['Ks', 'Qs', '7c', '2c'],
        potBb: 20,
        effectiveStackBb: 40,
        oopRangeByCombo: oop,
        ipRangeByCombo: ip,
        turnBetMenu: { betPcts: [0.66], raisePcts: [], raiseCap: 0, includeAllIn: true },
        riverSamplingMode: 'exact_isomorphic',
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 60 },
    );
    sess.stepIterations(60);
    const root = sess.inspectNode(0);
    const combos76 = root.combosByHandClass['76s']!;
    const c6h7h = combos76.find((c) => c.cards.includes('7h') && c.cards.includes('6h'))!;
    const c6d7d = combos76.find((c) => c.cards.includes('7d') && c.cards.includes('6d'))!;
    expect(Math.abs(c6h7h.evBb - c6d7d.evBb)).toBeLessThan(1e-6);
  });

  it('re-queries Flop neural leaves with EMA+floored reaches and provides true multi-runout equity baselines (C3-C5)', async () => {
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
    expect(neuralSess.getLeafRefreshCount()).toBe(7);

    const root = inspectRiverNode(neuralSess.getInternalState(), 0);
    expect(root.actions.length).toBeGreaterThanOrEqual(3);
    expect(root.matrix169.length).toBe(6);

    // True check-down equity baseline: overpair vs flush draw must NOT be 100/0 winner-takes-all!
    const aaId = HOLDEM_COMBOS.find((c) => c.cards.includes('Ad') && c.cards.includes('Ac'))!.id;
    const fdId = HOLDEM_COMBOS.find((c) => c.cards.includes('Kh') && c.cards.includes('Qh'))!.id;
    const drawSpec: FlopSubgameSpec = {
      spotId: 'flop-overpair-vs-fd',
      flopBoard: ['9h', '5h', '2c'],
      potBb: 10,
      effectiveStackBb: 10,
      oopRangeByCombo: { [aaId]: 1 },
      ipRangeByCombo: { [fdId]: 1 },
      flopBetMenu: { betPcts: [], raisePcts: [], raiseCap: 0, includeAllIn: false },
    };
    const eqSess = createFlopSolverSession(drawSpec, { alpha: 1.5, beta: 0, gamma: 2, iterations: 10 }, null, {
      leafMode: 'pure_equity',
    });
    eqSess.stepIterations(10);
    const eqBr = eqSess.computeExploitability();
    // KhQh has ~40% equity vs AdAc on 9h 5h 2c -> IP check-down EV in 10bb pot should be in [2.5, 5.0] bb (not 0!)
    expect(eqBr.ipEvBb).toBeGreaterThan(2.5);
    expect(eqBr.ipEvBb).toBeLessThan(5.0);

    // Equity * fixed realization baseline shifts EV toward IP vs pure_equity
    const eqrSess = createFlopSolverSession(drawSpec, { alpha: 1.5, beta: 0, gamma: 2, iterations: 10 }, null, {
      leafMode: 'equity_realization',
    });
    eqrSess.stepIterations(10);
    const eqrBr = eqrSess.computeExploitability();
    expect(eqrBr.ipEvBb).toBeGreaterThan(eqBr.ipEvBb);
  });

  it('solves River under exact Malmuth-Harville ICM with stack/rake guards and swing-normalized NashConv (C6)', () => {
    const board: readonly [string, string, string, string, string] = ['Ks', 'Qd', '7c', '2h', '4s'];
    const baseSpec = {
      spotId: 'river-icm-bubble',
      board,
      potBb: 10,
      effectiveStackBb: 20,
      oopRangeByCombo: expandHandClassesToComboMap(['KK', 'QJs', '98s']),
      ipRangeByCombo: expandHandClassesToComboMap(['AA', 'AQo', '87s']),
      betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true },
    };
    const icmCtx = {
      stacksBb: [20, 45, 12, 30],
      oopSeatIndex: 0,
      ipSeatIndex: 1,
      payouts: [50, 30, 20],
    };

    const res = solveRiverSubgameExactIcm(baseSpec, icmCtx, { alpha: 1.5, beta: 0, gamma: 2, iterations: 200 });
    expect(res.oopEvPrize).toBeGreaterThan(0);
    expect(res.ipEvPrize).toBeGreaterThan(0);
    expect(res.allInSwingPrize).toBeGreaterThan(0);
    expect(res.nashConvPctAllInSwing).toBeLessThan(0.5);
    expect(res.rootActions.length).toBeGreaterThanOrEqual(3);

    // Impossible effectiveStackBb > min(stacks) must throw instead of silently creating chips
    expect(() =>
      solveRiverSubgameExactIcm({ ...baseSpec, effectiveStackBb: 40 }, icmCtx, { alpha: 1.5, beta: 0, gamma: 2, iterations: 10 }),
    ).toThrow(/exceeds minimum active stack/);

    // Tournament ICM solver must reject cash-game rakePct
    expect(() =>
      solveRiverSubgameExactIcm({ ...baseSpec, rakePct: 0.05 }, icmCtx, { alpha: 1.5, beta: 0, gamma: 2, iterations: 10 }),
    ).toThrow(/rakePct/);
  });

  it('computes neutral-prior multiway guidance and exact one-street fixed-response BR (C7)', () => {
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

    // True bluff:value ratio s/(1+s) strictly exceeds bluff share of betting range s/(1+2s)
    expect(hu.bluffToValueRatio).toBeGreaterThan(hu.bluffShareOfBetRange);
    expect(hu.recommendedCbetFreqPct).toBeGreaterThan(threeWayClosing.recommendedCbetFreqPct);
    expect(threeWayClosing.recommendedCbetFreqPct).toBeGreaterThan(fourWay.recommendedCbetFreqPct);
    expect(hu.sharedMdfPct).toBeGreaterThan(threeWayClosing.sharedMdfPct);
    expect(threeWayClosing.sharedMdfPct).toBeGreaterThan(fourWay.sharedMdfPct);
    expect(threeWayMiddle.adjustedDefendFreqPct).toBeLessThan(threeWayClosing.adjustedDefendFreqPct);
    expect(threeWayMiddle.sandwichTaxApplied).toBe(true);

    // One-street fixed-response best response: strong value hand bets (+EV), weak showdown hand checks
    const strongBet = computeMultiwayFixedResponseBetEv({
      potBb: 10,
      betBb: 5,
      playersInPot: 3,
      heroEquityVsAll: 0.78,
      heroEquityVsOneCaller: 0.74,
      checkRealization: 1.0,
    });
    expect(strongBet.recommendedAction).toBe('bet');
    expect(strongBet.evDeltaBb).toBeGreaterThan(0);

    const marginalCheck = computeMultiwayFixedResponseBetEv({
      potBb: 10,
      betBb: 7.5,
      playersInPot: 4,
      heroEquityVsAll: 0.35,
      heroEquityVsOneCaller: 0.22,
      checkRealization: 1.0,
    });
    expect(marginalCheck.recommendedAction).toBe('check');
    expect(marginalCheck.evDeltaBb).toBeLessThan(0);
  });
});
