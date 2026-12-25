import {
  buildPreflopRangesAtFlop,
  getSharedSolverClient,
  holdemComboIdForCards,
  includeCombo,
  isRareLine,
  isSharedSolverBusy,
  judgeStreetDecision,
  narrowRangesAlongStreet,
  solveExactStreet,
  solveFlopBaseline,
  streetSolveFromFlop,
  tauriFlopNeuralBridge,
  HERO_OUTSIDE_RANGE_WEIGHT,
  type BaselineStreet,
  type ComboRange,
  type FlopBaselineStats,
  type FlopNeuralBridge,
  type NarrowedRanges,
  type ObservedStreetAction,
  type PreflopRanges,
  type StreetSolve,
  type SolverClient,
} from '../../engine-api';
import type { PokerState } from '../../../engine';
import {
  isTauriDesktop,
  tauriInvoke,
} from '../desktop/desktopBridge';
import { ensureFlopModelLoaded } from '../desktop/flopModel';
import type { SavedHandPayload } from '../storage/types';
import { effectiveStackBb, ladderFormatForPayload } from './preflopBaseline';
import { cachedStreetSolve } from './streetSolveCache';
import type { ReplayFrameMeta } from './types';

export type StreetBaselineUnavailableReason =
  | 'desktop_only'
  | 'no_model'
  | 'not_postflop_decision'
  | 'no_street_frame'
  | 'multiway'
  | 'unsupported_preflop'
  | 'bad_input'
  | 'wrong_actor'
  | 'action_not_in_tree'
  | 'tree_ended'
  | 'hand_not_in_range'
  | 'no_strategy'
  | 'solve_failed';

export type StreetBaselineState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly phase?: BaselineStreet }
  | {
      readonly status: 'ready';
      readonly street: BaselineStreet;
      readonly options: readonly {
        readonly label: string;
        readonly kind: string;
        readonly amountBb: number | null;
        readonly freqPct: number;
        readonly evBb?: number;
      }[];
      readonly playedIndex: number;
      readonly playedPct: number;
      readonly evGapBb?: number;
      readonly band: 'close' | 'differs' | 'far';
      readonly sizeMatch: { readonly observedBb: number; readonly treeBb: number } | null;
      readonly potBb: number;
      readonly effectiveStackBb: number;
      readonly heroOutsideBaselineRange: boolean;
      /** The players whose call before the flop the tables rarely make, so their range is assumed. */
      readonly assumedCallers: readonly string[];
      /** The solver's players almost never play the street this way, so the answer is rough and has no values. */
      readonly rareLine: boolean;
      /** True when the user re-solved this street directly from wider preflop ranges after a rare prior line. */
      readonly reSolvedFromAssumedRanges?: boolean;
      /** The first earlier street on which the baseline never plays hero's hand the way hero did. */
      readonly heroLeftRangeOn: BaselineStreet | null;
      /** Present when the flop was solved by the neural model (always for the flop). */
      readonly neuralStats?: FlopBaselineStats;
    }
  | {
      readonly status: 'unavailable';
      readonly reason: StreetBaselineUnavailableReason;
      readonly detail?: string;
    };

/** What one street of the recorded hand looked like when it started, plus its recorded actions. */
export interface StreetFacts {
  readonly street: BaselineStreet;
  /** Board when the street starts: 3, 4 or 5 cards. */
  readonly board: readonly string[];
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly actions: readonly ObservedStreetAction[];
  /** Sequence numbers of the actions, aligned with `actions`. */
  readonly actionSeqs: readonly number[];
}

export type StreetFactsResult =
  | { readonly ok: true; readonly facts: readonly StreetFacts[] }
  | { readonly ok: false; readonly reason: 'no_street_frame' | 'multiway' | 'bad_input' };

const STREETS: readonly BaselineStreet[] = ['flop', 'turn', 'river'];

/**
 * Reads, for each postflop street the hand reached, the board, pot and effective stack at the
 * start of the street and the recorded actions, with each actor marked as out of position or not.
 */
