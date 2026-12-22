import type { RiverBetMenu } from './types';

/**
 * The bet menu the shipped neural model was trained and gated on (`golden_v2` in the Rust
 * crate: bets 33%, 75%, 125% of pot, one raise of 100%, raise cap 1, plus all-in).
 * `baseline-path.test.ts` checks that a tree built from this menu has the same node counts
 * as the Rust trees the gate ran on, so the two definitions cannot drift apart silently.
 */
export const GOLDEN_V2_ABSTRACTION_ID = 'golden_v2';

export const GOLDEN_V2_BET_MENU: RiverBetMenu = Object.freeze({
  betPcts: Object.freeze([0.33, 0.75, 1.25]),
  raisePcts: Object.freeze([1.0]),
  raiseCap: 1,
  includeAllIn: true,
});

/**
 * Smallest stack-to-pot ratio the neural turn model was trained on (`trainedSprMin` in its
 * manifest, 1/14). The flop tree turns any bet or raise that would be called leaving less than
 * this behind into an all-in, so the model is never asked about positions outside what it saw.
 */
export const GOLDEN_V2_MIN_LEAF_SPR = 1 / 14;

/** The `golden_v2` menu as used for the flop tree that goes to the neural model. */
export const GOLDEN_V2_FLOP_MENU: RiverBetMenu = Object.freeze({
  ...GOLDEN_V2_BET_MENU,
  minLeafSpr: GOLDEN_V2_MIN_LEAF_SPR,
});
