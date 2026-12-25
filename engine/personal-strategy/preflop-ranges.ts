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
  /** The players whose recorded call the tables rarely make: their range is an assumption. */
  readonly assumedCallers: readonly string[];
}

export interface PreflopRangesUnsupported {
  readonly status: 'unsupported';
  readonly reason: PreflopRangesUnsupportedReason;
}

export type PreflopRanges = PreflopRangesReady | PreflopRangesUnsupported;

/** Weight given to hero's own hand when the baseline never plays it, so a solver can answer. */
export const HERO_OUTSIDE_RANGE_WEIGHT = 0.02;

/**
 * A seat that calls with less than this share of the hands it plays is one that re-raises or folds. What
 * the table still calls there is the leftovers of its mixing (88, A8s, K9s), not what a caller holds.
 */
const CALLING_SEAT_SHARE = 1 / 3;
/** Fewer combinations than this calling (1.5% of all hands) say little about a caller either. */
const RARE_CALL_COMBOS = 20;
/** From this much borrowed, the range is called an assumption. */
const ASSUMED_FROM = 0.25;

/** Hands a player who just called has usually re-raised instead, kept at a part of their weight. */
const USUALLY_RERAISED: ReadonlySet<string> = new Set(['AA', 'KK', 'QQ', 'AKs', 'AKo']);
const USUALLY_RERAISED_SHARE = 0.25;

const combosOf = (handClass: string) => (handClass.length === 2 ? 6 : handClass.endsWith('s') ? 4 : 12);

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
 *
 * Many seats re-raise or fold and rarely just call, while real players call there all the time. The
 * rarer the table's call, the more of the hands it re-raises are assumed to have called.
 */
export function preflopRangeByClass(input: PlayerRangeInput): Record<string, number> | null {
  return playerRange(input)?.range ?? null;
}

type PlayerRangeInput = Pick<PreflopRangesInput, 'actions' | 'seatCount' | 'stackBb' | 'poolStyle' | 'format'> & {
  readonly positionLabel: string;
};

function playerRange(input: PlayerRangeInput): { range: Record<string, number>; assumedCall: boolean } | null {
  let assumedCall = false;
  const range: Record<string, number> = Object.fromEntries(PREFLOP_HAND_CLASSES.map((c) => [c, 1]));
  for (let i = 0; i < input.actions.length; i += 1) {
    const action = input.actions[i]!;
    if (action.type === 'fold' || action.positionLabel !== input.positionLabel) continue;
    const spot = classifyPreflopSpot(input.actions, i);
    if ('unsupported' in spot) return null;
    const result = queryPreflopSpot(spot, input.seatCount, input.stackBb, input.poolStyle, input.format);
    if (!result.available) return null;
    const kind = baselineKindOf(action.type);
    const shareOf = (c: string, k: typeof kind | 'raise') => (range[c] ?? 0) * (result.frequencies[c]?.[k] ?? 0);
    const next = Object.fromEntries(PREFLOP_HAND_CLASSES.map((c) => [c, shareOf(c, kind)]));
    if (kind === 'call') {
      const held = (k: 'call' | 'raise') => PREFLOP_HAND_CLASSES.reduce((sum, c) => sum + combosOf(c) * shareOf(c, k), 0);
      const calling = held('call');
      const enough = Math.max(RARE_CALL_COMBOS, CALLING_SEAT_SHARE * (calling + held('raise')));
      const borrowed = Math.max(0, 1 - calling / enough);
      if (borrowed >= ASSUMED_FROM) assumedCall = true;
      for (const c of PREFLOP_HAND_CLASSES) {
        next[c]! += borrowed * shareOf(c, 'raise') * (USUALLY_RERAISED.has(c) ? USUALLY_RERAISED_SHARE : 1);
      }
    }
    Object.assign(range, next);
  }
  return { range, assumedCall };
}

/**
 * Heads-up ranges at the flop, from the preflop baseline anchors. Each live player's range is
 * the product, over their own preflop actions, of the baseline frequency of that action for
 * each hand class (Bayes narrowing). Only public board cards are removed; pairwise card removal
 * against hero's private cards is handled inside the postflop solver so villain's equilibrium
 * is not distorted (bug 115). Estimated: the anchors are. More than two live players is not
 * modelled here.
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

  const assumedCallers: string[] = [];
  const classRanges = new Map<string, Record<string, number>>();
  for (const positionLabel of live) {
    const player = playerRange({ ...input, positionLabel });
    if (!player) return { status: 'unsupported', reason: 'unsupported_preflop_spot' };
    classRanges.set(positionLabel, player.range);
    if (player.assumedCall) assumedCallers.push(positionLabel);
  }

  const heroPos = input.heroPositionLabel;
  const villainPos = live.find((p) => p !== heroPos)!;
  const dead = input.board;

  const heroBase = removeDeadCards(
    comboRangeFromClassFrequencies(classRanges.get(heroPos)!, []),
    dead,
  );
  const heroWithHand = includeCombo(heroBase, input.heroCards, HERO_OUTSIDE_RANGE_WEIGHT);
  const villainRange = removeDeadCards(
    comboRangeFromClassFrequencies(classRanges.get(villainPos)!, []),
    dead,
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
    assumedCallers,
  };
}