export function extractStreetFacts(
  payload: SavedHandPayload,
  frames: readonly ReplayFrameMeta[],
  stateAtFrame: (frameIndex: number) => PokerState,
  oopPosition: string,
): StreetFactsResult {
  const facts: StreetFacts[] = [];
  let board: string[] = [];
  for (const street of STREETS) {
    const frame = frames.find((f) => f.street === street && (f.boardAdded?.length ?? 0) > 0);
    if (!frame) break;
    board = [...board, ...(frame.boardAdded ?? [])];
    const live = stateAtFrame(frame.index).players.filter((p) => !p.folded && p.dealtIn);
    if (live.length !== 2) return { ok: false, reason: 'multiway' };
    const potBb = frame.potMilliBb / 1000;
    const effectiveStackBb = Math.min(...live.map((p) => p.currentStackMilliBb)) / 1000;
    const recorded = payload.recordedActions.filter((a) => a.street === street);
    // Both players all-in on an earlier street: later streets only run out cards, no decisions.
    if (effectiveStackBb <= 0 && recorded.length === 0) continue;
    if (!(potBb > 0) || !(effectiveStackBb > 0)) return { ok: false, reason: 'bad_input' };
    facts.push({
      street,
      board: [...board],
      potBb,
      effectiveStackBb,
      actions: recorded.map((a) => ({
        type: a.type,
        ...(a.amountMilliBb !== undefined ? { amountToBb: a.amountMilliBb / 1000 } : {}),
        actorIsOop: a.positionLabel === oopPosition,
      })),
      actionSeqs: recorded.map((a) => a.seq),
    });
  }
  if (facts.length === 0) return { ok: false, reason: 'no_street_frame' };
  return { ok: true, facts };
}

export interface AnalyzeStreetsArgs {
  readonly facts: readonly StreetFacts[];
  readonly target: BaselineStreet;
  readonly decisionIndex: number;
  readonly heroCards: readonly [string, string];
  readonly heroIsOop: boolean;
  readonly startRanges: NarrowedRanges;
  /** Solves one street with the ranges narrowed so far. */
  solveStreet(facts: StreetFacts, ranges: NarrowedRanges): Promise<StreetSolve>;
}

export type AnalyzeStreetsResult =
  | {
      readonly status: 'ready';
      readonly judgement: Extract<Awaited<ReturnType<typeof judgeStreetDecision>>, { status: 'ready' }>;
      readonly facts: StreetFacts;
      /** Whether the solver's players almost never play the target street up to this decision. */
      readonly rareLine: boolean;
      readonly heroLeftRangeOn: BaselineStreet | null;
      readonly neuralStats?: FlopBaselineStats;
    }
  | { readonly status: 'unavailable'; readonly reason: StreetBaselineUnavailableReason };

/**
 * Solves each street up to the one being judged. Earlier streets only narrow the ranges (every
 * recorded action multiplies its actor's reach by the solver's frequency of that action);
 * the target street is judged. Hero's own hand is kept in hero's range at a small weight if an
 * earlier narrowing step would drop it, and the street where that happened is reported.
 */
export async function analyzeStreets(args: AnalyzeStreetsArgs): Promise<AnalyzeStreetsResult> {
  let ranges = args.startRanges;
  let heroLeftRangeOn: BaselineStreet | null = null;
  const heroId = holdemComboIdForCards(args.heroCards);
  let neuralStats: FlopBaselineStats | undefined;
  for (const facts of args.facts) {
    if (facts.actions.length === 0 && facts.street !== args.target) continue;
    const solve = await args.solveStreet(facts, ranges);
    if (solve.neuralStats) neuralStats = solve.neuralStats;
    if (facts.street === args.target) {
      const judged = await judgeStreetDecision(solve, facts.actions, args.decisionIndex, heroId);
      if (judged.status === 'unavailable') return { status: 'unavailable', reason: judged.reason };
      const rareLine = await isRareLine(solve, facts.actions.slice(0, args.decisionIndex), ranges, {
        cards: args.heroCards,
        isOop: args.heroIsOop,
      });
      return {
        status: 'ready',
        judgement: judged,
        rareLine,
        facts,
        heroLeftRangeOn,
        ...(neuralStats ? { neuralStats } : {}),
      };
    }
    const narrowed = await narrowRangesAlongStreet(solve, facts.actions, ranges);
    if ('failure' in narrowed) return { status: 'unavailable', reason: narrowed.failure };
    ranges = narrowed.ranges;
    const heroSide: ComboRange = args.heroIsOop ? ranges.oopRange : ranges.ipRange;
    if ((heroSide[heroId] ?? 0) <= 0) {
      const restored = includeCombo(heroSide, args.heroCards, HERO_OUTSIDE_RANGE_WEIGHT).range;
      ranges = args.heroIsOop ? { ...ranges, oopRange: restored } : { ...ranges, ipRange: restored };
      heroLeftRangeOn ??= facts.street;
    }
  }
  return { status: 'unavailable', reason: 'no_street_frame' };
}

