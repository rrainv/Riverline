import {
  classesForLine,
  holdemComboIdForCards,
  includeCombo,
  multiwayFromState,
  OPPONENT_PRESETS,
  preflopLinesOf,
  runMultiway,
  solveRiverThreeNative,
  type ComboRange,
  type MultiwayRequest,
  type MultiwayUnsupportedReason,
  type EngineClient,
} from '../../engine-api';
import {
  comboRangeFromClassFrequencies,
  removeDeadCards,
  WEIGHTED_EQUITY_REQUEST_VERSION,
  type PokerState,
} from '../../../engine';
import { isTauriDesktop } from '../desktop/desktopBridge';
import { isWeightedResult } from './reviewHelpers';
import { parsePlayerHandInput } from '../shorthand';
import type { RecordedActionMeta, SavedHandPayload } from '../storage/types';

export type OpponentType = keyof typeof OPPONENT_PRESETS;
export const OPPONENT_TYPES = ['station', 'limper', 'nit', 'regular', 'maniac'] as const satisfies readonly OpponentType[];

export interface MultiwaySeat {
  readonly playerId: string;
  readonly positionLabel: string;
  readonly type: OpponentType;
}

export type MultiwaySpot =
  | {
      readonly status: 'ready';
      readonly request: MultiwayRequest;
      readonly seats: readonly MultiwaySeat[];
      /** What hero did, with an all-in turned into the call or the total it amounts to. */
      readonly played: RecordedActionMeta;
    }
  | { readonly status: 'unsupported'; readonly reason: MultiwayUnsupportedReason };

export interface MultiwayOption {
  readonly action: 'fold' | 'check' | 'call' | 'limp' | 'bet' | 'raise';
  readonly amountBb: number | null;
  readonly evBb: number;
  readonly standardErrorBb: number;
  readonly everyoneFoldsPct?: number;
  readonly raisedPct?: number;
  readonly againstRaise?: 'call' | 'fold';
}

export interface MultiwayExactRiver {
  readonly options: readonly { readonly label: string; readonly freqPct: number }[];
  readonly worstGainPctPot: number;
  readonly reachShare: number;
  readonly passes: number;
}

export interface MultiwayVerdict {
  readonly options: readonly MultiwayOption[];
  readonly bestIndex: number;
  /** Options within twice their combined sampling error of the best one, the best included. */
  readonly tooClose: readonly number[];
  /** The recorded action among the options, or -1 when it is not one that is priced. */
  readonly playedIndex: number;
  readonly samples: number;
  /** Facing a bet or raise: equity against the hands the options are priced with. */
  readonly equity?: MultiwayEquity;
  /** Present on desktop for 3-player river spots solved by the native exact 3-way river solver. */
  readonly exactThreeWayRiver?: MultiwayExactRiver;
}

const BIG_BLIND_MILLI = 1000;

/** True when the hand had three or more players at the flop, or has them at this decision. */
export function isMultiwayDecision(
  state: PokerState,
  actions: readonly RecordedActionMeta[],
  heroPlayerId: string,
): boolean {
  const before = state.players.filter((p) => p.dealtIn && !p.folded);
  if (state.street === 'preflop') {
    const limped = state.currentBetMilliBb === BIG_BLIND_MILLI && actions.some((a) => a.street === 'preflop' && a.type === 'call');
    return limped && before.length > 2 && before.some((p) => p.playerId === heroPlayerId);
  }
  // Who saw the flop: the state is the authority on folds (preflop folds need not be recorded), so add
  // back only those who folded after the flop.
  const foldedLater = new Set(actions.filter((a) => a.street !== 'preflop' && a.type === 'fold').map((a) => a.playerId));
  return state.players.filter((p) => p.dealtIn && (!p.folded || foldedLater.has(p.playerId))).length > 2;
}

