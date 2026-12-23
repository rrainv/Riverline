import {
  actsLaterAfterFlop,
  classesForLine,
  handClassOfCards,
  OPPONENT_PRESETS,
  preflopLinesOf,
  preflopRangeByClass,
} from '../../engine-api';
import type { PokerState } from '../../../engine';
import { formatRangeText } from '../shorthand';
import type { SavedHandPayload } from '../storage/types';
import { ladderFormatForPayload } from './preflopBaseline';
import { extractStreetFacts, type StreetFacts } from './streetBaseline';
import type { CounterfactualRangeId, ReplayFrameMeta } from './types';

export type AssumedRangeId = Exclude<CounterfactualRangeId, 'showed'>;

const PROFILE = {
  tight: OPPONENT_PRESETS.nit,
  standard: OPPONENT_PRESETS.regular,
  loose: OPPONENT_PRESETS.maniac,
} as const;

/** Hero's own hand is kept in hero's range at least this often, so a solver can answer for it. */
const HERO_LEAST_SHARE = 0.02;

const textOf = (classes: readonly string[]) => formatRangeText(Object.fromEntries(classes.map((c) => [c, 1])));

/** What each kind of player holds when nothing is known about how they played. */
export function assumedRangeText(id: AssumedRangeId): string {
  return textOf(classesForLine(PROFILE[id]));
}

/** Shares of each hand class the preflop tables give a player who acted as recorded before `beforeSeq`. */
function tableRange(payload: SavedHandPayload, positionLabel: string, beforeSeq: number) {
  return preflopRangeByClass({
    actions: payload.recordedActions
      .filter((a) => a.street === 'preflop' && a.seq < beforeSeq)
      .map((a) => ({
        positionLabel: a.positionLabel,
        type: a.type,
        ...(a.amountMilliBb !== undefined ? { amountToMilliBb: a.amountMilliBb } : {}),
      })),
    seatCount: payload.seatCount,
    stackBb: payload.startingStackBb,
    positionLabel,
    format: ladderFormatForPayload(payload),
  });
}

/**
 * The range assumed for one player from what they did before the flop, using only actions recorded
 * before `beforeSeq`. "Standard" is what the preflop tables play that way, the same range the baseline
 * solves start from. "Tight" is what a nit plays that way, "loose" what a maniac does on top of the
 * standard range. Without a table for the spot, standard is the regular's hands.
 */
export function assumedRangeFromPlay(
  id: AssumedRangeId,
  payload: SavedHandPayload,
  player: { readonly playerId: string; readonly positionLabel: string },
  beforeSeq = Infinity,
): string {
  const lines = preflopLinesOf(payload.recordedActions.filter((a) => a.street === 'preflop' && a.seq < beforeSeq));
  const typed = classesForLine(PROFILE[id], lines[player.playerId]);
  if (id === 'tight') return textOf(typed);
  const table = tableRange(payload, player.positionLabel, beforeSeq);
  if (!table || !formatRangeText(table)) return textOf(typed);
  if (id === 'standard') return formatRangeText(table);
  return formatRangeText({ ...table, ...Object.fromEntries(typed.map((c) => [c, 1])) });
}

export interface StreetSolverSpot {
  readonly facts: StreetFacts;
  readonly oopRangeText: string;
  readonly ipRangeText: string;
}

/**
 * One street of a recorded hand as a solver takes it: pot and stacks when the street starts, each
 * player in their real position with the range their preflop play gives. Null unless exactly two
 * players see the street with chips behind.
 */
export function solverSpotForStreet(
  payload: SavedHandPayload,
  frames: readonly ReplayFrameMeta[],
  stateAtFrame: (frameIndex: number) => PokerState,
  street: ReplayFrameMeta['street'],
  villainRangeText?: string,
): StreetSolverSpot | null {
  const frame = frames.find((f) => f.street === street && (f.boardAdded?.length ?? 0) > 0);
  if (!frame) return null;
  const live = stateAtFrame(frame.index).players.filter((p) => p.dealtIn && !p.folded);
  const hero = live.find((p) => p.playerId === payload.heroPlayerId);
  const villain = live.find((p) => p.playerId !== payload.heroPlayerId);
  const heroClass = handClassOfCards(payload.heroCards);
  if (live.length !== 2 || !hero || !villain || !heroClass) return null;
  const heroIsOop = actsLaterAfterFlop(villain.position, hero.position);
  const extracted = extractStreetFacts(payload, frames, stateAtFrame, heroIsOop ? hero.position : villain.position);
  const facts = extracted.ok ? extracted.facts.find((f) => f.street === street) : undefined;
  if (!facts) return null;
  const seat = (p: typeof hero) => ({ playerId: p.playerId, positionLabel: p.position });
  const villainText = villainRangeText || assumedRangeFromPlay('standard', payload, seat(villain));
  const shares = tableRange(payload, hero.position, Infinity);
  const heroText = shares
    ? formatRangeText({ ...shares, [heroClass]: Math.max(HERO_LEAST_SHARE, shares[heroClass] ?? 0) })
    : assumedRangeFromPlay('standard', payload, seat(hero));
  return {
    facts,
    oopRangeText: heroIsOop ? heroText : villainText,
    ipRangeText: heroIsOop ? villainText : heroText,
  };
}