export interface StreetBaselineInputs {
  readonly payload: SavedHandPayload;
  /** Sequence number of the recorded hero action being judged. */
  readonly decisionSeq: number;
  readonly frames: readonly ReplayFrameMeta[];
  /** Engine state at a frame, for the stacks when a street starts. */
  readonly stateAtFrame: (frameIndex: number) => PokerState;
  readonly flopBridge?: FlopNeuralBridge;
  readonly solverClient?: SolverClient;
  /** Called when a street starts solving, so the screen can say which one. */
  readonly onPhase?: (street: BaselineStreet) => void;
  /** Skips the desktop check and model loading (tests). */
  readonly skipModelSetup?: boolean;
  /** Asked before a street starts solving; true gives the run up. */
  readonly abandoned?: () => boolean;
  /** Told while this run is the one using the solver. */
  readonly onSolving?: (solving: boolean) => void;
  /** Skip prior-street narrowing and solve the target street directly from wider preflop ranges (ghost-branch re-solve). */
  readonly skipPriorNarrowing?: boolean;
}

const unavailable = (
  reason: StreetBaselineUnavailableReason,
  detail?: string,
): StreetBaselineState => ({ status: 'unavailable', reason, ...(detail ? { detail } : {}) });

function rangesReason(r: Extract<PreflopRanges, { status: 'unsupported' }>): StreetBaselineUnavailableReason {
  if (r.reason === 'multiway') return 'multiway';
  if (r.reason === 'unsupported_preflop_spot') return 'unsupported_preflop';
  return 'bad_input';
}

/** Finished verdicts, so a decision that was judged once is never solved again while the app is open. */
const finished = new Map<string, Extract<StreetBaselineState, { status: 'ready' }>>();
const KEPT_VERDICTS = 500;

const BOARD_SIZE = { preflop: 0, flop: 3, turn: 4, river: 5 } as const;

/** The spot of one decision: the hand up to it, without what was chosen. */
export function spotKey(payload: SavedHandPayload, decisionSeq: number): string {
  const street = payload.recordedActions.find((a) => a.seq === decisionSeq)?.street ?? 'river';
  return JSON.stringify([
    decisionSeq,
    handStart(payload),
    payload.pokerState.board.slice(0, BOARD_SIZE[street]),
    payload.recordedActions
      .filter((a) => a.seq < decisionSeq)
      .map((a) => [a.street, a.positionLabel, a.type, a.amountMilliBb]),
  ]);
}

/**
 * Everything the verdict of one decision depends on: the hand up to and with it, and nothing after it.
 * So an edited hand is judged afresh, and a hand that only went on keeps its verdicts.
 */
export function decisionKey(payload: SavedHandPayload, decisionSeq: number): string {
  const chosen = payload.recordedActions.find((a) => a.seq === decisionSeq);
  return JSON.stringify([spotKey(payload, decisionSeq), chosen?.type, chosen?.amountMilliBb]);
}

/** The same for the solve of one street, which needs that street's cards and what was done before it. */
export function streetSolveKey(payload: SavedHandPayload, street: BaselineStreet): string {
  const before = payload.recordedActions.filter((a) => BOARD_SIZE[a.street] < BOARD_SIZE[street]);
  return JSON.stringify([
    handStart(payload),
    payload.pokerState.board.slice(0, BOARD_SIZE[street]),
    before.map((a) => [a.street, a.positionLabel, a.type, a.amountMilliBb]),
  ]);
}

function handStart(payload: SavedHandPayload): unknown {
  return [
    payload.seatCount,
    payload.startingStackBb,
    payload.tablePreset,
    payload.heroPositionLabel,
    payload.heroCards,
    payload.pokerState.players.map((p) => p.startingStackMilliBb),
    payload.pokerState.rulesSnapshot?.definition.ante,
  ];
}

/** The verdict of a decision judged earlier in this session, or null. */
export function knownStreetBaseline(payload: SavedHandPayload, decisionSeq: number): StreetBaselineState | null {
  return finished.get(decisionKey(payload, decisionSeq)) ?? null;
}

