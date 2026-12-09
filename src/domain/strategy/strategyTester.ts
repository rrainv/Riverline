import {
  createRiverSolverSession,
  expandHandClassesToComboMap,
  inspectRiverNode,
  type RiverSubgameSpec,
  type SolverNodeLock,
} from '../../../engine';
import {
  createWasmRiverSolverSession,
  getCachedWasmSolver,
} from '../../engine-api';
import {
  getPostflopRule,
  POSTFLOP_RULE_TEXTURES,
  type PostflopRuleLineId,
  type PostflopRuleTextureId,
} from './postflopPlaybook';

export type StrategyTestOpponentId =
  | 'gto'
  | 'realistic_rec'
  | 'calling_station'
  | 'nit'
  | 'maniac';

export interface StrategyTestSpotResult {
  readonly texture: PostflopRuleTextureId;
  readonly board: readonly [string, string, string, string, string];
  readonly yourBetPct: number;
  readonly gtoBetPct: number;
  readonly yourCallPct: number;
  readonly gtoCallPct: number;
  readonly gtoEvBb: number;
  readonly lockedEvVsGtoBb: number;
  readonly evLossVsGtoBb: number;
  readonly evLossBb100: number;
  readonly poolDeltaBb: number;
  readonly recommendedLineId: PostflopRuleLineId;
  readonly recommendedPct: number;
}

export interface StrategyTestReport {
  readonly opponentArchetype: StrategyTestOpponentId;
  readonly spots: readonly StrategyTestSpotResult[];
  readonly totalEvLossVsGtoBb: number;
  readonly avgEvLossBb100: number;
  readonly topLeaks: readonly StrategyTestSpotResult[];
  readonly elapsedMs: number;
}

interface TextureSpotFixture {
  readonly texture: PostflopRuleTextureId;
  readonly board: readonly [string, string, string, string, string];
  readonly oopClasses: readonly string[];
  readonly ipClasses: readonly string[];
  readonly potBb: number;
  readonly stackBb: number;
}

const TEXTURE_TEST_FIXTURES: readonly TextureSpotFixture[] = [
  {
    texture: 'dry',
    board: ['Ks', 'Qd', '7c', '2h', '4s'],
    oopClasses: ['KK', 'AQo', 'QJs', 'JJ', '98s'],
    ipClasses: ['AA', 'KJs', 'AQo', 'TT', '87s'],
    potBb: 14,
    stackBb: 28,
  },
  {
    texture: 'wet',
    board: ['Js', 'Ts', '8d', '4c', '2h'],
    oopClasses: ['JJ', 'Q9s', 'KJs', 'AJo', '76s'],
    ipClasses: ['AA', 'QJs', 'T9s', '98s', '65s'],
    potBb: 16,
    stackBb: 32,
  },
  {
    texture: 'paired',
    board: ['Jc', 'Jd', '6s', '3h', '2c'],
    oopClasses: ['AA', 'AJ', 'KJs', 'QQ', '87s'],
    ipClasses: ['KK', 'QJs', 'TT', '99', '76s'],
    potBb: 14,
    stackBb: 28,
  },
  {
    texture: 'monotone',
    board: ['As', 'Ts', '9s', '5c', '2d'],
    oopClasses: ['KsQs', 'AA', 'AQo', 'KQo', '87s'],
    ipClasses: ['QsJs', 'KK', 'AJo', 'TT', '65s'],
    potBb: 18,
    stackBb: 36,
  },
];

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function runFastRiver(spec: RiverSubgameSpec, iterations = 120) {
  const params = { alpha: 1.5, beta: 0, gamma: 2, iterations };
  const wasm = getCachedWasmSolver();
  if (wasm) {
    const sess = createWasmRiverSolverSession(wasm, spec, params);
    sess.stepIterations(iterations);
    const br = sess.computeExploitability();
    const internal = sess.getInternalState();
    sess.dispose();
    return { br, internal };
  }
  const sess = createRiverSolverSession(spec, params);
  sess.stepIterations(iterations);
  const br = sess.computeExploitability();
  const internal = sess.getInternalState();
  return { br, internal };
}

/**
 * Converts a target bet frequency (0..1) into realistic bucket-stratified [check, bet] weights
 * so strong hands bet more often than weak hands while averaging the user's target frequency.
 */
function buildBucketBetLock(nodeId: number, targetBetFreq: number): SolverNodeLock {
  const clamped = Math.max(0.02, Math.min(0.98, targetBetFreq));
  const strongBet = Math.min(0.98, clamped * 1.45);
  const medBet = Math.max(0.02, Math.min(0.95, clamped * 0.9));
  const weakBet = Math.max(0.02, Math.min(0.95, Math.max(0, 3 * clamped - strongBet - medBet)));
  return {
    nodeId,
    actionFrequencies: [1 - clamped, clamped],
    bucketActionFrequencies: {
      strong: [1 - strongBet, strongBet],
      medium: [1 - medBet, medBet],
      weak: [1 - weakBet, weakBet],
    },
  };
}

