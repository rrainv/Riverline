import { buildPreflopVerdict, type PreflopVerdict } from '../../engine-api';
import type { SavedHandPayload } from '../storage/types';

/**
 * Preflop baseline verdict for one recorded hero decision, or null when the action is
 * not a preflop action of this hand. The classification and every number come from the
 * engine; this only reshapes the recorded actions.
 */
export function preflopVerdictForDecision(
  payload: SavedHandPayload,
  actionSeq: number,
): PreflopVerdict | null {
  const preflop = payload.recordedActions.filter((a) => a.street === 'preflop');
  const decisionIndex = preflop.findIndex((a) => a.seq === actionSeq);
  if (decisionIndex < 0) return null;
  return buildPreflopVerdict({
    actions: preflop.map((a) => ({
      positionLabel: a.positionLabel,
      type: a.type,
      ...(a.amountMilliBb !== undefined ? { amountToMilliBb: a.amountMilliBb } : {}),
    })),
    decisionIndex,
    seatCount: payload.seatCount,
    stackBb: payload.startingStackBb,
    heroCards: payload.heroCards,
  });
}
