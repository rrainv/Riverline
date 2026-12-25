import { batch, computed, effect, signal } from '@preact/signals';
import {
  computeRangeAdvantageBreakdown,
  computeTurnRunoutHeatmap,
  evaluateSingleSizeSimplification,
  type RangeAdvantageBreakdown,
  type RiverSubgameSpec,
  type RunoutHeatmapReport,
  type SingleSizeSimplificationReport,
} from '../../../engine';
import { desktopNoteSolveFinished, isTauriDesktop } from '../desktop/desktopBridge';
import { readResume, writeResume } from '../desktop/resume';
import { ensureFlopModelLoaded } from '../desktop/flopModel';
import { classifyComboAgainstBoard } from '../equity/rangeBreakdown';
import { activeGameSettingsSignal } from '../gameSettings';
import type {
  PreflopPoolStyle,
  RiverBetMenu,
  SolvedNodeInspection,
  SolvedRootActionSummary,
  SolverClient,
  SolverHandBucketId,
  SolverNodeLock,
  TurnRiverRunoutImpact,
} from '../../engine-api';
import {
  FLOP_BASELINE_ITERATIONS,
  getSharedEngineClient,
  getSharedSolverClient,
  GOLDEN_V2_BET_MENU,
  GOLDEN_V2_FLOP_MENU,
  HOLDEM_COMBOS,
  HOLDEM_DECK,
  RIVER_STOP,
  TURN_STOP,
} from '../../engine-api';
import {
  solveRiverThreeNative,
  type RiverThreeNodeStrategy,
  type RiverThreeSolveResult,
} from '../../engine-api/river-three';
import { parsePlayerHandInput } from '../shorthand';
import { loc } from '../../i18n';
import { allowKeptSolve, describeKeptSolve, type KeptQuestion, type KeptSolve } from './keptSolves';
import { isValidBoard } from './spotCode';

export type SolverBetMenuPresetId = 'lean' | 'standard' | 'rich';
export type SolverMatrixFilterId = 'all' | 'bet_raise' | 'check_call' | 'fold' | 'close_calls';
export type SolverMatrixViewModeId = 'mix' | 'diff_vs_gto';
export type SolverLockBucketScopeId = 'all' | SolverHandBucketId;
export type SolverExploitPresetId =
  | 'gto'
  | 'realistic_rec'
  | 'calling_station'
  | 'nit'
  | 'maniac'
  | 'under_bluffs'
  | 'never_raises';

export interface ExternalSolverSpotInput {
  readonly sourceRoomLabel: string;
  readonly board: readonly string[];
  readonly deadCards?: readonly string[];
  readonly oopRangeText: string;
  readonly ipRangeText: string;
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly summaryLine: string;
  /** A spot from Review: solve it without rake and with the bet sizes Review's verdict came from. */
  readonly asReviewed?: boolean;
}

export interface SolverPendingConfirmation {
  readonly sourceRoomLabel: string;
  readonly summaryLine: string;
}

export interface SolverProgressReadout {
  readonly iteration: number;
  readonly maxIterations: number;
  readonly elapsedMs: number;
  readonly exploitabilityPctPot: number | null;
  readonly secondsLeft?: number | null;
}

export interface SolverEvSummary {
  readonly oopEvBb: number;
  readonly ipEvBb: number;
  readonly exploitabilityPctPot: number | null;
  readonly abstractionLabel: string;
  readonly outsideTraining?: boolean;
  readonly riverCardsEvaluated?: number;
  readonly rawRiverCount?: number;
  readonly compressedRiverCount?: number;
  readonly turnRootActions?: readonly SolvedRootActionSummary[];
  readonly riverRunouts?: readonly TurnRiverRunoutImpact[];
}

export interface SolverNodePathStep {
  readonly nodeId: number;
  readonly label: string;
}

const NEURAL_FLOP_MENU_LABEL = '33% / 75% / 125% / All-in';

/** The browser's own solver is slow, so it stops sooner. The desktop solves as far as Review does. */
const BROWSER_STOP = {
  river: { params: { iterations: 280 }, targetExploitabilityPct: 0.3 },
  turnFast: { params: { iterations: 60 }, targetExploitabilityPct: 0.6 },
  turnExact: { params: { iterations: 80 }, targetExploitabilityPct: 0.6 },
} as const;

const BET_MENUS: Readonly<Record<SolverBetMenuPresetId, { readonly menu: RiverBetMenu; readonly label: string }>> = {
  lean: {
    menu: { betPcts: [0.5, 1.0], raisePcts: [0.75], raiseCap: 1, includeAllIn: true },
    label: '50% / 100% / All-in',
  },
  // The sizes the flop network learned and Review solves with.
  standard: {
    menu: GOLDEN_V2_BET_MENU,
    label: '33% / 75% / 125% / All-in',
  },
  rich: {
    menu: { betPcts: [0.33, 0.5, 0.75, 1.0, 1.5], raisePcts: [0.5, 1.0], raiseCap: 2, includeAllIn: true },
    label: '33% / 50% / 75% / 100% / 150% / All-in',
  },
};

function parseRangeToComboWeights(rawInput: string, blockedCards: ReadonlySet<string>): Record<string, number> {
  const parsed = parsePlayerHandInput(rawInput, {
    engine: getSharedEngineClient(),
    deadCards: [...blockedCards],
  });
  if (!parsed.ok) return {};
  const out: Record<string, number> = {};
  if (parsed.kind === 'exact') {
    if (parsed.cards) {
      const sorted = [...parsed.cards].sort((a, b) => HOLDEM_DECK.indexOf(a) - HOLDEM_DECK.indexOf(b));
      out[`holdem-combo/v1:${sorted[0]}:${sorted[1]}`] = 1;
    }
    return out;
  }
  if (parsed.kind === 'any') {
    for (const c of HOLDEM_COMBOS) {
      if (blockedCards.has(c.cards[0]) || blockedCards.has(c.cards[1])) continue;
      out[c.id] = 1;
    }
    return out;
  }
  for (const entry of parsed.weightedRange.entries) {
    if ('weight' in entry && entry.weight > 0) out[entry.comboId] = entry.weight;
  }
  return out;
}

