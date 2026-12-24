import type { PreflopSpotClass } from '../personal-strategy/preflop-pack';
import { positionsForTableSize, STRATEGY_TABLE_SIZES } from '../personal-strategy/context';
import type { StrategyTableSize } from '../personal-strategy/types';
import type { ActionMix, MixAction } from './blunder';

/**
 * Preflop decisions with an answer nobody disputes, written from poker facts and not from any
 * solver output. A policy that fails one of these is wrong in a way a player would notice at once.
 * The suite is the first line of the measured-fallback benchmark (`docs/plans/2026-12-21-post-beta-roadmap.md`, step 3).
 */
export interface ObviousPreflopDecision {
  readonly id: string;
  readonly rule: string;
  readonly tableSize: StrategyTableSize;
  readonly stackBb: number;
  readonly spotClass: PreflopSpotClass;
  readonly position: string;
  /** Raisers so far in order (none for first in). */
  readonly raisers: readonly string[];
  readonly handClass: string;
  /** Actions the hand must almost never take here. */
  readonly forbidden: readonly MixAction[];
  /** Largest share of `forbidden` actions allowed, in percent. */
  readonly maxForbiddenPct: number;
}

const DEPTHS = [20, 30, 40, 60, 100] as const;
const PREMIUMS = ['AA', 'KK', 'QQ', 'AKs', 'AKo'] as const;
const TOP_TWO = ['AA', 'KK'] as const;
const TRASH = ['72o', '82o', '92o', '32o', '42o', '83o'] as const;

/** Seats with so many players behind that trash is a fold: none at two or three players. */
function earlySeats(seats: readonly string[]): readonly string[] {
  return seats.slice(0, seats.length >= 8 ? 2 : seats.length >= 4 ? 1 : 0);
}

export function buildPreflopObviousSuite(): readonly ObviousPreflopDecision[] {
  const out: ObviousPreflopDecision[] = [];
  for (const tableSize of STRATEGY_TABLE_SIZES) {
    const seats = positionsForTableSize(tableSize);
    // Everyone who opens into at least two players, and the heads-up button.
    const openers = seats.slice(0, tableSize === 2 ? -1 : -2);
    for (const stackBb of DEPTHS) {
      // 1. A premium hand never folds when it is first in or facing a single open.
      for (const hand of PREMIUMS) {
        for (const position of seats.slice(0, -1)) {
          out.push({
            id: `rfi-premium-${tableSize}-${stackBb}-${position}-${hand}`,
            rule: 'a premium hand never folds first in',
            tableSize, stackBb, spotClass: 'preflop_rfi', position, raisers: [], handClass: hand,
            forbidden: ['fold'], maxForbiddenPct: 2,
          });
        }
        for (const opener of openers) {
          const later = seats.slice(seats.indexOf(opener) + 1);
          for (const position of later) {
            out.push({
              id: `open-premium-${tableSize}-${stackBb}-${opener}-${position}-${hand}`,
              rule: 'a premium hand never folds to a single open',
              tableSize, stackBb, spotClass: 'preflop_facing_open', position, raisers: [opener], handClass: hand,
              forbidden: ['fold'], maxForbiddenPct: 2,
            });
          }
        }
      }
      // 2. Trash never opens from the earliest seats.
      for (const hand of TRASH) {
        for (const position of earlySeats(seats)) {
          out.push({
            id: `rfi-trash-${tableSize}-${stackBb}-${position}-${hand}`,
            rule: 'trash never opens from the earliest seats',
            tableSize, stackBb, spotClass: 'preflop_rfi', position, raisers: [], handClass: hand,
            forbidden: ['raise', 'call'], maxForbiddenPct: 2,
          });
        }
      }
      // 3. Aces and kings never fold to a 3-bet as the opener.
      if (stackBb >= 30) {
        for (const hand of TOP_TWO) {
          for (const opener of openers) {
            for (const threeBettor of seats.slice(seats.indexOf(opener) + 1)) {
              out.push({
                id: `3bet-top-${tableSize}-${stackBb}-${opener}-${threeBettor}-${hand}`,
                rule: 'aces and kings never fold to a 3-bet',
                tableSize, stackBb, spotClass: 'preflop_facing_3bet', position: opener, raisers: [opener, threeBettor],
                handClass: hand, forbidden: ['fold'], maxForbiddenPct: 2,
              });
            }
          }
        }
      }
    }
  }
  return out;
}

/** Returns the policy's mix for a decision, or null when it has no answer (counted as a miss). */
export type PreflopPolicy = (d: ObviousPreflopDecision) => ActionMix | null;

export interface ObviousSuiteResult {
  readonly total: number;
  readonly answered: number;
  readonly failures: readonly { readonly decision: ObviousPreflopDecision; readonly mix: ActionMix; readonly forbiddenPct: number }[];
  readonly unanswered: number;
}

export function evaluateObviousSuite(
  suite: readonly ObviousPreflopDecision[],
  policy: PreflopPolicy,
): ObviousSuiteResult {
  const failures: ObviousSuiteResult['failures'][number][] = [];
  let answered = 0;
  for (const decision of suite) {
    const mix = policy(decision);
    if (!mix) continue;
    answered += 1;
    const forbiddenPct = 100 * decision.forbidden.reduce((sum, a) => sum + mix[a], 0);
    if (forbiddenPct > decision.maxForbiddenPct) failures.push({ decision, mix, forbiddenPct });
  }
  return { total: suite.length, answered, failures, unanswered: suite.length - answered };
}
