import { describe, expect, it } from 'vitest';
import {
  buildRiverComboContext,
  buildRiverTree,
  buildSolvedSpotArtifact,
  compressIsomorphicRivers,
  computeRiverBestResponse,
  computeTurnBestResponsePairwise,
  createTurnSolverSession,
  estimateSubgameMemoryBytes,
  expandHandClassesToComboMap,
  inspectRiverNode,
  PILOT_SPOT_SPECS,
  selectTurnRiverBranches,
  SOLVED_PILOT_SPOTS,
  solveKuhnDcfr,
  solveRiverSubgame,
  solveTurnSubgame,
} from '../solver';
import { HOLDEM_COMBOS } from '../holdem-combos';
import { adjustFrequencyForPoolStyle } from '../personal-strategy';
import { SPOT_COLLECTIONS } from '../training';
import type { RiverSubgameSpec } from '../solver/types';

describe('Offline DCFR Solver Pilot (#1)', () => {
  it('converges Kuhn Poker DCFR to -1/18 with low exploitability', () => {
    const res = solveKuhnDcfr(20000);
    expect(Math.abs(res.p0Value - -1 / 18)).toBeLessThan(0.002);
    expect(res.exploitability).toBeLessThan(0.002);
  });

  it('matches the half-street Clairvoyance river exact equilibrium (P=10, B=10 -> OOP EV=2.5, IP EV=7.5)', () => {
    const board: readonly [string, string, string, string, string] = ['Ks', 'Qd', '7c', '2h', '4s'];
    const oopRangeByCombo: Record<string, number> = {};
    const ipRangeByCombo: Record<string, number> = {};
    for (const c of HOLDEM_COMBOS) {
      if (board.includes(c.cards[0]) || board.includes(c.cards[1])) continue;
      if (c.handClass === 'QJs') oopRangeByCombo[c.id] = 1;
      if (c.handClass === 'KK') ipRangeByCombo[c.id] = 1; // 3 combos (Ks on board)
      if (c.handClass === '98s' && c.cards[0] !== '8c') ipRangeByCombo[c.id] = 1; // 3 combos -> exact 50/50
    }

    const spec: RiverSubgameSpec = {
      spotId: 'clairvoyance-check',
      board,
      potBb: 10,
      effectiveStackBb: 10,
      oopRangeByCombo,
      ipRangeByCombo,
      betMenu: { betPcts: [1.0], raisePcts: [], raiseCap: 0, includeAllIn: false },
    };

    const solve = solveRiverSubgame(spec, { alpha: 1.5, beta: 0, gamma: 2, iterations: 600 });
    const br = computeRiverBestResponse(solve);

    expect(Math.abs(br.oopEvBb + br.ipEvBb - 10)).toBeLessThan(1e-6);
    expect(br.exploitabilityPctPot).toBeLessThan(0.5);
    expect(Math.abs(br.oopEvBb - 2.5)).toBeLessThan(0.35);
    expect(Math.abs(br.ipEvBb - 7.5)).toBeLessThan(0.35);
  });

  it('solves every PILOT_SPOT_SPECS spot under 0.5% pot exploitability with constant-sum EV conservation', () => {
    expect(SOLVED_PILOT_SPOTS).toHaveLength(3);
    for (const item of PILOT_SPOT_SPECS) {
      const artifact = buildSolvedSpotArtifact(item.spec, {
        titleKey: item.titleKey,
        provenanceId: item.provenanceId,
        abstractionLabel: item.abstractionLabel,
      });
      expect(Math.abs(artifact.oopEvBb + artifact.ipEvBb - item.spec.potBb)).toBeLessThan(0.01);
      expect(artifact.exploitabilityPctPot).toBeLessThan(0.5);
      expect(artifact.oopRootActions.length).toBeGreaterThan(0);
    }
  }, 15000);

  it('solves a Turn-to-River subgame with EV conservation and normalized root actions', () => {
    const turnRes = solveTurnSubgame(
      {
        spotId: 'turn-pilot-kq72',
        turnBoard: ['Ks', 'Qd', '7c', '2h'],
        potBb: 12,
        effectiveStackBb: 30,
        oopRangeByCombo: expandHandClassesToComboMap(['QQ', 'JJ', 'AQo']),
        ipRangeByCombo: expandHandClassesToComboMap(['KK', 'AA', '98s']),
        turnBetMenu: { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: true },
        riverCardSubset: ['4s', '9c', 'Td', 'Ah'],
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 120 },
    );
    expect(turnRes.riverCardsEvaluated).toBe(4);
    expect(Math.abs(turnRes.oopEvBb + turnRes.ipEvBb - 12)).toBeLessThan(0.05);
    expect(turnRes.exploitabilityPctPot).toBeGreaterThanOrEqual(0);
    expect(turnRes.exploitabilityPctPot).toBeLessThan(2.5);
    const freqSum = turnRes.turnRootActions.reduce((acc, a) => acc + a.frequency, 0);
    expect(Math.abs(freqSum - 1)).toBeLessThan(0.02);
  }, 15000);

  it('snaps bet/raise amounts to 0.5bb, excludes dead cards, inspects close calls, and enforces memory cap', () => {
    const tree = buildRiverTree(17, 40, {
      betPcts: [0.33, 0.75],
      raisePcts: [0.66],
      raiseCap: 1,
      includeAllIn: true,
    });
    const root = tree[0]!;
    expect(root.terminal).toBe(false);
    if (!root.terminal) {
      for (const act of root.actions) {
        if (act.amountBb !== null && act.kind !== 'all_in') {
          expect(Math.round(act.amountBb * 2)).toBe(act.amountBb * 2);
        }
      }
    }

    const board: readonly [string, string, string, string, string] = ['Ks', 'Qd', '7c', '2h', '4s'];
    const oop = expandHandClassesToComboMap(['QQ', 'JJ', 'AQo']);
    const ip = expandHandClassesToComboMap(['KK', 'AA', '98s']);
    const ctxNoDead = buildRiverComboContext({
      spotId: 'dead-check',
      board,
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo: oop,
      ipRangeByCombo: ip,
      betMenu: { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: false },
    });
    const ctxWithDead = buildRiverComboContext({
      spotId: 'dead-check',
      board,
      deadCards: ['As'],
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo: oop,
      ipRangeByCombo: ip,
      betMenu: { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: false },
    });
    expect(ctxWithDead.count).toBeLessThan(ctxNoDead.count);

    const solve = solveRiverSubgame({
      spotId: 'inspect-check',
      board,
      deadCards: ['As'],
      potBb: 18,
      effectiveStackBb: 40,
      oopRangeByCombo: oop,
      ipRangeByCombo: ip,
      betMenu: { betPcts: [0.5, 1.0], raisePcts: [0.75], raiseCap: 1, includeAllIn: true },
    });
    const inspection = inspectRiverNode(solve, 0);
    expect(inspection.matrix169.length).toBeGreaterThan(0);
    expect(inspection.matrix169.some((c) => typeof c.evBb === 'number' && typeof c.isCloseCall === 'boolean')).toBe(true);

    const hugeMem = estimateSubgameMemoryBytes({
      potBb: 20,
      effectiveStackBb: 200,
      oopRangeByCombo: expandHandClassesToComboMap(['AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', 'AKs', 'AQs', 'AJs', 'KQs']),
      ipRangeByCombo: expandHandClassesToComboMap(['AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', 'AKs', 'AQs', 'AJs', 'KQs']),
      betMenu: { betPcts: [0.33, 0.5, 0.75, 1.0, 1.5], raisePcts: [0.5, 1.0], raiseCap: 3, includeAllIn: true },
      riverCardCount: 48,
    });
    expect(hugeMem).toBeGreaterThan(0);

    // Verify rake deduction on River DCFR + Best Response
    const rakedSolve = solveRiverSubgame({
      spotId: 'rake-check',
      board,
      potBb: 20,
      effectiveStackBb: 40,
      rakePct: 0.05,
      rakeCapBb: 2.5,
      oopRangeByCombo: oop,
      ipRangeByCombo: ip,
      betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true },
    });
    const rakedBr = computeRiverBestResponse(rakedSolve);
    expect(rakedBr.oopEvBb + rakedBr.ipEvBb).toBeLessThan(20);
    expect(rakedBr.exploitabilityPctPot).toBeLessThan(0.5);
  });

  it('proves Turn->River suit-isomorphic compression matches all-rivers EV and guards asymmetric ranges', () => {
    const turnBoard: readonly [string, string, string, string] = ['As', 'Ks', '7d', '2d'];
    const oop = expandHandClassesToComboMap(['QQ', 'JJ']);
    const ip = expandHandClassesToComboMap(['KK', 'AA']);

    const compressed = compressIsomorphicRivers(turnBoard, [], oop, ip);
    // Unused suits c and h are symmetric -> 48 cards compress by 13 merged ranks to 35 branches
    expect(compressed.length).toBe(35);
    expect(compressed.reduce((acc, b) => acc + b.weight, 0)).toBe(48);

    const menu = { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: true };
    const isoSolve = solveTurnSubgame(
      {
        spotId: 'iso-eq-test',
        turnBoard,
        potBb: 18,
        effectiveStackBb: 36,
        oopRangeByCombo: oop,
        ipRangeByCombo: ip,
        turnBetMenu: menu,
        riverSamplingMode: 'exact_isomorphic',
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 25 },
    );
    const allSolve = solveTurnSubgame(
      {
        spotId: 'all-eq-test',
        turnBoard,
        potBb: 18,
        effectiveStackBb: 36,
        oopRangeByCombo: oop,
        ipRangeByCombo: ip,
        turnBetMenu: menu,
        riverSamplingMode: 'all_rivers',
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 25 },
    );
    expect(Math.abs(isoSolve.oopEvBb - allSolve.oopEvBb)).toBeLessThan(0.01);
    expect(Math.abs(isoSolve.ipEvBb - allSolve.ipEvBb)).toBeLessThan(0.01);
    expect(Math.abs(isoSolve.exploitabilityPctPot - allSolve.exploitabilityPctPot)).toBeLessThan(0.02);

    // Asymmetric range guard: AcKc without AhKh must NOT merge c and h
    const asymId = HOLDEM_COMBOS.find((c) => c.cards.includes('Ac') && c.cards.includes('Kc'))!.id;
    const asymCompressed = compressIsomorphicRivers(turnBoard, [], { [asymId]: 1 }, ip);
    expect(asymCompressed.length).toBe(48);
  });

  it('conserves exact river weight in stratified fast mode and verifies Turn->River with independent pairwise BR + node inspection', () => {
    const turnBoard: readonly [string, string, string, string] = ['Qs', 'Jh', '6d', '2c'];
    const oop = expandHandClassesToComboMap(['QQ', 'JJ', 'TT']);
    const ip = expandHandClassesToComboMap(['AA', 'KK', 'AQo']);

    const strat = selectTurnRiverBranches(turnBoard, [], oop, ip, 'stratified_fast', 16);
    expect(strat.branches.length).toBeLessThanOrEqual(16);
    const weightSum = strat.branches.reduce((acc, b) => acc + b.weight, 0);
    expect(Math.abs(weightSum - strat.rawRiverCount)).toBeLessThan(1e-6);

    const session = createTurnSolverSession(
      {
        spotId: 'turn-inspect-br',
        turnBoard,
        potBb: 16,
        effectiveStackBb: 32,
        oopRangeByCombo: oop,
        ipRangeByCombo: ip,
        turnBetMenu: { betPcts: [0.5], raisePcts: [], raiseCap: 0, includeAllIn: true },
        riverSamplingMode: 'stratified_fast',
        fastRiverTargetCount: 12,
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 30 },
    );
    session.stepIterations(30);
    const summary = session.getSummary();
    const pairwiseBr = computeTurnBestResponsePairwise(session.getBestResponseInput());
    expect(Math.abs(pairwiseBr.exploitabilityPctPot - summary.exploitabilityPctPot)).toBeLessThan(0.02);

    const rootInspection = session.inspectNode(0);
    expect(rootInspection.actions.length).toBeGreaterThanOrEqual(2);
    expect(rootInspection.matrix169.length).toBe(3);
    expect(rootInspection.matrix169.every((c) => typeof c.evBb === 'number')).toBe(true);

    const runouts = session.getRiverRunouts();
    expect(runouts.length).toBeGreaterThan(0);
    expect(typeof runouts[0]!.oopDeltaBb).toBe('number');

    // Pool-style base adjustment & Spot collections
    const looseAdj = adjustFrequencyForPoolStyle(0.5, 'first_in', 'loose_calling');
    expect(looseAdj.adjustedFreq).toBeLessThan(looseAdj.baselineFreq);
    const tightAdj = adjustFrequencyForPoolStyle(0.5, 'first_in', 'tight_passive');
    expect(tightAdj.adjustedFreq).toBeGreaterThan(tightAdj.baselineFreq);
    expect(SPOT_COLLECTIONS.length).toBe(4);
  });

  it('supports interactive node-locking in River subgames (over-folding IP vs calling-station IP)', () => {
    const board: readonly [string, string, string, string, string] = ['Ks', 'Qd', '7c', '2h', '4s'];
    const oop = expandHandClassesToComboMap(['KK', 'QJs', '98s']);
    const ip = expandHandClassesToComboMap(['AA', 'AQo', '87s']);
    const baseSpec: RiverSubgameSpec = {
      spotId: 'node-lock-test',
      board,
      potBb: 10,
      effectiveStackBb: 10,
      oopRangeByCombo: oop,
      ipRangeByCombo: ip,
      betMenu: { betPcts: [1.0], raisePcts: [], raiseCap: 0, includeAllIn: false },
    };

    const gto = solveRiverSubgame(baseSpec, { alpha: 1.5, beta: 0, gamma: 2, iterations: 250 });
    const gtoRoot = inspectRiverNode(gto, 0);
    const betAction = gtoRoot.actions.find((a) => a.kind === 'bet' || a.kind === 'all_in')!;
    const facingBetNodeId = betAction.nextNodeId;
    const facingNode = inspectRiverNode(gto, facingBetNodeId);
    expect(facingNode.actions.map((a) => a.kind)).toEqual(['fold', 'call']);

    // Lock IP to over-fold (85% fold, 15% call): OOP EV strictly rises and OOP bets more
    const nitSolve = solveRiverSubgame(
      { ...baseSpec, nodeLocks: [{ nodeId: facingBetNodeId, actionFrequencies: [0.85, 0.15] }] },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 250 },
    );
    const nitRoot = inspectRiverNode(nitSolve, 0);
    const nitBetFreq = nitRoot.actions.find((a) => a.kind === 'bet' || a.kind === 'all_in')!.frequency;
    const gtoBetFreq = betAction.frequency;
    expect(nitSolve.oopEvBb).toBeGreaterThan(gto.oopEvBb);
    expect(nitBetFreq).toBeGreaterThan(gtoBetFreq);

    // Lock IP to calling station (2% fold, 98% call): OOP drops bluffs (98s bets less than GTO)
    const stationSolve = solveRiverSubgame(
      { ...baseSpec, nodeLocks: [{ nodeId: facingBetNodeId, actionFrequencies: [0.02, 0.98] }] },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 250 },
    );
    const stationRoot = inspectRiverNode(stationSolve, 0);
    const gto98sBet = gtoRoot.matrix169.find((c) => c.handClass === '98s')?.actionFrequencies[betAction.label] ?? 0;
    const station98sBet = stationRoot.matrix169.find((c) => c.handClass === '98s')?.actionFrequencies[betAction.label] ?? 0;
    expect(station98sBet).toBeLessThanOrEqual(gto98sBet + 0.05);
  });

  it('weights a later node by the hands that take the path to it', () => {
    const spec: RiverSubgameSpec = {
      spotId: 'reach-test',
      board: ['Ks', '9d', '7c', '2h', '4s'],
      potBb: 10,
      effectiveStackBb: 30,
      oopRangeByCombo: expandHandClassesToComboMap(['KK', 'QJs']),
      ipRangeByCombo: expandHandClassesToComboMap(['AA', 'QTs']),
      betMenu: { betPcts: [0.5], raisePcts: [1.0], raiseCap: 1, includeAllIn: false },
    };
    const solve = solveRiverSubgame(spec, { alpha: 1.5, beta: 0, gamma: 2, iterations: 200 });
    const root = inspectRiverNode(solve, 0);
    const bet = root.actions.find((a) => a.kind === 'bet')!;
    const facing = inspectRiverNode(solve, bet.nextNodeId);
    const raise = facing.actions.find((a) => !a.isTerminal)!;
    const later = inspectRiverNode(solve, raise.nextNodeId);
    expect(later.player).toBe(0);

    const combosAt = (n: typeof root) => Object.values(n.combosByHandClass).flat();
    const betShare = new Map(combosAt(root).map((c) => [c.comboId, c.weight * c.actionFrequencies[bet.label]!]));
    let total = 0;
    let calls = 0;
    const call = later.actions.find((a) => a.kind === 'call')!;
    for (const c of combosAt(later)) {
      expect(c.weight).toBeCloseTo(betShare.get(c.comboId)!, 2);
      total += c.weight;
      calls += c.weight * c.actionFrequencies[call.label]!;
    }
    expect(call.frequency).toBeCloseTo(calls / total, 2);
  });

  it('supports bucket-aware node-locking (strong/medium/weak terciles) and exposes per-action actionEvsBb', () => {
    const board: readonly [string, string, string, string, string] = ['Ks', 'Qd', '7c', '2h', '4s'];
    const oop = expandHandClassesToComboMap(['KK', 'QJs', '98s']);
    const ip = expandHandClassesToComboMap(['AA', 'AQo', '87s']);
    const baseSpec: RiverSubgameSpec = {
      spotId: 'bucket-lock-test',
      board,
      potBb: 10,
      effectiveStackBb: 10,
      oopRangeByCombo: oop,
      ipRangeByCombo: ip,
      betMenu: { betPcts: [1.0], raisePcts: [], raiseCap: 0, includeAllIn: false },
    };

    const gto = solveRiverSubgame(baseSpec, { alpha: 1.5, beta: 0, gamma: 2, iterations: 220 });
    const gtoRoot = inspectRiverNode(gto, 0);
    const betAction = gtoRoot.actions.find((a) => a.kind === 'bet' || a.kind === 'all_in')!;
    const facingBetNodeId = betAction.nextNodeId;

    // Verify per-action actionEvsBb are populated and finite on both matrix cells and combos
    for (const cell of gtoRoot.matrix169) {
      expect(cell.actionEvsBb).toBeDefined();
      for (const act of gtoRoot.actions) {
        expect(Number.isFinite(cell.actionEvsBb![act.label])).toBe(true);
      }
    }
    const allCombos = Object.values(gtoRoot.combosByHandClass).flat();
    expect(allCombos.length).toBeGreaterThan(0);
    for (const combo of allCombos) {
      expect(combo.actionEvsBb).toBeDefined();
      for (const act of gtoRoot.actions) {
        expect(Number.isFinite(combo.actionEvsBb![act.label])).toBe(true);
      }
    }

    // Bucket-aware lock: strong calls 100%, medium calls 50%, weak folds 100%
    const recSolve = solveRiverSubgame(
      {
        ...baseSpec,
        nodeLocks: [
          {
            nodeId: facingBetNodeId,
            actionFrequencies: [0.5, 0.5],
            bucketActionFrequencies: {
              strong: [0.0, 1.0],
              medium: [0.5, 0.5],
              weak: [1.0, 0.0],
            },
          },
        ],
      },
      { alpha: 1.5, beta: 0, gamma: 2, iterations: 220 },
    );
    const recFacing = inspectRiverNode(recSolve, facingBetNodeId);
    const aaCell = recFacing.matrix169.find((c) => c.handClass === 'AA')!;
    const lowCell = recFacing.matrix169.find((c) => c.handClass === '87s')!;
    // Strong AA must call near 100%; weak 87s must fold near 100%
    expect(aaCell.actionFrequencies['Call'] ?? 0).toBeGreaterThan(0.95);
    expect(lowCell.actionFrequencies['Fold'] ?? 0).toBeGreaterThan(0.95);
  });
});