function boardErrorText(street: 'flop' | 'turn' | 'river'): string {
  if (street === 'flop') {
    return loc('The flop needs 3 different cards.', 'Для флопа нужны 3 разные карты.', 'לפלופ צריך 3 קלפים שונים.');
  }
  if (street === 'turn') {
    return loc('The turn needs 4 different cards.', 'Для тёрна нужны 4 разные карты.', 'לטרן צריך 4 קלפים שונים.');
  }
  return loc('The river needs 5 different cards.', 'Для ривера нужны 5 разных карт.', 'לריבר צריך 5 קלפים שונים.');
}

export function createSolverStore(client: SolverClient = getSharedSolverClient()) {
  const streetSignal = signal<'flop' | 'turn' | 'river'>('river');
  const boardSignal = signal<readonly string[]>(['Ks', 'Qd', '7c', '2h', '4s']);
  const deadCardsSignal = signal<readonly string[]>([]);
  const oopRangeTextSignal = signal<string>('KQo, KJs, QJs, QTs, JTs, 99, 88, 77, AQo, A7s, 76s, 65s');
  const ipRangeTextSignal = signal<string>('AA, KK, AKs, KQs, KTs, QJs, 77, 22, AQs, A5s, T9s, 98s, 65s');
  const riverPlayersSignal = signal<2 | 3>(2);
  const thirdRangeTextSignal = signal<string>('AA, KK, QQ, JJ, AKs, AQs, KQs, QJs, JTs, 98s');
  const riverThreeResultSignal = signal<RiverThreeSolveResult | null>(null);
  const riverThreeNodeIdSignal = signal<number>(0);
  const riverThreeStrategySignal = signal<RiverThreeNodeStrategy | null>(null);
  const potBbSignal = signal<number>(18);
  const effectiveStackBbSignal = signal<number>(40);
  const rakePctSignal = signal<number>(activeGameSettingsSignal.value.rakePct);
  const rakeCapBbSignal = signal<number>(activeGameSettingsSignal.value.rakeCapBb);
  const oopBubbleFactorSignal = signal<number>(1.0);
  const ipBubbleFactorSignal = signal<number>(1.0);
  const betMenuPresetSignal = signal<SolverBetMenuPresetId>('lean');
  const turnAccuracySignal = signal<'fast' | 'exact'>(isTauriDesktop() ? 'exact' : 'fast');
  const poolStyleSignal = signal<PreflopPoolStyle>(activeGameSettingsSignal.value.poolStyle);

  const pendingConfirmationSignal = signal<SolverPendingConfirmation | null>(null);
  const statusSignal = signal<'idle' | 'running' | 'solved' | 'cancelled' | 'error'>('idle');
  const errorMessageSignal = signal<string | null>(null);
  const progressSignal = signal<SolverProgressReadout | null>(null);
  const evSummarySignal = signal<SolverEvSummary | null>(null);

  const nodePathSignal = signal<readonly SolverNodePathStep[]>([{ nodeId: 0, label: 'Root (OOP)' }]);
  const activeInspectionSignal = signal<SolvedNodeInspection | null>(null);
  const selectedHandClassSignal = signal<string | null>(null);
  const matrixFilterSignal = signal<SolverMatrixFilterId>('all');
  const matrixViewModeSignal = signal<SolverMatrixViewModeId>('mix');
  const lockBucketScopeSignal = signal<SolverLockBucketScopeId>('all');
  const nodeLocksSignal = signal<readonly SolverNodeLock[]>([]);
  const exploitPresetSignal = signal<SolverExploitPresetId>('gto');
  /** The desktop's native river and turn solvers support locked hands; the flop network does not. */
  const locksApplySignal = computed(() => !isTauriDesktop() || streetSignal.value !== 'flop');
  const baselineGtoEvSignal = signal<{ readonly oopEvBb: number; readonly ipEvBb: number } | null>(null);
  const baselineGtoInspectionsSignal = signal<Readonly<Record<number, SolvedNodeInspection>>>({});
  const rangeAdvantageSignal = signal<RangeAdvantageBreakdown | null>(null);
  const runoutHeatmapSignal = signal<RunoutHeatmapReport | null>(null);
  const simplifyReportSignal = signal<SingleSizeSimplificationReport | null>(null);
  const simplifyRunningSignal = signal(false);
  let lastRiverSpec: RiverSubgameSpec | null = null;
  let conditionedRiverOverride: {
    readonly riverCard: string;
    readonly oopMap: Readonly<Record<string, number>>;
    readonly ipMap: Readonly<Record<string, number>>;
    readonly lineSummary: string;
  } | null = null;
  let activeSolveSeq = 0;
  let shownSolveId: number | undefined;

  /** Everything that defines the spot. An answer belongs to one value of this. */
  const spotKeySignal = computed(() =>
    JSON.stringify([
      streetSignal.value,
      boardSignal.value,
      [...deadCardsSignal.value].sort(),
      oopRangeTextSignal.value.trim(),
      ipRangeTextSignal.value.trim(),
      riverPlayersSignal.value,
      riverPlayersSignal.value === 3 ? thirdRangeTextSignal.value.trim() : '',
      potBbSignal.value,
      effectiveStackBbSignal.value,
      rakePctSignal.value,
      rakeCapBbSignal.value,
      oopBubbleFactorSignal.value,
      ipBubbleFactorSignal.value,
      betMenuPresetSignal.value,
      streetSignal.value === 'turn' ? turnAccuracySignal.value : null,
    ]),
  );

  /** Forgets the last answer and stops one on its way. Locks go too: they name decisions of its tree. */
  function dropAnswer() {
    activeSolveSeq += 1;
    if (statusSignal.peek() === 'running') client.cancel();
    batch(() => {
      statusSignal.value = 'idle';
      errorMessageSignal.value = null;
      progressSignal.value = null;
      evSummarySignal.value = null;
      nodePathSignal.value = [{ nodeId: 0, label: 'Root (OOP)' }];
      activeInspectionSignal.value = null;
      selectedHandClassSignal.value = null;
      nodeLocksSignal.value = [];
      exploitPresetSignal.value = 'gto';
      matrixViewModeSignal.value = 'mix';
      lockBucketScopeSignal.value = 'all';
      baselineGtoEvSignal.value = null;
      baselineGtoInspectionsSignal.value = {};
      rangeAdvantageSignal.value = null;
      simplifyReportSignal.value = null;
      simplifyRunningSignal.value = false;
      lastRiverSpec = null;
    });
  }

  let shownSpotKey = spotKeySignal.peek();
  effect(() => {
    if (spotKeySignal.value === shownSpotKey) return;
    shownSpotKey = spotKeySignal.value;
    dropAnswer();
  });

  type RangeHitSummary = {
    readonly oop: { readonly twoPairPlusPct: number; readonly onePairPct: number; readonly drawsPct: number };
    readonly ip: { readonly twoPairPlusPct: number; readonly onePairPct: number; readonly drawsPct: number };
  };
  let cachedRangeHitKey: string | null = null;
  let cachedRangeHitValue: RangeHitSummary | null = null;

  function setBoardCard(slotIndex: number, card: string | null) {
    const next = [...boardSignal.value];
    if (card === null) {
      next.splice(slotIndex, 1);
    } else {
      while (next.length <= slotIndex) next.push('2c');
      next[slotIndex] = card;
    }
    const maxLen = streetSignal.value === 'flop' ? 3 : streetSignal.value === 'turn' ? 4 : 5;
    boardSignal.value = next.slice(0, maxLen);
  }

  function addDeadCard(card: string) {
    if (boardSignal.value.includes(card) || deadCardsSignal.value.includes(card)) return;
    deadCardsSignal.value = [...deadCardsSignal.value, card];
  }

  function syncFromGameSettings() {
    const gs = activeGameSettingsSignal.value;
    rakePctSignal.value = gs.rakePct;
    rakeCapBbSignal.value = gs.rakeCapBb;
    poolStyleSignal.value = gs.poolStyle;
  }

  function removeDeadCard(card: string) {
    deadCardsSignal.value = deadCardsSignal.value.filter((c) => c !== card);
  }

  function loadExternalSpot(input: ExternalSolverSpotInput) {
    const cleanBoard = input.board.slice(0, 5);
    batch(() => {
      streetSignal.value =
        cleanBoard.length === 3 ? 'flop' : cleanBoard.length === 4 ? 'turn' : 'river';
      boardSignal.value = cleanBoard;
      deadCardsSignal.value = (input.deadCards ?? []).filter((c) => !cleanBoard.includes(c));
      oopRangeTextSignal.value = input.oopRangeText;
      ipRangeTextSignal.value = input.ipRangeText;
      potBbSignal.value = Math.max(1, Math.round(input.potBb * 2) / 2);
      effectiveStackBbSignal.value = Math.max(1, Math.round(input.effectiveStackBb * 2) / 2);
      const rules = activeGameSettingsSignal.value;
      rakePctSignal.value = input.asReviewed ? 0 : rules.rakePct;
      rakeCapBbSignal.value = input.asReviewed ? 0 : rules.rakeCapBb;
      if (input.asReviewed) betMenuPresetSignal.value = 'standard';
      pendingConfirmationSignal.value = {
        sourceRoomLabel: input.sourceRoomLabel,
        summaryLine: input.summaryLine,
      };
    });
    dropAnswer();
  }

  function dismissConfirmation() {
    pendingConfirmationSignal.value = null;
  }

  /** What is asked now, so that a kept solve can be loaded again. */
  function currentQuestion(): KeptQuestion {
    return {
      street: streetSignal.value,
      board: boardSignal.value,
      deadCards: deadCardsSignal.value,
      potBb: potBbSignal.value,
      effectiveStackBb: effectiveStackBbSignal.value,
      oopRange: oopRangeTextSignal.value,
      ipRange: ipRangeTextSignal.value,
      rakePct: rakePctSignal.value,
      rakeCapBb: rakeCapBbSignal.value,
      betMenu: betMenuPresetSignal.value,
      nodeLocks: nodeLocksSignal.value,
    };
  }

  /** Loads a kept spot and shows its answer: from its file, or solved again when only the question is left. */
  async function openKeptSolve(kept: KeptSolve) {
    const q = kept.question;
    streetSignal.value = q.street;
    boardSignal.value = q.board;
    deadCardsSignal.value = q.deadCards;
    potBbSignal.value = q.potBb;
    effectiveStackBbSignal.value = q.effectiveStackBb;
    oopRangeTextSignal.value = q.oopRange;
    ipRangeTextSignal.value = q.ipRange;
    rakePctSignal.value = q.rakePct;
    rakeCapBbSignal.value = q.rakeCapBb;
    betMenuPresetSignal.value = q.betMenu;
    nodeLocksSignal.value = q.nodeLocks as readonly SolverNodeLock[];
    turnAccuracySignal.value = 'exact';
    conditionedRiverOverride = null;
    await allowKeptSolve(kept.id);
    await confirmAndSolve();
  }

  async function confirmAndSolve() {
    pendingConfirmationSignal.value = null;
    const board = boardSignal.value;
    const dead = deadCardsSignal.value;
    if (!isValidBoard(board, streetSignal.value)) {
      statusSignal.value = 'error';
      errorMessageSignal.value = boardErrorText(streetSignal.value);
      return;
    }
    const blocked = new Set([...board, ...dead]);
    const useConditionedOverride =
      streetSignal.value === 'river' &&
      conditionedRiverOverride !== null &&
      board.length === 5 &&
      board[4] === conditionedRiverOverride.riverCard;
    const activeConditionedLine = useConditionedOverride
      ? conditionedRiverOverride!.lineSummary
      : null;
    const oopMap = useConditionedOverride
      ? conditionedRiverOverride!.oopMap
      : parseRangeToComboWeights(oopRangeTextSignal.value, blocked);
    const ipMap = useConditionedOverride
      ? conditionedRiverOverride!.ipMap
      : parseRangeToComboWeights(ipRangeTextSignal.value, blocked);
    conditionedRiverOverride = null;

    if (Object.keys(oopMap).length === 0 || Object.keys(ipMap).length === 0) {
      statusSignal.value = 'error';
      errorMessageSignal.value = loc(
        'Enter a valid range for both players.',
        'Введите корректный диапазон для обоих игроков.',
        'הזינו טווח תקין לשני השחקנים.',
      );
      return;
    }

    // A kept solve can carry locks its solver never applied.
    if (!locksApplySignal.value && nodeLocksSignal.value.length > 0) {
      nodeLocksSignal.value = [];
      exploitPresetSignal.value = 'gto';
    }
    const question = currentQuestion();
    const menuCfg = BET_MENUS[betMenuPresetSignal.value];
    let native = isTauriDesktop();
    const startedAt = Date.now();
    const mySeq = ++activeSolveSeq;
    statusSignal.value = 'running';
    errorMessageSignal.value = null;
    progressSignal.value = { iteration: 0, maxIterations: 0, elapsedMs: 0, exploitabilityPctPot: null };
    nodePathSignal.value = [{ nodeId: 0, label: 'Root (OOP)' }];
    selectedHandClassSignal.value = null;
    riverThreeResultSignal.value = null;
    riverThreeNodeIdSignal.value = 0;
    riverThreeStrategySignal.value = null;

    try {
      if (streetSignal.value === 'river' && riverPlayersSignal.value === 3) {
        if (board.length !== 5) {
          statusSignal.value = 'error';
          errorMessageSignal.value = boardErrorText('river');
          return;
        }
        if (!isTauriDesktop()) {
          statusSignal.value = 'error';
          errorMessageSignal.value = loc(
            '3-player exact river solving requires Riverline Desktop.',
            'Точный расчёт ривера на 3 игроков доступен только в десктопной версии Riverline.',
            'פתרון ריבר מדויק ל-3 שחקנים דורש את גרסת שולחן העבודה של Riverline.',
          );
          return;
        }
        const midMap = parseRangeToComboWeights(thirdRangeTextSignal.value, blocked);
        if (Object.keys(midMap).length === 0) {
          statusSignal.value = 'error';
          errorMessageSignal.value = loc(
            'Enter a valid range for all three players.',
            'Введите корректные диапазоны для всех трёх игроков.',
            'הזינו טווח תקין לכל שלושת השחקנים.',
          );
          return;
        }
        const stack = effectiveStackBbSignal.value;
        const res3 = await solveRiverThreeNative({
          board: [board[0]!, board[1]!, board[2]!, board[3]!, board[4]!],
          potBb: potBbSignal.value,
          stacksBb: [stack, stack, stack],
          ranges: [oopMap, midMap, ipMap],
          rakePct: rakePctSignal.value / 100,
          rakeCapBb: rakeCapBbSignal.value,
          bets: menuCfg.menu.betPcts,
          raises: menuCfg.menu.raisePcts,
          raiseCap: menuCfg.menu.raiseCap,
          allIn: menuCfg.menu.includeAllIn,
        });
        if (mySeq !== activeSolveSeq) return;
        activeInspectionSignal.value = null;
        rangeAdvantageSignal.value = null;
        runoutHeatmapSignal.value = null;
        simplifyReportSignal.value = null;
        riverThreeResultSignal.value = res3;
        riverThreeNodeIdSignal.value = 0;
        riverThreeStrategySignal.value = res3.rootStrategy;
        statusSignal.value = res3.stopReason === 'cancelled' ? 'cancelled' : 'solved';
        progressSignal.value = {
          iteration: res3.passes,
          maxIterations: res3.passes,
          elapsedMs: res3.elapsedMs,
          exploitabilityPctPot: res3.worstGainPctPot,
        };
        evSummarySignal.value = {
          oopEvBb: res3.valuesBb[0],
          ipEvBb: res3.valuesBb[2],
          exploitabilityPctPot: res3.worstGainPctPot,
          abstractionLabel: `${loc('3-player river', 'Ривер на 3 игроков', 'ריבר ל-3 שחקנים')} · ${menuCfg.label}`,
        };
        if (statusSignal.value === 'solved') desktopNoteSolveFinished(startedAt);
        return;
      }
      if (streetSignal.value === 'flop') {
        if (board.length !== 3) {
          statusSignal.value = 'error';
          errorMessageSignal.value = boardErrorText('flop');
          return;
        }
        // The network answers for its own bet menu and without locked hands; anything else is the rough one.
        const neural =
          isTauriDesktop() && nodeLocksSignal.value.length === 0 && (await ensureFlopModelLoaded()) === 'ready';
        if (mySeq !== activeSolveSeq) return;
        native = neural;
        const flopIters = neural ? FLOP_BASELINE_ITERATIONS : 120;
        progressSignal.value = { iteration: 0, maxIterations: flopIters, elapsedMs: 0, exploitabilityPctPot: null };
        const res = await client.startFlopSolve(
          {
            spotId: `custom-flop-${Date.now()}`,
            flopBoard: [board[0]!, board[1]!, board[2]!],
            deadCards: dead,
            potBb: potBbSignal.value,
            effectiveStackBb: effectiveStackBbSignal.value,
            rakePct: rakePctSignal.value / 100,
            rakeCapBb: rakeCapBbSignal.value,
            oopRangeByCombo: oopMap,
            ipRangeByCombo: ipMap,
            flopBetMenu: neural ? GOLDEN_V2_FLOP_MENU : menuCfg.menu,
            nodeLocks: nodeLocksSignal.value,
          },
          {
            params: { iterations: flopIters },
            targetExploitabilityPct: 0.5,
            onProgress(p) {
              if (mySeq !== activeSolveSeq) return;
              progressSignal.value = {
                iteration: p.iteration,
                maxIterations: p.maxIterations,
                elapsedMs: p.elapsedMs,
                exploitabilityPctPot: p.exploitabilityPctPot,
                secondsLeft: p.secondsLeft,
              };
              if (p.rootInspection) activeInspectionSignal.value = p.rootInspection;
            },
          },
        );
        if (mySeq !== activeSolveSeq) return;
        shownSolveId = res.solveId;
        statusSignal.value = res.stopReason === 'cancelled' ? 'cancelled' : 'solved';
        progressSignal.value = {
          iteration: res.iteration,
          maxIterations: flopIters,
          elapsedMs: res.elapsedMs,
          exploitabilityPctPot: res.exploitabilityPctPot,
        };
        evSummarySignal.value = {
          oopEvBb: res.oopEvBb,
          ipEvBb: res.ipEvBb,
          exploitabilityPctPot: res.exploitabilityPctPot,
          outsideTraining: res.outsideTraining === true,
          abstractionLabel: neural
            ? `${NEURAL_FLOP_MENU_LABEL} · ${loc('neural network from the turn on', 'с тёрна считает нейросеть', 'מהטרן והלאה רשת נוירונים')}`
            : `${menuCfg.label} · ${loc('rough estimate from the turn on', 'с тёрна грубая оценка', 'מהטרן והלאה הערכה גסה')}`,
        };
        if (nodeLocksSignal.value.length === 0) {
          baselineGtoEvSignal.value = { oopEvBb: res.oopEvBb, ipEvBb: res.ipEvBb };
          baselineGtoInspectionsSignal.value = res.rootInspection
            ? { [res.rootInspection.nodeId]: res.rootInspection }
            : {};
        }
        if (res.rootInspection) {
          activeInspectionSignal.value = res.rootInspection;
          selectedHandClassSignal.value = res.rootInspection.matrix169[0]?.handClass ?? null;
        }
        runoutHeatmapSignal.value = null;
      } else if (streetSignal.value === 'river') {
        if (board.length !== 5) {
          statusSignal.value = 'error';
          errorMessageSignal.value = boardErrorText('river');
          return;
        }
        const riverStop = isTauriDesktop() ? RIVER_STOP : BROWSER_STOP.river;
        const riverSpec: RiverSubgameSpec = {
          spotId: `custom-river-${Date.now()}`,
          board: [board[0]!, board[1]!, board[2]!, board[3]!, board[4]!],
          deadCards: dead,
          potBb: potBbSignal.value,
          effectiveStackBb: effectiveStackBbSignal.value,
          rakePct: rakePctSignal.value / 100,
          rakeCapBb: rakeCapBbSignal.value,
          oopBubbleFactor: oopBubbleFactorSignal.value,
          ipBubbleFactor: ipBubbleFactorSignal.value,
          oopRangeByCombo: oopMap,
          ipRangeByCombo: ipMap,
          betMenu: menuCfg.menu,
          nodeLocks: nodeLocksSignal.value,
        };
        const res = await client.startRiverSolve(
          riverSpec,
          {
            ...riverStop,
            onProgress(p) {
              if (mySeq !== activeSolveSeq) return;
              progressSignal.value = {
                iteration: p.iteration,
                maxIterations: p.maxIterations,
                elapsedMs: p.elapsedMs,
                exploitabilityPctPot: p.exploitabilityPctPot,
                secondsLeft: p.secondsLeft,
              };
              if (p.rootInspection) activeInspectionSignal.value = p.rootInspection;
            },
          },
        );
        if (mySeq !== activeSolveSeq) return;
        shownSolveId = res.solveId;
        statusSignal.value = res.stopReason === 'cancelled' ? 'cancelled' : 'solved';
        progressSignal.value = {
          iteration: res.iteration,
          maxIterations: riverStop.params.iterations,
          elapsedMs: res.elapsedMs,
          exploitabilityPctPot: res.exploitabilityPctPot,
        };
        const icmTag =
          oopBubbleFactorSignal.value > 1.0 || ipBubbleFactorSignal.value > 1.0
            ? ` · ICM BF ${oopBubbleFactorSignal.value.toFixed(1)}/${ipBubbleFactorSignal.value.toFixed(1)}`
            : '';
        evSummarySignal.value = {
          oopEvBb: res.oopEvBb,
          ipEvBb: res.ipEvBb,
          exploitabilityPctPot: res.exploitabilityPctPot,
          abstractionLabel: `${activeConditionedLine ? `${activeConditionedLine} · ` : ''}${menuCfg.label}${icmTag}`,
        };
        if (nodeLocksSignal.value.length === 0) {
          baselineGtoEvSignal.value = { oopEvBb: res.oopEvBb, ipEvBb: res.ipEvBb };
          baselineGtoInspectionsSignal.value = res.rootInspection
            ? { [res.rootInspection.nodeId]: res.rootInspection }
            : {};
        }
        if (res.rootInspection) {
          activeInspectionSignal.value = res.rootInspection;
          selectedHandClassSignal.value = res.rootInspection.matrix169[0]?.handClass ?? null;
        }
        lastRiverSpec = riverSpec;
        simplifyReportSignal.value = null;
        runoutHeatmapSignal.value = null;
        rangeAdvantageSignal.value = computeRangeAdvantageBreakdown({
          board: riverSpec.board,
          oopRange: oopMap,
          ipRange: ipMap,
        });
      } else {
        if (board.length !== 4) {
          statusSignal.value = 'error';
          errorMessageSignal.value = boardErrorText('turn');
          return;
        }
        const turnStop = isTauriDesktop() ? TURN_STOP : turnAccuracySignal.value === 'exact' ? BROWSER_STOP.turnExact : BROWSER_STOP.turnFast;
        const turnIters = turnStop.params.iterations;
        const samplingMode = turnAccuracySignal.value === 'exact' ? 'exact_isomorphic' : 'stratified_fast';
        progressSignal.value = { iteration: 0, maxIterations: turnIters, elapsedMs: 0, exploitabilityPctPot: null };
        const res = await client.startTurnSolve(
          {
            spotId: `custom-turn-${Date.now()}`,
            turnBoard: [board[0]!, board[1]!, board[2]!, board[3]!],
            deadCards: dead,
            potBb: potBbSignal.value,
            effectiveStackBb: effectiveStackBbSignal.value,
            rakePct: rakePctSignal.value / 100,
            rakeCapBb: rakeCapBbSignal.value,
            oopBubbleFactor: oopBubbleFactorSignal.value,
            ipBubbleFactor: ipBubbleFactorSignal.value,
            oopRangeByCombo: oopMap,
            ipRangeByCombo: ipMap,
            turnBetMenu: menuCfg.menu,
            riverSamplingMode: samplingMode,
            nodeLocks: nodeLocksSignal.value,
          },
          {
            ...turnStop,
            onProgress(p) {
              if (mySeq !== activeSolveSeq) return;
              progressSignal.value = {
                iteration: p.iteration,
                maxIterations: p.maxIterations,
                elapsedMs: p.elapsedMs,
                exploitabilityPctPot: p.exploitabilityPctPot,
                secondsLeft: p.secondsLeft,
              };
            },
          },
        );
        if (mySeq !== activeSolveSeq) return;
        shownSolveId = res.solveId;
        statusSignal.value = res.stopReason === 'cancelled' ? 'cancelled' : 'solved';
        progressSignal.value = {
          iteration: res.iteration,
          maxIterations: turnIters,
          elapsedMs: res.elapsedMs,
          exploitabilityPctPot: res.exploitabilityPctPot,
        };
        const rivers = res.compressedRiverCount ?? res.riverCardsEvaluated;
        const riversTag =
          turnAccuracySignal.value === 'exact'
            ? loc('every river', 'все риверы', 'כל הריברים')
            : loc(`${rivers ?? 16} typical rivers`, `типичных риверов: ${rivers ?? 16}`, `${rivers ?? 16} ריברים טיפוסיים`);
        const turnIcmTag =
          oopBubbleFactorSignal.value > 1.0 || ipBubbleFactorSignal.value > 1.0
            ? ` · ICM BF ${oopBubbleFactorSignal.value.toFixed(1)}/${ipBubbleFactorSignal.value.toFixed(1)}`
            : '';
        evSummarySignal.value = {
          oopEvBb: res.oopEvBb,
          ipEvBb: res.ipEvBb,
          exploitabilityPctPot: res.exploitabilityPctPot,
          abstractionLabel: `${menuCfg.label} · ${riversTag}${turnIcmTag}`,
          riverCardsEvaluated: res.riverCardsEvaluated,
          rawRiverCount: res.rawRiverCount,
          compressedRiverCount: res.compressedRiverCount,
          turnRootActions: res.turnRootActions,
          riverRunouts: res.riverRunouts,
        };
        if (nodeLocksSignal.value.length === 0) {
          baselineGtoEvSignal.value = { oopEvBb: res.oopEvBb, ipEvBb: res.ipEvBb };
          baselineGtoInspectionsSignal.value = res.rootInspection
            ? { [res.rootInspection.nodeId]: res.rootInspection }
            : {};
        }
        if (res.rootInspection) {
          activeInspectionSignal.value = res.rootInspection;
          selectedHandClassSignal.value = res.rootInspection.matrix169[0]?.handClass ?? null;
        } else {
          activeInspectionSignal.value = null;
        }
        rangeAdvantageSignal.value = null;
        simplifyReportSignal.value = null;
        runoutHeatmapSignal.value = computeTurnRunoutHeatmap({
          turnBoard: [board[0]!, board[1]!, board[2]!, board[3]!],
          deadCards: dead,
          potBb: potBbSignal.value,
          oopRange: oopMap,
          ipRange: ipMap,
          solverRunouts: res.riverRunouts,
        });
      }
      // A river opened from a turn has ranges no text describes, so it cannot be asked again by hand.
      if (native && !useConditionedOverride && statusSignal.value === 'solved' && holdsShownSolve()) {
        void describeKeptSolve(question);
      }
      if (statusSignal.value === 'solved') desktopNoteSolveFinished(startedAt);
    } catch (err) {
      if (mySeq !== activeSolveSeq) return;
      if (err instanceof Error && err.message === 'Solve cancelled') {
        statusSignal.value = 'cancelled';
        return;
      }
      statusSignal.value = 'error';
      errorMessageSignal.value = err instanceof Error ? err.message : String(err);
      desktopNoteSolveFinished(startedAt);
    }
  }

  async function inspectRiverThreeNode(nodeId: number) {
    const res3 = riverThreeResultSignal.value;
    if (!res3) return;
    const strat = nodeId === 0 ? res3.rootStrategy : await res3.inspectNode(nodeId);
    if (!strat) return;
    riverThreeNodeIdSignal.value = nodeId;
    riverThreeStrategySignal.value = strat;
  }

  function cancelSolve() {
    client.cancel();
  }

  /** Whether the shared solver still holds the spot on screen; Review may have solved another since. */
  const holdsShownSolve = () => client.latestSolveId?.() === shownSolveId;

  /** A decision of the spot on screen. When its solve is gone the spot is solved again, from the top. */
  async function inspectShown(nodeId: number) {
    const seq = activeSolveSeq;
    const found = holdsShownSolve() ? await client.inspectNode(nodeId) : null;
    if (seq !== activeSolveSeq) return null;
    if (found && holdsShownSolve()) return found;
    await confirmAndSolve();
    return null;
  }

  async function navigateToChild(actionIndex: number) {
    const cur = activeInspectionSignal.value;
    if (!cur) return;
    const act = cur.actions[actionIndex];
    if (!act || act.isTerminal) return;
    const next = await inspectShown(act.nextNodeId);
    if (!next) return;
    if (nodeLocksSignal.value.length === 0) {
      baselineGtoInspectionsSignal.value = {
        ...baselineGtoInspectionsSignal.value,
        [next.nodeId]: next,
      };
    }
    nodePathSignal.value = [...nodePathSignal.value, { nodeId: act.nextNodeId, label: act.label }];
    activeInspectionSignal.value = next;
    selectedHandClassSignal.value = next.matrix169[0]?.handClass ?? null;
  }

  async function navigateToBreadcrumb(pathIndex: number) {
    const target = nodePathSignal.value[pathIndex];
    if (!target) return;
    const next = await inspectShown(target.nodeId);
    if (!next) return;
    nodePathSignal.value = nodePathSignal.value.slice(0, pathIndex + 1);
    activeInspectionSignal.value = next;
    selectedHandClassSignal.value = next.matrix169[0]?.handClass ?? null;
  }

  async function openRiverRunout(riverCard: string) {
    const base = boardSignal.value.slice(0, 4);
    if (base.length !== 4) return;
    const currentNodeId = nodePathSignal.value.at(-1)?.nodeId ?? 0;
    if (!holdsShownSolve()) {
      await confirmAndSolve();
      return;
    }
    const seq = activeSolveSeq;
    const conditioned = await client.getConditionedRiverSpot(currentNodeId, riverCard);
    if (seq !== activeSolveSeq) return;
    if (conditioned) {
      potBbSignal.value = conditioned.potBb;
      effectiveStackBbSignal.value = conditioned.effectiveStackBb;
      conditionedRiverOverride = {
        riverCard,
        oopMap: conditioned.oopRangeByCombo,
        ipMap: conditioned.ipRangeByCombo,
        lineSummary: conditioned.lineSummary,
      };
    } else {
      conditionedRiverOverride = null;
    }
    streetSignal.value = 'river';
    boardSignal.value = [...base, riverCard];
    await confirmAndSolve();
  }

  function getRangeHitComparison(
    board: readonly string[] = boardSignal.value,
    deadCards: readonly string[] = deadCardsSignal.value,
    oopRangeText: string = oopRangeTextSignal.value,
    ipRangeText: string = ipRangeTextSignal.value,
  ): RangeHitSummary | null {
    if (board.length < 3) return null;
    const cacheKey = `${board.join(',')}|${deadCards.join(',')}|${oopRangeText}|${ipRangeText}`;
    if (cacheKey === cachedRangeHitKey && cachedRangeHitValue !== null) {
      return cachedRangeHitValue;
    }

    const blocked = new Set<string>([...board, ...deadCards]);
    const oopMap = parseRangeToComboWeights(oopRangeText, blocked);
    const ipMap = parseRangeToComboWeights(ipRangeText, blocked);

    const summarize = (map: Readonly<Record<string, number>>) => {
      let total = 0;
      let twoPairPlus = 0;
      let onePair = 0;
      let draws = 0;
      for (const combo of HOLDEM_COMBOS) {
        const w = map[combo.id] ?? 0;
        if (w <= 0) continue;
        total += w;
        const bucket = classifyComboAgainstBoard(combo.cards, board);
        if (bucket === 'sets_plus' || bucket === 'two_pair') twoPairPlus += w;
        else if (bucket === 'top_overpair' || bucket === 'mid_weak_pair') onePair += w;
        else if (bucket === 'combo_draw' || bucket === 'flush_straight_draw') draws += w;
      }
      if (total <= 0) return { twoPairPlusPct: 0, onePairPct: 0, drawsPct: 0 };
      return {
        twoPairPlusPct: Math.round((twoPairPlus / total) * 100),
        onePairPct: Math.round((onePair / total) * 100),
        drawsPct: Math.round((draws / total) * 100),
      };
    };

    const summary: RangeHitSummary = {
      oop: summarize(oopMap),
      ip: summarize(ipMap),
    };
    cachedRangeHitKey = cacheKey;
    cachedRangeHitValue = summary;
    return summary;
  }

  async function setCustomNodeLock(
    nodeId: number,
    actionFrequencies: readonly number[],
    bucketScope: SolverLockBucketScopeId = 'all',
  ) {
    if (!locksApplySignal.value) return;
    const existing = nodeLocksSignal.value.find((l) => l.nodeId === nodeId);
    const rest = nodeLocksSignal.value.filter((l) => l.nodeId !== nodeId);
    if (bucketScope === 'all') {
      nodeLocksSignal.value = [...rest, { nodeId, actionFrequencies }];
    } else {
      const baseFreqs = existing?.actionFrequencies ?? actionFrequencies;
      const mergedBuckets: Partial<Record<SolverHandBucketId, readonly number[]>> = {
        ...existing?.bucketActionFrequencies,
        [bucketScope]: actionFrequencies,
      };
      nodeLocksSignal.value = [
        ...rest,
        {
          nodeId,
          actionFrequencies: baseFreqs,
          bucketActionFrequencies: mergedBuckets,
        },
      ];
    }
    await confirmAndSolve();
  }

  async function clearNodeLocks() {
    nodeLocksSignal.value = [];
    exploitPresetSignal.value = 'gto';
    matrixViewModeSignal.value = 'mix';
    lockBucketScopeSignal.value = 'all';
    await confirmAndSolve();
  }

  async function applyExploitPreset(preset: SolverExploitPresetId) {
    if (!locksApplySignal.value) return;
    exploitPresetSignal.value = preset;
    if (preset === 'gto') {
      await clearNodeLocks();
      return;
    }
    const cur = activeInspectionSignal.value;
    if (!cur || cur.actions.length === 0) return;

    if (preset === 'realistic_rec') {
      const buildWeights = (foldW: number, passiveW: number, aggroW: number) =>
        cur.actions.map((act) => {
          if (act.kind === 'fold') return foldW;
          if (act.kind === 'call' || act.kind === 'check') return passiveW;
          return aggroW;
        });
      const strong = buildWeights(0, 0.35, 0.65);
      const medium = buildWeights(0.1, 0.85, 0.05);
      const weak = buildWeights(0.9, 0.08, 0.02);
      const rest = nodeLocksSignal.value.filter((l) => l.nodeId !== cur.nodeId);
      nodeLocksSignal.value = [
        ...rest,
        {
          nodeId: cur.nodeId,
          actionFrequencies: medium,
          bucketActionFrequencies: { strong, medium, weak },
        },
      ];
      await confirmAndSolve();
      return;
    }

    if (preset === 'under_bluffs') {
      const buildWeights = (foldW: number, passiveW: number, aggroW: number) =>
        cur.actions.map((act) => {
          if (act.kind === 'fold') return foldW;
          if (act.kind === 'call' || act.kind === 'check') return passiveW;
          return aggroW;
        });
      const strong = buildWeights(0, 0.25, 0.75);
      const medium = buildWeights(0.15, 0.75, 0.1);
      const weak = buildWeights(0.65, 0.32, 0.03);
      const rest = nodeLocksSignal.value.filter((l) => l.nodeId !== cur.nodeId);
      nodeLocksSignal.value = [
        ...rest,
        {
          nodeId: cur.nodeId,
          actionFrequencies: medium,
          bucketActionFrequencies: { strong, medium, weak },
        },
      ];
      await confirmAndSolve();
      return;
    }

    if (preset === 'never_raises') {
      const weights = cur.actions.map((act) => {
        if (act.kind === 'fold') return 0.25;
        if (act.kind === 'call' || act.kind === 'check') return 0.75;
        return 0;
      });
      await setCustomNodeLock(cur.nodeId, weights, 'all');
      return;
    }

    const weights = cur.actions.map((act) => {
      if (preset === 'calling_station') {
        if (act.kind === 'fold') return 0.05;
        if (act.kind === 'call' || act.kind === 'check') return 0.85;
        return 0.1;
      }
      if (preset === 'nit') {
        if (act.kind === 'fold') return 0.82;
        if (act.kind === 'call' || act.kind === 'check') return 0.16;
        return 0.02;
      }
      // maniac
      if (act.kind === 'fold') return 0.08;
      if (act.kind === 'call' || act.kind === 'check') return 0.22;
      return 0.7;
    });
    await setCustomNodeLock(cur.nodeId, weights, 'all');
  }

  function runSingleSizeSimplification() {
    const spec = lastRiverSpec;
    const ev = evSummarySignal.value;
    if (!spec || !ev || simplifyRunningSignal.value) return;
    simplifyRunningSignal.value = true;
    try {
      const heroSide = activeInspectionSignal.value?.player === 1 ? 'ip' : 'oop';
      const baselineEvBb = heroSide === 'oop' ? ev.oopEvBb : ev.ipEvBb;
      simplifyReportSignal.value = evaluateSingleSizeSimplification(spec, heroSide, baselineEvBb);
    } finally {
      simplifyRunningSignal.value = false;
    }
  }

  return {
    streetSignal,
    boardSignal,
    deadCardsSignal,
    oopRangeTextSignal,
    ipRangeTextSignal,
    riverPlayersSignal,
    thirdRangeTextSignal,
    riverThreeResultSignal,
    riverThreeNodeIdSignal,
    riverThreeStrategySignal,
    inspectRiverThreeNode,
    potBbSignal,
    effectiveStackBbSignal,
    rakePctSignal,
    rakeCapBbSignal,
    oopBubbleFactorSignal,
    ipBubbleFactorSignal,
    betMenuPresetSignal,
    turnAccuracySignal,
    poolStyleSignal,
    pendingConfirmationSignal,
    statusSignal,
    errorMessageSignal,
    progressSignal,
    evSummarySignal,
    nodePathSignal,
    activeInspectionSignal,
    selectedHandClassSignal,
    matrixFilterSignal,
    matrixViewModeSignal,
    lockBucketScopeSignal,
    nodeLocksSignal,
    exploitPresetSignal,
    locksApplySignal,
    baselineGtoEvSignal,
    baselineGtoInspectionsSignal,
    rangeAdvantageSignal,
    runoutHeatmapSignal,
    simplifyReportSignal,
    simplifyRunningSignal,
    setBoardCard,
    addDeadCard,
    removeDeadCard,
    syncFromGameSettings,
    getRangeHitComparison,
    loadExternalSpot,
    dismissConfirmation,
    confirmAndSolve,
    openKeptSolve,
    openRiverRunout,
    cancelSolve,
    navigateToChild,
    navigateToBreadcrumb,
    setCustomNodeLock,
    clearNodeLocks,
    applyExploitPreset,
    runSingleSizeSimplification,
  };
}