/**
 * Judges one recorded flop, turn or river decision against the baseline. Heads-up pots only:
 * preflop ranges come from the anchors, the flop is solved by the neural model, the turn and
 * river by the exact solver, each with the `golden_v2` bet menu. Estimated end to end.
 */
export async function computeStreetBaseline(input: StreetBaselineInputs): Promise<StreetBaselineState> {
  const { payload, decisionSeq } = input;
  const decision = payload.recordedActions.find((a) => a.seq === decisionSeq);
  if (!decision || !(decision.street === 'flop' || decision.street === 'turn' || decision.street === 'river')) {
    return unavailable('not_postflop_decision');
  }
  const target = decision.street;
  const directReSolve = input.skipPriorNarrowing === true && target !== 'flop';
  if (!directReSolve && !input.flopBridge && !input.solverClient) {
    const known = knownStreetBaseline(payload, decisionSeq);
    if (known) return known;
  }

  const flopFrame = input.frames.find((f) => f.street === 'flop' && (f.boardAdded?.length ?? 0) >= 3);
  if (!flopFrame) return unavailable('no_street_frame');
  const flopBoard = flopFrame.boardAdded!.slice(0, 3);

  const ranges = buildPreflopRangesAtFlop({
    actions: payload.recordedActions
      .filter((a) => a.street === 'preflop')
      .map((a) => ({
        positionLabel: a.positionLabel,
        type: a.type,
        ...(a.amountMilliBb !== undefined ? { amountToMilliBb: a.amountMilliBb } : {}),
      })),
    seatCount: payload.seatCount,
    // The stacks of those who saw the flop.
    stackBb: effectiveStackBb(payload, Math.max(0, ...payload.recordedActions.filter((a) => a.street === 'preflop').map((a) => a.seq + 1))),
    heroPositionLabel: payload.heroPositionLabel,
    heroCards: payload.heroCards,
    board: flopBoard,
    format: ladderFormatForPayload(payload),
  });
  if (ranges.status === 'unsupported') return unavailable(rangesReason(ranges));

  const extracted = extractStreetFacts(payload, input.frames, input.stateAtFrame, ranges.oopPosition);
  if (!extracted.ok) return unavailable(extracted.reason);
  const targetFacts = extracted.facts.find((f) => f.street === target);
  if (!targetFacts) return unavailable('no_street_frame');
  const decisionIndex = targetFacts.actionSeqs.indexOf(decisionSeq);
  if (decisionIndex < 0) return unavailable('not_postflop_decision');

  // Last, so a hand no solver can answer is not sent to the desktop app or for a model.
  if (!input.skipModelSetup) {
    if (!isTauriDesktop()) return unavailable('desktop_only');
    if (!directReSolve && (await ensureFlopModelLoaded()) !== 'ready') return unavailable('no_model');
  }

  let startRanges: NarrowedRanges = { oopRange: ranges.oopRange, ipRange: ranges.ipRange };
  if (directReSolve) {
    const boardSet = new Set(targetFacts.board);
    const stripBoard = (r: ComboRange): ComboRange => {
      const next: Record<string, number> = {};
      for (const [id, w] of Object.entries(r)) {
        if (w > 0 && !boardSet.has(id.slice(0, 2)) && !boardSet.has(id.slice(2, 4))) {
          next[id] = w;
        }
      }
      return next;
    };
    let oopRange = stripBoard(ranges.oopRange);
    let ipRange = stripBoard(ranges.ipRange);
    const heroId = holdemComboIdForCards(payload.heroCards);
    if (ranges.heroIsOop && (oopRange[heroId] ?? 0) <= 0) {
      oopRange = includeCombo(oopRange, payload.heroCards, HERO_OUTSIDE_RANGE_WEIGHT).range;
    } else if (!ranges.heroIsOop && (ipRange[heroId] ?? 0) <= 0) {
      ipRange = includeCombo(ipRange, payload.heroCards, HERO_OUTSIDE_RANGE_WEIGHT).range;
    }
    startRanges = { oopRange, ipRange };
  }

  const client = input.solverClient ?? getSharedSolverClient();
  try {
    const result = await analyzeStreets({
      facts: directReSolve ? [targetFacts] : extracted.facts,
      target,
      decisionIndex,
      heroCards: payload.heroCards,
      heroIsOop: ranges.heroIsOop,
      startRanges,
      solveStreet: async (facts, narrowed) => {
        input.onPhase?.(facts.street);
        const owner = facts.street === 'flop' ? (input.flopBridge ?? tauriFlopNeuralBridge) : client;
        const key = JSON.stringify([facts.street, facts.board, facts.potBb, facts.effectiveStackBb, narrowed]);
        return cachedStreetSolve(owner, key, async () => {
          if (input.abandoned?.()) throw new Error('Solve cancelled');
          input.onSolving?.(true);
          try {
            if (facts.street === 'flop') {
              const solve = await solveFlopBaseline(
                {
                  board: facts.board as [string, string, string],
                  potBb: facts.potBb,
                  effectiveStackBb: facts.effectiveStackBb,
                  oopRange: narrowed.oopRange,
                  ipRange: narrowed.ipRange,
                },
                input.flopBridge,
              );
              return streetSolveFromFlop(solve);
            }
            return await solveExactStreet(client, {
              street: facts.street,
              board: facts.board,
              potBb: facts.potBb,
              effectiveStackBb: facts.effectiveStackBb,
              oopRange: narrowed.oopRange,
              ipRange: narrowed.ipRange,
              spotId: `review-${payload.handId}-${facts.street}`,
            });
          } finally {
            input.onSolving?.(false);
          }
        });
      },
    });
    if (result.status === 'unavailable') return unavailable(result.reason);
    const verdict = result.judgement.verdict;
    const state: Extract<StreetBaselineState, { status: 'ready' }> = {
      status: 'ready',
      street: target,
      // What the actions are worth is noise on a line the solver hardly ever takes, so it is left out.
      options: result.rareLine ? verdict.options.map(({ evBb: _, ...option }) => option) : verdict.options,
      playedIndex: verdict.playedIndex,
      playedPct: verdict.playedPct,
      ...(verdict.evGapBb !== undefined && !result.rareLine ? { evGapBb: verdict.evGapBb } : {}),
      band: verdict.band,
      sizeMatch: verdict.sizeMatch,
      potBb: result.facts.potBb,
      effectiveStackBb: result.facts.effectiveStackBb,
      heroOutsideBaselineRange: ranges.heroOutsideBaselineRange,
      assumedCallers: ranges.assumedCallers,
      rareLine: result.rareLine,
      ...(directReSolve ? { reSolvedFromAssumedRanges: true } : {}),
      heroLeftRangeOn: result.heroLeftRangeOn,
      ...(result.neuralStats ? { neuralStats: result.neuralStats } : {}),
    };
    // Only the app's own solvers: a stand-in given by a caller answers for that caller alone.
    if (!directReSolve && !input.flopBridge && !input.solverClient) {
      finished.set(decisionKey(payload, decisionSeq), state);
      if (finished.size > KEPT_VERDICTS) finished.delete(finished.keys().next().value!);
    }
    return state;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (/cancel/i.test(detail)) return { status: 'idle' };
    if (/No Turn CFV neural model/i.test(detail)) return unavailable('no_model');
    return unavailable('solve_failed', detail);
  }
}