function buildOpponentFacingLock(
  nodeId: number,
  archetype: StrategyTestOpponentId,
): SolverNodeLock | null {
  if (archetype === 'gto') return null;
  if (archetype === 'realistic_rec') {
    return {
      nodeId,
      actionFrequencies: [0.35, 0.65],
      bucketActionFrequencies: {
        strong: [0.0, 1.0],
        medium: [0.15, 0.85],
        weak: [0.92, 0.08],
      },
    };
  }
  if (archetype === 'calling_station') {
    return { nodeId, actionFrequencies: [0.08, 0.92] };
  }
  if (archetype === 'nit') {
    return { nodeId, actionFrequencies: [0.8, 0.2] };
  }
  // maniac (calls wide, rarely folds)
  return { nodeId, actionFrequencies: [0.12, 0.88] };
}

/**
 * Compiles the user's editable PostflopPlaybook into bucket-aware solver node-locks
 * across all 4 textures (dry, wet, paired, monotone) and measures exact EV loss vs GTO
 * plus pool edge against the chosen opponent archetype.
 */
export function runStrategyPlaybookTest(
  opponentArchetype: StrategyTestOpponentId = 'realistic_rec',
): StrategyTestReport {
  const t0 = Date.now();
  const spots: StrategyTestSpotResult[] = [];

  for (const texture of POSTFLOP_RULE_TEXTURES) {
    const fix = TEXTURE_TEST_FIXTURES.find((f) => f.texture === texture)!;
    const betRule = getPostflopRule(texture, 'turn_barrel');
    const callRule = getPostflopRule(texture, 'river_bluff_catch');

    const oopMap = expandHandClassesToComboMap(fix.oopClasses);
    const ipMap = expandHandClassesToComboMap(fix.ipClasses);

    const baseSpec: RiverSubgameSpec = {
      spotId: `strat-test-${texture}`,
      board: fix.board,
      potBb: fix.potBb,
      effectiveStackBb: fix.stackBb,
      oopRangeByCombo: oopMap,
      ipRangeByCombo: ipMap,
      betMenu: { betPcts: [0.75], raisePcts: [], raiseCap: 0, includeAllIn: false },
    };

    // 1. Unlocked GTO baseline
    const gtoRun = runFastRiver(baseSpec, 120);
    const gtoRoot = inspectRiverNode(gtoRun.internal, 0);
    const betAct = gtoRoot.actions.find((a) => a.kind === 'bet' || a.kind === 'all_in')!;
    const gtoBetPct = Math.round(betAct.frequency * 100);
    const gtoFacing = inspectRiverNode(gtoRun.internal, betAct.nextNodeId);
    const callAct = gtoFacing.actions.find((a) => a.kind === 'call');
    const gtoCallPct = Math.round((callAct?.frequency ?? 0.5) * 100);

    // 2. User's playbook locked at root OOP bet frequency vs GTO best response
    const userLock = buildBucketBetLock(0, betRule.targetFreqPct / 100);
    const lockedVsGtoRun = runFastRiver(
      { ...baseSpec, spotId: `strat-test-${texture}-locked`, nodeLocks: [userLock] },
      120,
    );
    const gtoEvBb = round3(gtoRun.br.oopEvBb);
    const lockedEvVsGtoBb = round3(lockedVsGtoRun.br.oopEvBb);
    const evLossVsGtoBb = Math.max(0, round3(gtoEvBb - lockedEvVsGtoBb));
    const evLossBb100 = round1(evLossVsGtoBb * 100);

    // 3. Compare vs selected pool archetype (if not GTO)
    let poolDeltaBb = 0;
    const oppLock = buildOpponentFacingLock(betAct.nextNodeId, opponentArchetype);
    if (oppLock) {
      const gtoVsPool = runFastRiver(
        { ...baseSpec, spotId: `strat-test-${texture}-gto-pool`, nodeLocks: [oppLock] },
        100,
      );
      const userVsPool = runFastRiver(
        {
          ...baseSpec,
          spotId: `strat-test-${texture}-user-pool`,
          nodeLocks: [userLock, oppLock],
        },
        100,
      );
      poolDeltaBb = round3(userVsPool.br.oopEvBb - gtoVsPool.br.oopEvBb);
    }

    const betGap = Math.abs(betRule.targetFreqPct - gtoBetPct);
    const callGap = Math.abs(callRule.targetFreqPct - gtoCallPct);
    const recommendedLineId: PostflopRuleLineId =
      betGap >= callGap ? 'turn_barrel' : 'river_bluff_catch';
    const recommendedPct = recommendedLineId === 'turn_barrel' ? gtoBetPct : gtoCallPct;

    spots.push({
      texture,
      board: fix.board,
      yourBetPct: betRule.targetFreqPct,
      gtoBetPct,
      yourCallPct: callRule.targetFreqPct,
      gtoCallPct,
      gtoEvBb,
      lockedEvVsGtoBb,
      evLossVsGtoBb,
      evLossBb100,
      poolDeltaBb,
      recommendedLineId,
      recommendedPct,
    });
  }

  const totalEvLossVsGtoBb = round3(spots.reduce((acc, s) => acc + s.evLossVsGtoBb, 0));
  const avgEvLossBb100 = round1((totalEvLossVsGtoBb / Math.max(1, spots.length)) * 100);
  const topLeaks = [...spots].sort((a, b) => b.evLossVsGtoBb - a.evLossVsGtoBb).slice(0, 3);

  return {
    opponentArchetype,
    spots,
    totalEvLossVsGtoBb,
    avgEvLossBb100,
    topLeaks,
    elapsedMs: Date.now() - t0,
  };
}
