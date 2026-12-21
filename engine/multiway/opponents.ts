import { PREFLOP_STRENGTH_ORDER } from './preflop-order';

/**
 * An opponent described by numbers a player knows from a HUD, not by a strategy table. Every number
 * is an assumption about that opponent: the screen lists them and the user can change them.
 */
export interface OpponentProfile {
  readonly id: string;
  readonly label: string;
  /** Share of all starting hands (0 to 1) the opponent plays, as the top of the preflop strength order. */
  readonly rangeShare: number;
  /** Share of those hands (top by strength on the board) that continue against a bet, per street. */
  readonly continueShare: Readonly<{ flop: number; turn: number; river: number }>;
  /** Share of the limped range that calls a raise to 4 bb after limping (preflop only). */
  readonly isoContinueShare: number;
  /** How much a bigger bet shrinks the continue share: 0 ignores size, 1 halves it at a pot-sized bet. */
  readonly sizeSensitivity: number;
  /** Share of the range that bets when checked to (the strongest hands). */
  readonly betShare: number;
  /** Share of that opponent's bets that are bluffs (hands from the weaker half of the range). */
  readonly bluffFraction: number;
}

export const OPPONENT_PRESETS: Readonly<Record<'station' | 'limper' | 'nit' | 'regular' | 'maniac', OpponentProfile>> =
  Object.freeze({
    station: {
      id: 'station', label: 'Calling station', rangeShare: 0.55,
      continueShare: { flop: 0.8, turn: 0.72, river: 0.65 }, sizeSensitivity: 0.1, betShare: 0.12, bluffFraction: 0.05, isoContinueShare: 0.85,
    },
    limper: {
      id: 'limper', label: 'Limper', rangeShare: 0.45,
      continueShare: { flop: 0.55, turn: 0.45, river: 0.4 }, sizeSensitivity: 0.5, betShare: 0.15, bluffFraction: 0.1, isoContinueShare: 0.7,
    },
    nit: {
      id: 'nit', label: 'Nit', rangeShare: 0.14,
      continueShare: { flop: 0.6, turn: 0.5, river: 0.45 }, sizeSensitivity: 0.8, betShare: 0.3, bluffFraction: 0.05, isoContinueShare: 0.35,
    },
    regular: {
      id: 'regular', label: 'Regular', rangeShare: 0.25,
      continueShare: { flop: 0.55, turn: 0.42, river: 0.36 }, sizeSensitivity: 0.7, betShare: 0.35, bluffFraction: 0.3, isoContinueShare: 0.45,
    },
    maniac: {
      id: 'maniac', label: 'Maniac', rangeShare: 0.6,
      continueShare: { flop: 0.65, turn: 0.58, river: 0.5 }, sizeSensitivity: 0.2, betShare: 0.55, bluffFraction: 0.5, isoContinueShare: 0.8,
    },
  } satisfies Record<string, OpponentProfile>);

/** Combos of one class (pairs 6, suited 4, offsuit 12). */
export function classCombos(label: string): number {
  return label.length === 2 ? 6 : label.endsWith('s') ? 4 : 12;
}

/**
 * The starting-hand classes an opponent plays: the strongest classes in the preflop order until
 * their combos reach `rangeShare` of the 1,326 possible. The class that crosses the line is included.
 */
export function rangeClasses(rangeShare: number): readonly string[] {
  const target = Math.max(0, Math.min(1, rangeShare)) * 1326;
  const out: string[] = [];
  let combos = 0;
  for (const label of PREFLOP_STRENGTH_ORDER) {
    if (combos >= target - 1e-9) break;
    out.push(label);
    combos += classCombos(label);
  }
  return out;
}

/**
 * Share of hands that continue against a bet of `betToPotRatio` times the pot: the base share for
 * the street, reduced as the bet grows past half the pot. Clamped to 0 to 1.
 */
export function effectiveContinueShare(
  profile: OpponentProfile,
  street: 'flop' | 'turn' | 'river',
  betToPotRatio: number,
): number {
  const base = profile.continueShare[street];
  const shrink = 1 - profile.sizeSensitivity * (betToPotRatio - 0.5);
  return Math.max(0, Math.min(1, base * shrink));
}
