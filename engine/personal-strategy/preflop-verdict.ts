import { baselineBandFor, type BaselineBand } from '../baseline-band';
import { PREFLOP_HAND_CLASSES } from '../hand-class';
import {
  queryMultidimensionalPreflop,
  type MultidimensionalPreflopResult,
} from './preflop-interpolator';
import { LADDER_CALL_MARK, type PreflopLadderFormat } from './preflop-ladder';
import type { PreflopHandActionMix, PreflopPoolStyle, PreflopSpotClass } from './preflop-pack';
import type { StrategyTableSize } from './types';

/** One recorded preflop action, in order. Blinds are not actions. */
export interface PreflopVerdictAction {
  readonly positionLabel: string;
  readonly type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in';
  /** Raise-to amount in milli big blinds, when the action put chips in beyond a call. */
  readonly amountToMilliBb?: number;
}

export interface PreflopVerdictInput {
  /** Every recorded preflop action, in table order. */
  readonly actions: readonly PreflopVerdictAction[];
  /** Index into `actions` of the decision being judged. */
  readonly decisionIndex: number;
  readonly seatCount: StrategyTableSize;
  readonly stackBb: number;
  /** Hero's two hole cards, for example `['As', 'Kd']`. */
  readonly heroCards: readonly [string, string];
  readonly poolStyle?: PreflopPoolStyle;
  /** Rake and ante structure of the game; `cash_norake` unless stated. */
  readonly format?: PreflopLadderFormat;
}

export type PreflopVerdictAction3 = 'raise' | 'call' | 'fold';

export type PreflopVerdictBand = BaselineBand;

export type PreflopVerdictUnsupportedReason =
  | 'cold_three_bet'
  | 'cold_four_bet'
  | 'five_bet_or_more'
  | 'facing_all_in'
  | 'big_blind_option'
  | 'bad_input';

export interface PreflopVerdictReady {
  readonly status: 'ready';
  readonly tier: 'estimated';
  readonly spotClass: PreflopSpotClass;
  readonly position: string;
  readonly openerPosition: string | null;
  readonly handClass: string;
  readonly stackBb: number;
  readonly limpersCount: number;
  /** Players who called an open before hero acted, when the baseline had to leave them out. */
  readonly callersIgnored: number;
  readonly mix: PreflopHandActionMix;
  readonly played: PreflopVerdictAction3;
  /** Baseline frequency (0..100) of the action hero played. */
  readonly playedBaselinePct: number;
  readonly band: PreflopVerdictBand;
  readonly closeCall: boolean;
  readonly derivation: MultidimensionalPreflopResult['derivation'];
  readonly qualifier: string;
}

export interface PreflopVerdictUnsupported {
  readonly status: 'unsupported';
  readonly reason: PreflopVerdictUnsupportedReason;
}

export type PreflopVerdict = PreflopVerdictReady | PreflopVerdictUnsupported;

const RANKS = 'AKQJT98765432';

/** `['As','Kd']` becomes `AKo`; pairs become `QQ`. Returns null for malformed cards. */
export function handClassOfCards(cards: readonly [string, string]): string | null {
  const [a, b] = cards;
  if (!a || !b || a.length < 2 || b.length < 2) return null;
  const r0 = a[0]!.toUpperCase();
  const r1 = b[0]!.toUpperCase();
  if (RANKS.indexOf(r0) < 0 || RANKS.indexOf(r1) < 0) return null;
  if (r0 === r1) return `${r0}${r1}`;
  const suited = a[1]!.toLowerCase() === b[1]!.toLowerCase();
  const [hi, lo] = RANKS.indexOf(r0) < RANKS.indexOf(r1) ? [r0, r1] : [r1, r0];
  return `${hi}${lo}${suited ? 's' : 'o'}`;
}

function isRaise(type: PreflopVerdictAction['type']): boolean {
  return type === 'bet' || type === 'raise' || type === 'all_in';
}

function playedKind(type: PreflopVerdictAction['type']): PreflopVerdictAction3 {
  if (type === 'fold') return 'fold';
  if (type === 'call' || type === 'check') return 'call';
  return 'raise';
}

export interface PreflopSpotClassification {
  readonly spotClass: PreflopSpotClass;
  readonly position: string;
  /** The opener when the actor was not the opener; null otherwise. */
  readonly openerPosition: string | null;
  readonly limpersCount: number;
  /** Players who called an open before the actor acted. */
  readonly callers: number;
  readonly openSizeBb: number | null;
  readonly threeBetSizeBb: number | null;
  /** Positions of every raise before the decision, in order. */
  readonly raisers: readonly string[];
  /** Raisers and the callers between them, in order, callers marked with `*`. */
  readonly line: readonly string[];
}

/**
 * Names the preflop spot a recorded action was taken in. The same classification serves
 * the verdict (hero) and range tracking (every player), so there is one authority.
 */
