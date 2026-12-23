import { computed, signal } from '@preact/signals';
import {
  createRiverSolverSession,
  expandHandClassesToComboMap,
  inspectRiverNode,
  type RiverSubgameSpec,
  type SolvedNodeInspection,
  type SolverNodeLock,
} from '../../../engine';
import {
  createWasmRiverSolverSession,
  getCachedWasmSolver,
} from '../../engine-api';
import { buildNodeQuizHands, type SolverQuizHand } from '../solver/solverQuizStore';

export type PlayableTableOpponentId =
  | 'gto'
  | 'realistic_rec'
  | 'calling_station'
  | 'nit'
  | 'maniac';

export type PlayableTableCoachMode = 'live_coach' | 'play_blind';

export interface PlayableTableScenario {
  readonly id: string;
  readonly format: 'cash' | 'tourney';
  readonly labelKey: string;
  readonly board: readonly [string, string, string, string, string];
  readonly oopClasses: readonly string[];
  readonly ipClasses: readonly string[];
  readonly potBb: number;
  readonly stackBb: number;
  readonly bubbleFactor?: number;
}

/** What a river solve needs from a scenario. */
export type RiverScenarioSpot = Pick<
  PlayableTableScenario,
  'id' | 'board' | 'oopClasses' | 'ipClasses' | 'potBb' | 'stackBb'
>;

export interface PlayableTableAnswer {
  readonly handIndex: number;
  readonly hand: SolverQuizHand;
  readonly chosenLabel: string;
  readonly chosenFreq: number;
  readonly evLossBb: number;
  readonly isAligned: boolean;
}

export const PLAYABLE_TABLE_SCENARIOS: readonly PlayableTableScenario[] = [
  {
    id: 'cash_dry_k',
    format: 'cash',
    labelKey: 'training.solverTable.scenario.cashDryK',
    board: ['Ks', 'Qd', '7c', '2h', '4s'],
    oopClasses: ['KK', 'AQo', 'QJs', 'JJ', 'TT', '98s'],
    ipClasses: ['AA', 'KJs', 'AQo', 'TT', '87s'],
    potBb: 14,
    stackBb: 30,
  },
  {
    id: 'cash_paired_j',
    format: 'cash',
    labelKey: 'training.solverTable.scenario.cashPairedJ',
    board: ['Jc', 'Jd', '6s', '3h', '2c'],
    oopClasses: ['AA', 'AJ', 'KJs', 'QQ', '99', '87s'],
    ipClasses: ['KK', 'QJs', 'TT', '99', '76s'],
    potBb: 14,
    stackBb: 28,
  },
  {
    id: 'cash_flush_a',
    format: 'cash',
    labelKey: 'training.solverTable.scenario.cashFlushA',
    board: ['As', 'Ts', '9s', '5c', '2d'],
    oopClasses: ['KsQs', 'AA', 'AQo', 'KQo', 'JJ', '87s'],
    ipClasses: ['QsJs', 'KK', 'AJo', 'TT', '65s'],
    potBb: 18,
    stackBb: 36,
  },
  {
    id: 'tourney_20bb_bba',
    format: 'tourney',
    labelKey: 'training.solverTable.scenario.tourney20bb',
    board: ['Ah', 'Kc', '7d', '3s', '9h'],
    oopClasses: ['AA', 'AKs', 'AQs', 'KQs', 'QQ', 'QJs'],
    ipClasses: ['KK', 'AJo', 'KJs', 'JJ', 'TT', 'T9s'],
    potBb: 9.5,
    stackBb: 20,
    bubbleFactor: 1.25,
  },
  {
    id: 'tourney_bubble_icm',
    format: 'tourney',
    labelKey: 'training.solverTable.scenario.tourneyBubble',
    board: ['Qd', 'Js', '8c', '4h', '2s'],
    oopClasses: ['QQ', 'AQo', 'KQo', 'JTs', 'TT', '98s'],
    ipClasses: ['AA', 'KK', 'QJs', 'AJo', '99', '76s'],
    potBb: 8.5,
    stackBb: 15,
    bubbleFactor: 1.65,
  },
];

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function buildOpponentNodeLock(
  facingNodeId: number,
  numActions: number,
  opponent: PlayableTableOpponentId,
): SolverNodeLock | null {
  if (opponent === 'gto' || numActions < 2) return null;
  const makeVec = (foldW: number, callW: number, raiseW: number): number[] => {
    if (numActions === 2) return [foldW, callW + raiseW];
    const extra = numActions - 2;
    return [foldW, callW, ...Array.from({ length: extra }, () => raiseW / extra)];
  };

  if (opponent === 'realistic_rec') {
    return {
      nodeId: facingNodeId,
      actionFrequencies: makeVec(0.35, 0.6, 0.05),
      bucketActionFrequencies: {
        strong: makeVec(0.0, 0.35, 0.65),
        medium: makeVec(0.12, 0.83, 0.05),
        weak: makeVec(0.92, 0.06, 0.02),
      },
    };
  }
  if (opponent === 'calling_station') {
    return { nodeId: facingNodeId, actionFrequencies: makeVec(0.06, 0.88, 0.06) };
  }
  if (opponent === 'nit') {
    return { nodeId: facingNodeId, actionFrequencies: makeVec(0.82, 0.16, 0.02) };
  }
  // maniac
  return { nodeId: facingNodeId, actionFrequencies: makeVec(0.08, 0.25, 0.67) };
}

