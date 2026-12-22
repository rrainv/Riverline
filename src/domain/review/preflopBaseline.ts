import { buildPreflopVerdict, type PreflopLadderFormat, type PreflopVerdict } from '../../engine-api';
import type { SavedHandPayload, TableRulesPresetId } from '../storage/types';

/** The recorded-hand presets are rake-free cash games; a new preset must say which tree it uses. */
const LADDER_FORMAT_BY_PRESET: Readonly<Record<TableRulesPresetId, PreflopLadderFormat>> = {
  six_max_100bb: 'cash_norake',
  home_game_50bb: 'cash_norake',
};

export function ladderFormatForPayload(payload: SavedHandPayload): PreflopLadderFormat {
  return LADDER_FORMAT_BY_PRESET[payload.tablePreset];
}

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
    format: ladderFormatForPayload(payload),
  });
}
