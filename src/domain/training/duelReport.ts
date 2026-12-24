import { deriveEffectivePotMilliBb } from '../review/reviewHelpers';
import type { DuelCompletedHandSummary } from './types';

/** The hand that played the biggest pot, split ones included; the earlier hand on a tie. */
export function biggestPotHand(
  hands: readonly DuelCompletedHandSummary[],
): DuelCompletedHandSummary | null {
  const potOf = (hand: DuelCompletedHandSummary) => deriveEffectivePotMilliBb(hand.savedPayload.pokerState);
  return hands.reduce<DuelCompletedHandSummary | null>(
    (best, hand) => (best === null || potOf(hand) > potOf(best) ? hand : best),
    null,
  );
}