export function solveScenarioInspection(
  scenario: RiverScenarioSpot,
  opponent: PlayableTableOpponentId,
): SolvedNodeInspection {
  const oopMap = expandHandClassesToComboMap(scenario.oopClasses);
  const ipMap = expandHandClassesToComboMap(scenario.ipClasses);
  const baseSpec: RiverSubgameSpec = {
    spotId: `playable-${scenario.id}-${opponent}`,
    board: scenario.board,
    potBb: scenario.potBb,
    effectiveStackBb: scenario.stackBb,
    oopRangeByCombo: oopMap,
    ipRangeByCombo: ipMap,
    betMenu: { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true },
  };

  const runSession = (spec: RiverSubgameSpec, iterations: number) => {
    const params = { alpha: 1.5, beta: 0, gamma: 2, iterations };
    const wasm = getCachedWasmSolver();
    if (wasm) {
      const sess = createWasmRiverSolverSession(wasm, spec, params);
      sess.stepIterations(iterations);
      sess.computeExploitability();
      const internal = sess.getInternalState();
      sess.dispose();
      return internal;
    }
    const sess = createRiverSolverSession(spec, params);
    sess.stepIterations(iterations);
    sess.computeExploitability();
    return sess.getInternalState();
  };

  const baseInternal = runSession(baseSpec, opponent === 'gto' ? 140 : 40);
  if (opponent === 'gto') {
    return inspectRiverNode(baseInternal, 0);
  }

  const root = inspectRiverNode(baseInternal, 0);
  const locks: SolverNodeLock[] = [];
  for (const act of root.actions) {
    if (act.isTerminal || act.kind === 'check') continue;
    const child = inspectRiverNode(baseInternal, act.nextNodeId);
    const lock = buildOpponentNodeLock(act.nextNodeId, child.actions.length, opponent);
    if (lock) locks.push(lock);
  }

  const lockedInternal = runSession({ ...baseSpec, nodeLocks: locks }, 140);
  return inspectRiverNode(lockedInternal, 0);
}