/**
 * Solves a hand's streets ahead of being asked, up to the hero's last decision after the flop,
 * so a later check answers from the cache. Does nothing while the solver is already busy.
 * `stop` gives it up, cancelling only work it started itself.
 */
export function precomputeStreetBaseline(
  input: Omit<StreetBaselineInputs, 'decisionSeq' | 'onPhase' | 'abandoned' | 'onSolving'>,
): { readonly done: Promise<void>; readonly stop: () => void } {
  const last = [...input.payload.recordedActions].reverse().find((a) => a.isHero && a.street !== 'preflop');
  let stopped = false;
  let solving = false;
  if (!last || isSharedSolverBusy()) return { done: Promise.resolve(), stop: () => {} };
  const done = computeStreetBaseline({
    ...input,
    decisionSeq: last.seq,
    abandoned: () => stopped,
    onSolving: (now) => {
      solving = now;
    },
  }).then(() => {});
  return {
    done,
    stop: () => {
      stopped = true;
      if (solving) cancelStreetBaseline(input.solverClient);
    },
  };
}

/** Stops a running baseline solve (native flop, turn or river). Safe to call when none is running. */
export function cancelStreetBaseline(client: SolverClient = getSharedSolverClient()): void {
  client.cancel();
  if (isTauriDesktop()) void tauriInvoke('cancel_native_solve').catch(() => {});
}