export function classifyPreflopSpot(
  actions: readonly PreflopVerdictAction[],
  index: number,
): PreflopSpotClassification | { readonly unsupported: PreflopVerdictUnsupportedReason } {
  const decision = actions[index];
  if (!decision) return { unsupported: 'bad_input' };
  const before = actions.slice(0, index);
  const raisesBefore = before.filter((a) => isRaise(a.type));
  const raiseCount = raisesBefore.length;
  const openerPosition = raisesBefore[0]?.positionLabel ?? null;
  const actorIsOpener = openerPosition !== null && openerPosition === decision.positionLabel;

  let spotClass: PreflopSpotClass;
  let limpersCount = 0;
  let callers = 0;

  if (raiseCount === 0) {
    limpersCount = before.filter((a) => a.type === 'call').length;
    if (decision.positionLabel === 'BB') spotClass = 'preflop_bb_option';
    else spotClass = limpersCount > 0 ? 'preflop_facing_limp' : 'preflop_rfi';
  } else if (raiseCount === 1) {
    spotClass = 'preflop_facing_open';
    const openIndex = actions.indexOf(raisesBefore[0]!);
    callers = before.filter((a, i) => a.type === 'call' && i > openIndex).length;
  } else if (raiseCount === 2) {
    spotClass = 'preflop_facing_3bet';
  } else if (raiseCount === 3) {
    const actorThreeBet = raisesBefore[1]?.positionLabel === decision.positionLabel;
    if (!actorThreeBet) return { unsupported: 'cold_four_bet' };
    spotClass = 'preflop_facing_4bet';
  } else {
    return { unsupported: 'five_bet_or_more' };
  }

  const openMilli = raisesBefore[0]?.amountToMilliBb;
  const threeBetMilli = raisesBefore[1]?.amountToMilliBb;
  return {
    spotClass,
    position: decision.positionLabel,
    openerPosition: actorIsOpener ? null : openerPosition,
    limpersCount,
    callers,
    openSizeBb: openMilli != null ? openMilli / 1000 : null,
    threeBetSizeBb: threeBetMilli != null ? threeBetMilli / 1000 : null,
    raisers: raisesBefore.map((a) => a.positionLabel),
    line: before
      .slice(raisesBefore[0] ? before.indexOf(raisesBefore[0]) : before.length)
      .filter((a) => a.type === 'call' || isRaise(a.type))
      .map((a) => (a.type === 'call' ? `${a.positionLabel}${LADDER_CALL_MARK}` : a.positionLabel)),
  };
}

/** Baseline anchors for one classified spot. Every number comes from the interpolator. */
export function queryPreflopSpot(
  spot: PreflopSpotClassification,
  seatCount: number,
  stackBb: number,
  poolStyle: PreflopPoolStyle = 'standard',
  format: PreflopLadderFormat = 'cash_norake',
): MultidimensionalPreflopResult {
  return queryMultidimensionalPreflop({
    tableSize: seatCount,
    stackDepthBb: stackBb,
    spotClass: spot.spotClass,
    position: spot.position,
    openerPosition: spot.openerPosition,
    openSizeBb: spot.openSizeBb,
    threeBetSizeBb: spot.threeBetSizeBb,
    limpersCount: spot.limpersCount,
    poolStyle,
    format,
    raisers: spot.raisers,
    line: spot.line,
  });
}

/** How a recorded action maps onto the baseline's three-way mix. */
export function baselineKindOf(type: PreflopVerdictAction['type']): PreflopVerdictAction3 {
  return playedKind(type);
}

/**
 * Compares one recorded preflop decision with the preflop baseline anchors.
 * Every number comes from `queryMultidimensionalPreflop`; this only classifies the spot,
 * looks up the hero's hand class and bands the played action. Tier is always `estimated`
 * because the anchors are (see `preflop-interpolator.ts`).
 */
export function buildPreflopVerdict(input: PreflopVerdictInput): PreflopVerdict {
  const decision = input.actions[input.decisionIndex];
  const handClass = handClassOfCards(input.heroCards);
  if (!decision || !handClass || !PREFLOP_HAND_CLASSES.includes(handClass)) {
    return { status: 'unsupported', reason: 'bad_input' };
  }
  const spot = classifyPreflopSpot(input.actions, input.decisionIndex);
  if ('unsupported' in spot) return { status: 'unsupported', reason: spot.unsupported };

  // An all-in may be recorded without its size; it is then the whole stack.
  const actions = input.actions.map((a) =>
    a.type === 'all_in' && a.amountToMilliBb === undefined ? { ...a, amountToMilliBb: input.stackBb * 1000 } : a,
  );
  const sized = classifyPreflopSpot(actions, input.decisionIndex) as PreflopSpotClassification;
  const result = queryPreflopSpot(sized, input.seatCount, input.stackBb, input.poolStyle, input.format);
  if (!result.available && spot.spotClass === 'preflop_facing_3bet') return { status: 'unsupported', reason: 'cold_three_bet' };
  if (!result.available && spot.spotClass === 'preflop_bb_option') return { status: 'unsupported', reason: 'big_blind_option' };
  const mix = result.frequencies[handClass];
  if (!result.available || !mix) return { status: 'unsupported', reason: 'bad_input' };
  // A spot solved with a sized raise must not answer an all-in: it would advise raising a jam.
  const lastRaise = actions.slice(0, input.decisionIndex).filter((a) => isRaise(a.type)).at(-1);
  const facingAllIn =
    lastRaise !== undefined &&
    (lastRaise.type === 'all_in' || (lastRaise.amountToMilliBb ?? 0) >= 0.8 * input.stackBb * 1000);
  if (facingAllIn && !result.answersAllIn) return { status: 'unsupported', reason: 'facing_all_in' };

  const played = playedKind(decision.type);
  const playedBaselinePct = Math.round(mix[played] * 1000) / 10;
  return {
    status: 'ready',
    tier: 'estimated',
    spotClass: spot.spotClass,
    position: decision.positionLabel,
    openerPosition: spot.openerPosition,
    handClass,
    stackBb: input.stackBb,
    limpersCount: spot.limpersCount,
    callersIgnored: result.countsCallers ? 0 : spot.callers,
    mix,
    played,
    playedBaselinePct,
    band: baselineBandFor(playedBaselinePct),
    closeCall: result.closeCallHandClasses.includes(handClass),
    derivation: result.derivation,
    qualifier: result.qualifier,
  };
}