/** What the sampler needs for one recorded hero decision, using only what was known then. */
export function buildMultiwaySpot(
  payload: SavedHandPayload,
  decisionSeq: number,
  state: PokerState,
  types: Readonly<Record<string, OpponentType>> = {},
): MultiwaySpot {
  const decision = payload.recordedActions.find((a) => a.seq === decisionSeq);
  if (!decision) return { status: 'unsupported', reason: 'not_a_decision' };
  const preflopBefore = payload.recordedActions.filter((a) => a.street === 'preflop' && a.seq < decisionSeq);
  const limpedIn = new Set(preflopBefore.filter((a) => a.type === 'call').map((a) => a.playerId));
  const typeOf = (playerId: string): OpponentType =>
    types[playerId] ?? (state.street === 'preflop' && limpedIn.has(playerId) ? 'limper' : 'regular');
  const profiles = Object.fromEntries(state.players.map((p) => [p.playerId, OPPONENT_PRESETS[typeOf(p.playerId)]]));
  const played = asPlayed(decision, state, payload.heroPlayerId);
  const playedToBb =
    (played.type === 'bet' || played.type === 'raise' || played.type === 'all_in') && played.amountMilliBb !== undefined
      ? played.amountMilliBb / 1000
      : undefined;

  const mapped = multiwayFromState({
    state,
    heroId: payload.heroPlayerId,
    heroCards: payload.heroCards,
    profiles,
    preflopLines: preflopLinesOf(preflopBefore),
    allowHeadsUp: true,
    ...(playedToBb !== undefined ? { playedToBb } : {}),
  });
  if (mapped.kind === 'unsupported') return { status: 'unsupported', reason: mapped.reason };
  const seats = mapped.input.opponents.map((o) => ({
    playerId: o.id,
    positionLabel: state.players.find((p) => p.playerId === o.id)?.position ?? o.id,
    type: typeOf(o.id),
  }));
  return { status: 'ready', request: { kind: mapped.kind, input: mapped.input } as MultiwayRequest, seats, played };
}

/** An all-in is recorded without an amount: it is the rest of the stack, or just a call when that is not more. */
function asPlayed(decision: RecordedActionMeta, state: PokerState, heroPlayerId: string): RecordedActionMeta {
  const hero = state.players.find((p) => p.playerId === heroPlayerId);
  if (decision.type !== 'all_in' || !hero) return decision;
  const total = hero.streetContributionMilliBb + hero.currentStackMilliBb;
  return state.currentBetMilliBb > 0 && total <= state.currentBetMilliBb
    ? { ...decision, type: 'call' }
    : { ...decision, amountMilliBb: total };
}

function playedIndexOf(options: readonly MultiwayOption[], decision: RecordedActionMeta, preflop: boolean): number {
  const to = decision.amountMilliBb !== undefined ? decision.amountMilliBb / 1000 : null;
  const aggressive = decision.type === 'bet' || decision.type === 'raise' || decision.type === 'all_in';
  if (aggressive) {
    return options.findIndex(
      (o) => (o.action === 'bet' || o.action === 'raise') && to !== null && Math.abs((o.amountBb ?? 0) - to) < 0.05,
    );
  }
  const wanted = preflop && (decision.type === 'call' || decision.type === 'check') ? 'limp' : decision.type;
  return options.findIndex((o) => o.action === wanted);
}

function classListToComboRange(classes: readonly string[], board: readonly string[]): ComboRange {
  const freqs: Record<string, number> = {};
  for (const cls of classes) freqs[cls] = 1;
  return removeDeadCards(comboRangeFromClassFrequencies(freqs, []), board);
}

/**
 * Runs the native exact 3-player river solver for a 3-player river spot on desktop.
 * Returns null outside desktop, for non-river / non-3-player spots, or if the solver declines.
 */
export async function solveMultiwayRiverExact(
  spot: Extract<MultiwaySpot, { status: 'ready' }>,
): Promise<MultiwayExactRiver | null> {
  if (!isTauriDesktop() || spot.request.kind !== 'postflop') return null;
  const { input } = spot.request;
  if (input.board.length !== 5 || input.opponents.length !== 2 || input.facing.kind !== 'none') return null;
  const board = input.board as [string, string, string, string, string];
  const heroId = holdemComboIdForCards(input.heroCards);
  const heroClasses = classesForLine(OPPONENT_PRESETS.regular, 'raised');
  const heroRange = includeCombo(classListToComboRange(heroClasses, board), input.heroCards, 0.5).range;
  const oppRanges = input.opponents.map((o) => classListToComboRange(classesForLine(o.profile, o.preflopLine), board));
  const opp0 = oppRanges[0];
  const opp1 = oppRanges[1];
  if (!opp0 || !opp1) return null;
  const heroStack = Math.max(1, input.heroStackBb ?? 100);
  const opp0Stack = Math.max(1, input.opponents[0]?.stackBb ?? heroStack);
  const opp1Stack = Math.max(1, input.opponents[1]?.stackBb ?? heroStack);
  try {
    const solved = await solveRiverThreeNative({
      board,
      potBb: input.potBb,
      stacksBb: [heroStack, opp0Stack, opp1Stack],
      ranges: [heroRange, opp0, opp1],
      bets: [0.33, 0.75],
      raises: [1.0],
      raiseCap: 1,
      allIn: true,
      maxIterations: 200,
      targetGainPct: 0.5,
    });
    const rootNode = solved.nodes[0];
    const heroFreqs = solved.rootStrategy.byCombo.get(heroId);
    if (!rootNode || !heroFreqs) return null;
    return {
      options: rootNode.actionLabels.map((label, i) => ({
        label,
        freqPct: Math.round((heroFreqs[i] ?? 0) * 100),
      })),
      worstGainPctPot: Math.round(solved.worstGainPctPot * 100) / 100,
      reachShare: solved.rootStrategy.reachShare,
      passes: solved.passes,
    };
  } catch {
    return null;
  }
}

