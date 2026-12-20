import { computed, signal } from '@preact/signals';
import {
  createFlopSolverSession,
  createRiverSolverSession,
  createTurnSolverSession,
  encodeCard,
  evaluateSevenCodesUnchecked,
  expandHandClassesToComboMap,
  HOLDEM_DECK,
  inspectRiverNode,
  type RiverSubgameSpec,
  type SolvedNodeInspection,
  type SolverNodeLock,
  type TurnSubgameSpec,
} from '../../../engine';
import {
  createWasmRiverSolverSession,
  getCachedCfvLeafNet,
  getCachedWasmSolver,
  predictCfvLeaf,
} from '../../engine-api';
import type { SolverQuizActionOption } from '../solver/solverQuizStore';
import type { PlayableTableOpponentId } from './playableSolverTableStore';

export type FullHandStreet = 'flop' | 'turn' | 'river' | 'showdown';

export interface FullHandStreetRecord {
  readonly street: 'flop' | 'turn' | 'river';
  readonly board: readonly string[];
  readonly potBb: number;
  readonly chosenLabel: string;
  readonly bestActionLabel: string;
  readonly evLossBb: number;
  readonly isAligned: boolean;
  readonly villainResponse: string;
  readonly options: readonly SolverQuizActionOption[];
}

export interface FullHandState {
  readonly street: FullHandStreet;
  readonly heroCards: readonly [string, string];
  readonly heroHandClass: string;
  readonly villainCards: readonly [string, string];
  readonly board: readonly string[];
  readonly potBb: number;
  readonly stackBb: number;
  readonly options: readonly SolverQuizActionOption[];
  readonly bestActionLabel: string;
  readonly bestEvBb: number;
  readonly isCloseCall: boolean;
  readonly history: readonly FullHandStreetRecord[];
  readonly resultSummary: 'hero_won_fold' | 'hero_won_sd' | 'villain_won_sd' | 'tie_sd' | null;
}

const FULL_HAND_SEEDS = [
  {
    flop: ['Ks', 'Qd', '7c'] as readonly [string, string, string],
    oopClasses: ['KK', 'AQo', 'QJs', 'JJ', 'TT', '98s'],
    ipClasses: ['AA', 'KJs', 'AQo', 'TT', '87s'],
    potBb: 6,
    stackBb: 40,
  },
  {
    flop: ['As', '7d', '2c'] as readonly [string, string, string],
    oopClasses: ['AA', 'AKs', 'AQs', '77', 'QJs', '98s'],
    ipClasses: ['AJo', 'ATo', 'KJs', 'JJ', 'TT', '87s'],
    potBb: 6,
    stackBb: 45,
  },
  {
    flop: ['Js', 'Ts', '8d'] as readonly [string, string, string],
    oopClasses: ['JJ', 'Q9s', 'KJs', 'AJo', '76s'],
    ipClasses: ['AA', 'QJs', 'T9s', '98s', '65s'],
    potBb: 8,
    stackBb: 42,
  },
];

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function buildOppLock(nodeId: number, numActions: number, opp: PlayableTableOpponentId): SolverNodeLock | null {
  if (opp === 'gto' || numActions < 2) return null;
  const makeVec = (f: number, c: number, r: number) =>
    numActions === 2 ? [f, c + r] : [f, c, ...Array.from({ length: numActions - 2 }, () => r / (numActions - 2))];
  if (opp === 'realistic_rec') {
    return {
      nodeId,
      actionFrequencies: makeVec(0.35, 0.6, 0.05),
      bucketActionFrequencies: {
        strong: makeVec(0, 0.35, 0.65),
        medium: makeVec(0.12, 0.83, 0.05),
        weak: makeVec(0.92, 0.06, 0.02),
      },
    };
  }
  if (opp === 'calling_station') return { nodeId, actionFrequencies: makeVec(0.06, 0.88, 0.06) };
  if (opp === 'nit') return { nodeId, actionFrequencies: makeVec(0.82, 0.16, 0.02) };
  return { nodeId, actionFrequencies: makeVec(0.08, 0.25, 0.67) };
}

