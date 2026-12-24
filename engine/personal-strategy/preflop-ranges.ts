import { PREFLOP_HAND_CLASSES } from '../hand-class';
import { comboRangeFromClassFrequencies, includeCombo, removeDeadCards, type ComboRange } from '../range-tracker';
import {
  baselineKindOf,
  classifyPreflopSpot,
  handClassOfCards,
  queryPreflopSpot,
  type PreflopVerdictAction,
} from './preflop-verdict';
import type { PreflopLadderFormat } from './preflop-ladder';
import type { PreflopPoolStyle } from './preflop-pack';
import type { StrategyTableSize } from './types';

export interface PreflopRangesInput {
  readonly actions: readonly PreflopVerdictAction[];
  readonly seatCount: StrategyTableSize;
  readonly stackBb: number;
  readonly heroPositionLabel: string;
  readonly heroCards: readonly [string, string];
  /** Flop cards. They are dead for both ranges. */
  readonly board: readonly string[];
  readonly poolStyle?: PreflopPoolStyle;
  readonly format?: PreflopLadderFormat;
}

export type PreflopRangesUnsupportedReason = 'multiway' | 'unsupported_preflop_spot' | 'bad_input';

export interface PreflopRangesReady {
  readonly status: 'ready';
  readonly tier: 'estimated';
  readonly oopPosition: string;
  readonly ipPosition: string;
  readonly heroIsOop: boolean;
  readonly oopRange: ComboRange;
  readonly ipRange: ComboRange;
  /** True when hero's actual hand had no weight in the baseline range and was added. */
  readonly heroOutsideBaselineRange: boolean;
}

export interface PreflopRangesUnsupported {
  readonly status: 'unsupported';
  readonly reason: PreflopRangesUnsupportedReason;
}

export type PreflopRanges = PreflopRangesReady | PreflopRangesUnsupported;

/** Weight given to hero's own hand when the baseline never plays it, so a solver can answer. */
export const HERO_OUTSIDE_RANGE_WEIGHT = 0.02;

/** Postflop acting order, earliest first. The later of two live players is in position. */
const POSTFLOP_ORDER = ['SB', 'BB', 'UTG', 'UTG+1', 'UTG+2', 'MP', 'LJ', 'HJ', 'CO', 'BTN'] as const;

/** Whether the player at `a` acts after the player at `b` on the flop, turn and river. */
export function actsLaterAfterFlop(a: string, b: string): boolean {
  return POSTFLOP_ORDER.indexOf(a as (typeof POSTFLOP_ORDER)[number]) >
    POSTFLOP_ORDER.indexOf(b as (typeof POSTFLOP_ORDER)[number]);
}

/**
 * How often the baseline holds each hand class after one player's own recorded preflop actions: the
 * product, over those actions, of the baseline frequency of that action (Bayes narrowing). A player
 * who has not acted yet can hold anything. Null when a table is missing for one of the actions.
 */
export function preflopRangeByClass(
  input: Pick<PreflopRangesInput, 'actions' | 'seatCount' | 'stackBb' | 'poolStyle' | 'format'> & {
    readonly positionLabel: string;
  },
): Record<string, number> | null {
  const range: Record<string, number> = Object.fromEntries(PREFLOP_HAND_CLASSES.map((c) => [c, 1]));
  for (let i = 0; i < input.actions.length; i += 1) {
    const action = input.actions[i]!;
    if (action.type === 'fold' || action.positionLabel !== input.positionLabel) continue;
    const spot = classifyPreflopSpot(input.actions, i);
    if ('unsupported' in spot) return null;
    const result = queryPreflopSpot(spot, input.seatCount, input.stackBb, input.poolStyle, input.format);
    if (!result.available) return null;
    const kind = baselineKindOf(action.type);
    for (const c of PREFLOP_HAND_CLASSES) range[c] = (range[c] ?? 0) * (result.frequencies[c]?.[kind] ?? 0);
  }
  return range;
}

/**
 * Heads-up ranges at the flop, from the preflop baseline anchors. Each live player's range is
 * the product, over their own preflop actions, of the baseline frequency of that action for
 * each hand class (Bayes narrowing). Hero's cards are removed from the opponent's range.
 * Estimated: the anchors are. More than two live players is not modelled here.
 */
export function buildPreflopRangesAtFlop(input: PreflopRangesInput): PreflopRanges {
  const heroClass = handClassOfCards(input.heroCards);
  if (!heroClass) return { status: 'unsupported', reason: 'bad_input' };

  const lastAction = new Map<string, PreflopVerdictAction['type']>();
  for (const a of input.actions) lastAction.set(a.positionLabel, a.type);
  const live = [...lastAction.entries()].filter(([, type]) => type !== 'fold').map(([pos]) => pos);
  if (live.length !== 2 || !live.includes(input.heroPositionLabel)) {
    return { status: 'unsupported', reason: live.length > 2 ? 'multiway' : 'bad_input' };
  }

  const classRanges = new Map<string, Record<string, number>>();
  for (const positionLabel of live) {
    const range = preflopRangeByClass({ ...input, positionLabel });
    if (!range) return { status: 'unsupported', reason: 'unsupported_preflop_spot' };
    classRanges.set(positionLabel, range);
  }

  const heroPos = input.heroPositionLabel;
  const villainPos = live.find((p) => p !== heroPos)!;
  const heroDead = input.board;
  const villainDead = [...input.board, ...input.heroCards];

  const heroBase = removeDeadCards(
    comboRangeFromClassFrequencies(classRanges.get(heroPos)!, []),
    heroDead,
  );
  const heroWithHand = includeCombo(heroBase, input.heroCards, HERO_OUTSIDE_RANGE_WEIGHT);
  const villainRange = removeDeadCards(
    comboRangeFromClassFrequencies(classRanges.get(villainPos)!, []),
    villainDead,
  );

  const heroIsOop = actsLaterAfterFlop(villainPos, heroPos);
  return {
    status: 'ready',
    tier: 'estimated',
    oopPosition: heroIsOop ? heroPos : villainPos,
    ipPosition: heroIsOop ? villainPos : heroPos,
    heroIsOop,
    oopRange: heroIsOop ? heroWithHand.range : villainRange,
    ipRange: heroIsOop ? villainRange : heroWithHand.range,
    heroOutsideBaselineRange: heroWithHand.added,
  };
}