export function createPlayableSolverTableStore() {
  const scenarioIdSignal = signal<string>(PLAYABLE_TABLE_SCENARIOS[0]!.id);
  const opponentSignal = signal<PlayableTableOpponentId>('gto');
  const coachModeSignal = signal<PlayableTableCoachMode>('live_coach');
  const seedSignal = signal<number>(1);
  const handsSignal = signal<readonly SolverQuizHand[]>([]);
  const currentIndexSignal = signal<number>(0);
  const answersSignal = signal<readonly PlayableTableAnswer[]>([]);
  const customInspectionSignal = signal<{
    readonly inspection: SolvedNodeInspection;
    readonly board: readonly string[];
    readonly potBb: number;
    readonly stackBb: number;
    readonly label: string;
  } | null>(null);

  const activeScenarioSignal = computed(
    () => PLAYABLE_TABLE_SCENARIOS.find((s) => s.id === scenarioIdSignal.value) ?? PLAYABLE_TABLE_SCENARIOS[0]!,
  );
  const currentHandSignal = computed(() => handsSignal.value[currentIndexSignal.value] ?? null);
  const currentAnswerSignal = computed(
    () => answersSignal.value.find((a) => a.handIndex === currentIndexSignal.value) ?? null,
  );
  const isCompleteSignal = computed(
    () => handsSignal.value.length > 0 && answersSignal.value.length >= handsSignal.value.length,
  );
  const alignedCountSignal = computed(
    () => answersSignal.value.filter((a) => a.isAligned).length,
  );
  const totalEvLossBbSignal = computed(() =>
    round2(answersSignal.value.reduce((acc, a) => acc + a.evLossBb, 0)),
  );
  const biggestMistakeSignal = computed<PlayableTableAnswer | null>(() => {
    if (answersSignal.value.length === 0) return null;
    return [...answersSignal.value].sort((a, b) => b.evLossBb - a.evLossBb)[0] ?? null;
  });

  function dealSession(nextSeed = seedSignal.value) {
    seedSignal.value = nextSeed;
    const custom = customInspectionSignal.value;
    if (custom) {
      handsSignal.value = buildNodeQuizHands({
        inspection: custom.inspection,
        board: custom.board,
        potBb: custom.potBb,
        stackBb: custom.stackBb,
        lineSummary: custom.label,
        seed: nextSeed,
        count: 5,
      });
    } else {
      const scenario = activeScenarioSignal.value;
      const inspection = solveScenarioInspection(scenario, opponentSignal.value);
      handsSignal.value = buildNodeQuizHands({
        inspection,
        board: scenario.board,
        potBb: scenario.potBb,
        stackBb: scenario.stackBb,
        lineSummary: scenario.format === 'tourney' ? `MTT ${scenario.stackBb} bb` : `Cash ${scenario.stackBb} bb`,
        seed: nextSeed,
        count: 5,
      });
    }
    currentIndexSignal.value = 0;
    answersSignal.value = [];
  }

  function selectScenario(id: string) {
    customInspectionSignal.value = null;
    scenarioIdSignal.value = id;
    dealSession(seedSignal.value + 1);
  }

  function selectOpponent(opp: PlayableTableOpponentId) {
    customInspectionSignal.value = null;
    opponentSignal.value = opp;
    dealSession(seedSignal.value + 1);
  }

  function loadCustomNode(input: {
    readonly inspection: SolvedNodeInspection;
    readonly board: readonly string[];
    readonly potBb: number;
    readonly stackBb: number;
    readonly label: string;
  }) {
    customInspectionSignal.value = input;
    dealSession(seedSignal.value + 1);
  }

  function submitAction(actionLabel: string) {
    const hand = currentHandSignal.value;
    if (!hand) return;
    if (answersSignal.value.some((a) => a.handIndex === hand.index)) return;
    const opt = hand.options.find((o) => o.label === actionLabel);
    const chosenFreq = opt?.frequency ?? 0;
    const evLossBb =
      hand.bestEvBb !== null && opt?.evBb !== null && opt?.evBb !== undefined
        ? Math.max(0, round2(hand.bestEvBb - opt.evBb))
        : 0;
    const isAligned =
      actionLabel === hand.bestActionLabel || chosenFreq >= 0.25 || evLossBb <= 0.15;

    answersSignal.value = [
      ...answersSignal.value,
      {
        handIndex: hand.index,
        hand,
        chosenLabel: actionLabel,
        chosenFreq,
        evLossBb,
        isAligned,
      },
    ];

    if (coachModeSignal.value === 'play_blind' && currentIndexSignal.value < handsSignal.value.length - 1) {
      currentIndexSignal.value += 1;
    }
  }

  function rewindCurrentHand() {
    const idx = currentIndexSignal.value;
    answersSignal.value = answersSignal.value.filter((a) => a.handIndex !== idx);
  }

  function nextHand() {
    if (currentIndexSignal.value < handsSignal.value.length - 1) {
      currentIndexSignal.value += 1;
    }
  }

  function newRun() {
    if (!customInspectionSignal.value && PLAYABLE_TABLE_SCENARIOS.length > 1) {
      const curIdx = PLAYABLE_TABLE_SCENARIOS.findIndex((s) => s.id === scenarioIdSignal.value);
      const nextScenario = PLAYABLE_TABLE_SCENARIOS[(curIdx + 1) % PLAYABLE_TABLE_SCENARIOS.length]!;
      scenarioIdSignal.value = nextScenario.id;
    }
    dealSession(seedSignal.value + 1);
  }

  return {
    scenarioIdSignal,
    opponentSignal,
    coachModeSignal,
    seedSignal,
    handsSignal,
    currentIndexSignal,
    answersSignal,
    customInspectionSignal,
    activeScenarioSignal,
    currentHandSignal,
    currentAnswerSignal,
    isCompleteSignal,
    alignedCountSignal,
    totalEvLossBbSignal,
    biggestMistakeSignal,
    dealSession,
    selectScenario,
    selectOpponent,
    loadCustomNode,
    submitAction,
    rewindCurrentHand,
    nextHand,
    newRun,
  };
}

export type PlayableSolverTableStore = ReturnType<typeof createPlayableSolverTableStore>;

let sharedPlayableSolverTableStore: PlayableSolverTableStore | null = null;

export function getSharedPlayableSolverTableStore(): PlayableSolverTableStore {
  if (!sharedPlayableSolverTableStore) {
    sharedPlayableSolverTableStore = createPlayableSolverTableStore();
  }
  return sharedPlayableSolverTableStore;
}