function solveStreetNode(
  board: readonly string[],
  potBb: number,
  stackBb: number,
  oopMap: Readonly<Record<string, number>>,
  ipMap: Readonly<Record<string, number>>,
  opponent: PlayableTableOpponentId,
): SolvedNodeInspection {
  const menu = { betPcts: [0.5, 1.0], raisePcts: [], raiseCap: 0, includeAllIn: true };
  if (board.length === 5) {
    const spec: RiverSubgameSpec = {
      spotId: `fh-river-${board.join('')}`,
      board: [board[0]!, board[1]!, board[2]!, board[3]!, board[4]!] as readonly [string, string, string, string, string],
      potBb,
      effectiveStackBb: stackBb,
      oopRangeByCombo: oopMap,
      ipRangeByCombo: ipMap,
      betMenu: menu,
    };
    const run = (s: typeof spec, iters: number) => {
      const wasm = getCachedWasmSolver();
      if (wasm) {
        const sess = createWasmRiverSolverSession(wasm, s, { alpha: 1.5, beta: 0, gamma: 2, iterations: iters });
        sess.stepIterations(iters);
        sess.computeExploitability();
        const internal = sess.getInternalState();
        sess.dispose();
        return internal;
      }
      const sess = createRiverSolverSession(s, { alpha: 1.5, beta: 0, gamma: 2, iterations: iters });
      sess.stepIterations(iters);
      sess.computeExploitability();
      return sess.getInternalState();
    };
    const base = run(spec, opponent === 'gto' ? 100 : 30);
    if (opponent === 'gto') return inspectRiverNode(base, 0);
    const root = inspectRiverNode(base, 0);
    const locks: SolverNodeLock[] = [];
    for (const a of root.actions) {
      if (a.isTerminal || a.kind === 'check') continue;
      const ch = inspectRiverNode(base, a.nextNodeId);
      const lk = buildOppLock(a.nextNodeId, ch.actions.length, opponent);
      if (lk) locks.push(lk);
    }
    return inspectRiverNode(run({ ...spec, nodeLocks: locks }, 100), 0);
  }

  if (board.length === 4) {
    // Turn: the real turn solver with the turn card on the board (sampled rivers keep it quick).
    const spec: TurnSubgameSpec = {
      spotId: `fh-turn-${board.join('')}`,
      turnBoard: [board[0]!, board[1]!, board[2]!, board[3]!],
      potBb,
      effectiveStackBb: stackBb,
      oopRangeByCombo: oopMap,
      ipRangeByCombo: ipMap,
      turnBetMenu: menu,
      riverBetMenu: menu,
      riverSamplingMode: 'stratified_fast',
      fastRiverTargetCount: 8,
    };
    const run = (s: TurnSubgameSpec, iters: number) => {
      const sess = createTurnSolverSession(s, { alpha: 1.5, beta: 0, gamma: 2, iterations: iters });
      sess.stepIterations(iters);
      return sess;
    };
    const base = run(spec, opponent === 'gto' ? 80 : 30);
    if (opponent === 'gto') return base.inspectNode(0);
    const root = base.inspectNode(0);
    const locks: SolverNodeLock[] = [];
    for (const a of root.actions) {
      if (a.isTerminal || a.kind === 'check') continue;
      const ch = base.inspectNode(a.nextNodeId);
      const lk = buildOppLock(a.nextNodeId, ch.actions.length, opponent);
      if (lk) locks.push(lk);
    }
    return run({ ...spec, nodeLocks: locks }, 80).inspectNode(0);
  }

  // Flop: depth-limited DCFR with the neural CFV leaf
  const cfv = getCachedCfvLeafNet();
  const leafEval = cfv ? (inp: Parameters<typeof predictCfvLeaf>[1]) => predictCfvLeaf(cfv, inp) : null;
  const flopBoard: readonly [string, string, string] = [board[0]!, board[1]!, board[2]!];
  const spec = {
    spotId: `fh-street-${board.join('')}`,
    flopBoard,
    potBb,
    effectiveStackBb: stackBb,
    oopRangeByCombo: oopMap,
    ipRangeByCombo: ipMap,
    flopBetMenu: menu,
  };
  const sess = createFlopSolverSession(spec, { alpha: 1.5, beta: 0, gamma: 2, iterations: 80 }, leafEval);
  sess.stepIterations(80);
  return inspectRiverNode(sess.getInternalState(), 0);
}

function extractHeroOptions(
  inspection: SolvedNodeInspection,
  heroCards: readonly [string, string],
): {
  options: SolverQuizActionOption[];
  bestActionLabel: string;
  bestEvBb: number;
  isCloseCall: boolean;
} {
  const allCombos = Object.values(inspection.combosByHandClass).flat();
  const combo =
    allCombos.find(
      (c) =>
        (c.cards[0] === heroCards[0] && c.cards[1] === heroCards[1]) ||
        (c.cards[0] === heroCards[1] && c.cards[1] === heroCards[0]),
    ) ?? allCombos[0]!;

  const options: SolverQuizActionOption[] = inspection.actions.map((act) => ({
    label: act.label,
    kind: act.kind,
    frequency: combo.actionFrequencies[act.label] ?? 0,
    evBb: combo.actionEvsBb ? (combo.actionEvsBb[act.label] ?? combo.evBb) : combo.evBb,
  }));

  let bestActionLabel = options[0]?.label ?? 'Check';
  let bestFreq = -1;
  let bestEvBb = Number.NEGATIVE_INFINITY;
  for (const o of options) {
    if (o.frequency > bestFreq) {
      bestFreq = o.frequency;
      bestActionLabel = o.label;
    }
    if (o.evBb !== null && o.evBb > bestEvBb) {
      bestEvBb = o.evBb;
    }
  }
  if (!Number.isFinite(bestEvBb)) bestEvBb = combo.evBb;
  return { options, bestActionLabel, bestEvBb, isCloseCall: combo.isCloseCall };
}