export type SolverStore = ReturnType<typeof createSolverStore>;

let sharedSolverStore: SolverStore | null = null;

const SETUP_KEY = 'riverline.solverSetup.v1';
const CARD_RE = /^[2-9TJQKA][cdhs]$/;

/** Puts back the spot that was entered last time, then keeps note of it. Rake follows the game rules. */
export function rememberSolverSetup(store: SolverStore): void {
  const saved = readResume(SETUP_KEY) as Partial<KeptQuestion> | null;
  const cards = (list: unknown): list is string[] =>
    Array.isArray(list) && list.every((c) => typeof c === 'string' && CARD_RE.test(c));
  if (
    saved &&
    (saved.street === 'flop' || saved.street === 'turn' || saved.street === 'river') &&
    cards(saved.board) &&
    cards(saved.deadCards) &&
    typeof saved.oopRange === 'string' &&
    typeof saved.ipRange === 'string' &&
    saved.potBb! > 0 &&
    saved.effectiveStackBb! > 0 &&
    saved.betMenu! in BET_MENUS
  ) {
    batch(() => {
      store.streetSignal.value = saved.street!;
      store.boardSignal.value = saved.board!;
      store.deadCardsSignal.value = saved.deadCards!;
      store.oopRangeTextSignal.value = saved.oopRange!;
      store.ipRangeTextSignal.value = saved.ipRange!;
      store.potBbSignal.value = saved.potBb!;
      store.effectiveStackBbSignal.value = saved.effectiveStackBb!;
      store.betMenuPresetSignal.value = saved.betMenu!;
    });
  }
  effect(() => {
    writeResume(SETUP_KEY, {
      street: store.streetSignal.value,
      board: store.boardSignal.value,
      deadCards: store.deadCardsSignal.value,
      oopRange: store.oopRangeTextSignal.value,
      ipRange: store.ipRangeTextSignal.value,
      potBb: store.potBbSignal.value,
      effectiveStackBb: store.effectiveStackBbSignal.value,
      betMenu: store.betMenuPresetSignal.value,
    });
  });
}

export function getSharedSolverStore(): SolverStore {
  if (!sharedSolverStore) {
    sharedSolverStore = createSolverStore();
    rememberSolverSetup(sharedSolverStore);
  }
  return sharedSolverStore;
}
