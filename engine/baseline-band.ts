/** How far a played action is from the baseline mix. Provisional thresholds. */
export type BaselineBand = 'close' | 'differs' | 'far';

/**
 * Provisional bands on the baseline's own frequency for the action played (percent).
 * At least CLOSE_MIN: the baseline plays that action often enough that it is close.
 * Below DIFFERS_MIN: far. Between: differs. Not yet derived from a measured error;
 * revisit once the blunder-rate benchmark exists. One set for every street.
 */
export const BASELINE_CLOSE_MIN_PCT = 25;
export const BASELINE_DIFFERS_MIN_PCT = 8;

export function baselineBandFor(pct: number): BaselineBand {
  if (pct >= BASELINE_CLOSE_MIN_PCT) return 'close';
  if (pct >= BASELINE_DIFFERS_MIN_PCT) return 'differs';
  return 'far';
}