export async function judgeMultiway(spot: Extract<MultiwaySpot, { status: 'ready' }>): Promise<MultiwayVerdict> {
  const [response, exactThreeWayRiver] = await Promise.all([
    runMultiway(spot.request),
    solveMultiwayRiverExact(spot),
  ]);
  const { result } = response;
  const options: readonly MultiwayOption[] = result.options;
  const best = options[result.bestIndex]!;
  const tooClose = options.flatMap((o, i) =>
    best.evBb - o.evBb <= 2 * Math.hypot(best.standardErrorBb, o.standardErrorBb) ? [i] : [],
  );
  const equity =
    response.kind === 'postflop' && response.result.equity && spot.request.kind === 'postflop'
      ? equityFrom(response.result.equity, spot.request.input.opponents.map((o) => o.id))
      : null;
  return {
    ...(equity ? { equity } : {}),
    ...(exactThreeWayRiver ? { exactThreeWayRiver } : {}),
    options,
    bestIndex: result.bestIndex,
    tooClose,
    playedIndex: playedIndexOf(options, spot.played, response.kind === 'preflop'),
    samples: result.samples,
  };
}

const tenth = (value: number): number => Math.round(value * 10) / 10;

function equityFrom(
  equity: { readonly heroPct: number; readonly opponentPct: readonly number[] },
  ids: readonly string[],
): MultiwayEquity {
  return {
    heroPct: tenth(equity.heroPct),
    villainPct: Object.fromEntries(ids.map((id, i) => [id, tenth(equity.opponentPct[i] ?? 0)])),
  };
}

export interface MultiwayEquity {
  /** Hero's share of the pot if the hand were checked down, 0 to 100. */
  readonly heroPct: number;
  readonly villainPct: Readonly<Record<string, number>>;
}

/**
 * Equity against the same player types the options are priced with: each opponent holds the hands their
 * type would have after what they did before the flop. Postflop with nothing to call only: a bet or raise
 * narrows their hands, so that equity comes with the verdict instead.
 */
export async function multiwayEquity(
  spot: Extract<MultiwaySpot, { status: 'ready' }>,
  heroPlayerId: string,
  engine: EngineClient,
): Promise<MultiwayEquity | null> {
  if (spot.request.kind !== 'postflop' || spot.request.input.facing.kind !== 'none') return null;
  const { input } = spot.request;
  const dead = [...input.heroCards, ...input.board];
  const villains = input.opponents.map((o) => {
    const parsed = parsePlayerHandInput(classesForLine(o.profile, o.preflopLine).join(','), { deadCards: dead, engine });
    return parsed.ok && parsed.kind === 'range' ? { id: o.id, range: parsed.weightedRange } : null;
  });
  if (villains.some((v) => !v)) return null;
  const response = await engine.async.calculateEquity({
    schemaVersion: WEIGHTED_EQUITY_REQUEST_VERSION,
    board: [...input.board],
    deadCards: [],
    method: 'auto',
    samples: 6_000,
    players: [
      { id: heroPlayerId, kind: 'exact', cards: [...input.heroCards] },
      ...villains.map((v) => ({
        id: v!.id,
        kind: 'range' as const,
        range: v!.range,
        sourceRole: 'explicit_opponent_model' as const,
        sourceId: `player-type:${v!.id}`,
        weightSemantics: 'relative_combo_likelihood' as const,
      })),
    ],
  });
  if (!response.ok || !isWeightedResult(response.data)) return null;
  const pct = new Map(response.data.players.map((p) => [p.id, Math.round(p.equity * 1000) / 10]));
  return {
    heroPct: pct.get(heroPlayerId) ?? 0,
    villainPct: Object.fromEntries(villains.map((v) => [v!.id, pct.get(v!.id) ?? 0])),
  };
}
