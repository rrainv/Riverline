import {
  multiwayFromState,
  OPPONENT_PRESETS,
  preflopLinesOf,
  runMultiway,
  type MultiwayRequest,
  type MultiwayUnsupportedReason,
} from '../../engine-api';
import type { PokerState } from '../../../engine';
import type { RecordedActionMeta, SavedHandPayload } from '../storage/types';

export type OpponentType = keyof typeof OPPONENT_PRESETS;
export const OPPONENT_TYPES = ['station', 'limper', 'nit', 'regular', 'maniac'] as const satisfies readonly OpponentType[];

export interface MultiwaySeat {
  readonly playerId: string;
  readonly positionLabel: string;
  readonly type: OpponentType;
}

export type MultiwaySpot =
  | { readonly status: 'ready'; readonly request: MultiwayRequest; readonly seats: readonly MultiwaySeat[] }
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

export interface MultiwayVerdict {
  readonly options: readonly MultiwayOption[];
  readonly bestIndex: number;
  /** Options within twice their combined sampling error of the best one, the best included. */
  readonly tooClose: readonly number[];
  /** The recorded action among the options, or -1 when it is not one that is priced. */
  readonly playedIndex: number;
  readonly samples: number;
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
  const playedToBb =
    (decision.type === 'bet' || decision.type === 'raise' || decision.type === 'all_in') && decision.amountMilliBb !== undefined
      ? decision.amountMilliBb / 1000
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
  return { status: 'ready', request: { kind: mapped.kind, input: mapped.input } as MultiwayRequest, seats };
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

export async function judgeMultiway(
  spot: Extract<MultiwaySpot, { status: 'ready' }>,
  decision: RecordedActionMeta,
): Promise<MultiwayVerdict> {
  const response = await runMultiway(spot.request);
  const { result } = response;
  const options: readonly MultiwayOption[] = result.options;
  const best = options[result.bestIndex]!;
  const tooClose = options.flatMap((o, i) =>
    best.evBb - o.evBb <= 2 * Math.hypot(best.standardErrorBb, o.standardErrorBb) ? [i] : [],
  );
  return {
    options,
    bestIndex: result.bestIndex,
    tooClose,
    playedIndex: playedIndexOf(options, decision, response.kind === 'preflop'),
    samples: result.samples,
  };
}