export function createFullHandSolverStore() {
  const seedSignal = signal<number>(1);
  const opponentSignal = signal<PlayableTableOpponentId>('gto');
  const stateSignal = signal<FullHandState | null>(null);
  let activeSeedIdx = 0;
  let remainingDeck: string[] = [];
  let oopMap: Record<string, number> = {};
  let ipMap: Record<string, number> = {};

  const totalEvLossBbSignal = computed(() => {
    const st = stateSignal.value;
    if (!st) return 0;
    return round2(st.history.reduce((acc, h) => acc + h.evLossBb, 0));
  });

  function dealNewHand(nextSeed = seedSignal.value + 1, opponent = opponentSignal.value) {
    seedSignal.value = nextSeed;
    opponentSignal.value = opponent;
    activeSeedIdx = Math.abs(nextSeed) % FULL_HAND_SEEDS.length;
    const cfg = FULL_HAND_SEEDS[activeSeedIdx]!;

    oopMap = expandHandClassesToComboMap(cfg.oopClasses);
    ipMap = expandHandClassesToComboMap(cfg.ipClasses);
    const flopInspection = solveStreetNode(cfg.flop, cfg.potBb, cfg.stackBb, oopMap, ipMap, opponent);

    const oopCombos = Object.values(flopInspection.combosByHandClass).flat();
    const heroCombo = oopCombos[Math.abs(nextSeed * 7) % oopCombos.length]!;
    const used = new Set<string>([...cfg.flop, heroCombo.cards[0], heroCombo.cards[1]]);

    // Pick a disjoint villain hand from IP range
    const ipBoardMap = expandHandClassesToComboMap(cfg.ipClasses);
    let villainCards: readonly [string, string] = ['Ah', 'Ad'];
    for (const id of Object.keys(ipBoardMap)) {
      const parts = id.split(':');
      const c0 = parts[1]!;
      const c1 = parts[2]!;
      if (!used.has(c0) && !used.has(c1)) {
        villainCards = [c0, c1];
        used.add(c0);
        used.add(c1);
        break;
      }
    }

    remainingDeck = HOLDEM_DECK.filter((c) => !used.has(c));
    const heroOpts = extractHeroOptions(flopInspection, heroCombo.cards);

    stateSignal.value = {
      street: 'flop',
      heroCards: heroCombo.cards,
      heroHandClass: heroCombo.handClass,
      villainCards,
      board: [...cfg.flop],
      potBb: cfg.potBb,
      stackBb: cfg.stackBb,
      options: heroOpts.options,
      bestActionLabel: heroOpts.bestActionLabel,
      bestEvBb: heroOpts.bestEvBb,
      isCloseCall: heroOpts.isCloseCall,
      history: [],
      resultSummary: null,
    };
  }

  function submitStreetAction(actionLabel: string) {
    const cur = stateSignal.value;
    if (!cur || cur.street === 'showdown') return;

    const opt = cur.options.find((o) => o.label === actionLabel);
    const chosenFreq = opt?.frequency ?? 0;
    const evLossBb =
      opt?.evBb !== null && opt?.evBb !== undefined
        ? Math.max(0, round2(cur.bestEvBb - opt.evBb))
        : 0;
    const isAligned =
      actionLabel === cur.bestActionLabel || chosenFreq >= 0.25 || evLossBb <= 0.15;

    // Determine bet size & opponent response
    let betAmt = 0;
    if (opt?.kind === 'bet' || opt?.kind === 'all_in') {
      const pctMatch = actionLabel.match(/(\d+)%/);
      if (opt.kind === 'all_in') {
        betAmt = cur.stackBb;
      } else if (pctMatch) {
        betAmt = Math.min(cur.stackBb, round2(cur.potBb * (Number(pctMatch[1]) / 100)));
      } else {
        betAmt = Math.min(cur.stackBb, round2(cur.potBb * 0.5));
      }
    }

    // Nit folds to large bets on turn/river when villain doesn't hold a top hand
    const villainFolds =
      betAmt > 0 && opponentSignal.value === 'nit' && cur.street === 'river';
    const villainResponse =
      betAmt === 0 ? 'Check' : villainFolds ? 'Fold' : 'Call';

    const record: FullHandStreetRecord = {
      street: cur.street,
      board: [...cur.board],
      potBb: cur.potBb,
      chosenLabel: actionLabel,
      bestActionLabel: cur.bestActionLabel,
      evLossBb,
      isAligned,
      villainResponse,
      options: cur.options,
    };

    const nextHistory = [...cur.history, record];
    const nextPot = round2(cur.potBb + (villainFolds ? betAmt : betAmt * 2));
    const nextStack = Math.max(0, round2(cur.stackBb - betAmt));

    if (villainFolds) {
      stateSignal.value = {
        ...cur,
        street: 'showdown',
        potBb: nextPot,
        stackBb: nextStack,
        history: nextHistory,
        resultSummary: 'hero_won_fold',
      };
      return;
    }

    if (cur.street === 'river' || nextStack <= 0.05) {
      // Run out remaining cards if all-in early
      const finalBoard = [...cur.board];
      let cursor = 0;
      while (finalBoard.length < 5 && cursor < remainingDeck.length) {
        const card = remainingDeck[cursor]!;
        cursor += 1;
        if (!finalBoard.includes(card)) finalBoard.push(card);
      }
      const bCodes = finalBoard.map(encodeCard);
      const heroScore = evaluateSevenCodesUnchecked(
        encodeCard(cur.heroCards[0]),
        encodeCard(cur.heroCards[1]),
        bCodes[0]!,
        bCodes[1]!,
        bCodes[2]!,
        bCodes[3]!,
        bCodes[4]!,
      );
      const villainScore = evaluateSevenCodesUnchecked(
        encodeCard(cur.villainCards[0]),
        encodeCard(cur.villainCards[1]),
        bCodes[0]!,
        bCodes[1]!,
        bCodes[2]!,
        bCodes[3]!,
        bCodes[4]!,
      );
      const resultSummary =
        heroScore > villainScore
          ? 'hero_won_sd'
          : heroScore < villainScore
            ? 'villain_won_sd'
            : 'tie_sd';
      stateSignal.value = {
        ...cur,
        street: 'showdown',
        board: finalBoard,
        potBb: nextPot,
        stackBb: nextStack,
        history: nextHistory,
        resultSummary,
      };
      return;
    }

    // Advance to next street (flop -> turn, turn -> river)
    const nextStreet: 'turn' | 'river' = cur.street === 'flop' ? 'turn' : 'river';
    const nextCardIdx = (Math.abs(seedSignal.value * 13 + nextHistory.length * 5)) % remainingDeck.length;
    const nextCard = remainingDeck.find((c, i) => i >= nextCardIdx && !cur.board.includes(c)) ?? remainingDeck.find((c) => !cur.board.includes(c))!;
    const nextBoard = [...cur.board, nextCard];

    const nextInspection = solveStreetNode(
      nextBoard,
      nextPot,
      nextStack,
      oopMap,
      ipMap,
      opponentSignal.value,
    );
    const nextOpts = extractHeroOptions(nextInspection, cur.heroCards);

    stateSignal.value = {
      ...cur,
      street: nextStreet,
      board: nextBoard,
      potBb: nextPot,
      stackBb: nextStack,
      options: nextOpts.options,
      bestActionLabel: nextOpts.bestActionLabel,
      bestEvBb: nextOpts.bestEvBb,
      isCloseCall: nextOpts.isCloseCall,
      history: nextHistory,
      resultSummary: null,
    };
  }

  function rewindLastStreet() {
    const cur = stateSignal.value;
    if (!cur || cur.history.length === 0) return;
    const prev = cur.history[cur.history.length - 1]!;
    const remainingHistory = cur.history.slice(0, -1);
    const prevInspection = solveStreetNode(
      prev.board,
      prev.potBb,
      cur.stackBb,
      oopMap,
      ipMap,
      opponentSignal.value,
    );
    const prevOpts = extractHeroOptions(prevInspection, cur.heroCards);
    stateSignal.value = {
      ...cur,
      street: prev.street,
      board: [...prev.board],
      potBb: prev.potBb,
      options: prevOpts.options,
      bestActionLabel: prevOpts.bestActionLabel,
      bestEvBb: prevOpts.bestEvBb,
      isCloseCall: prevOpts.isCloseCall,
      history: remainingHistory,
      resultSummary: null,
    };
  }

  return {
    seedSignal,
    opponentSignal,
    stateSignal,
    totalEvLossBbSignal,
    dealNewHand,
    submitStreetAction,
    rewindLastStreet,
  };
}

export type FullHandSolverStore = ReturnType<typeof createFullHandSolverStore>;

let sharedFullHandSolverStore: FullHandSolverStore | null = null;
export function getSharedFullHandSolverStore(): FullHandSolverStore {
  if (!sharedFullHandSolverStore) {
    sharedFullHandSolverStore = createFullHandSolverStore();
  }
  return sharedFullHandSolverStore;
}
