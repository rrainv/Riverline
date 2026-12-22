import {
  buildPreflopVerdict,
  judgePreflop,
  type PreflopJudgement,
  type PreflopLadderFormat,
  type PreflopVerdict,
} from '../../engine-api';
import type { SavedHandPayload, TableRulesPresetId } from '../storage/types';

/** The recorded-hand presets are rake-free cash games; a new preset must say which tree it uses. */
const LADDER_FORMAT_BY_PRESET: Readonly<Record<TableRulesPresetId, PreflopLadderFormat>> = {
  six_max_100bb: 'cash_norake',
  home_game_50bb: 'cash_norake',
};

export function ladderFormatForPayload(payload: SavedHandPayload): PreflopLadderFormat {
  return LADDER_FORMAT_BY_PRESET[payload.tablePreset];
}

function inputForDecision(payload: SavedHandPayload, actionSeq: number) {
  const preflop = payload.recordedActions.filter((a) => a.street === 'preflop');
  const decisionIndex = preflop.findIndex((a) => a.seq === actionSeq);
  if (decisionIndex < 0) return null;
  return {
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
  };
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
  const input = inputForDecision(payload, actionSeq);
  return input ? buildPreflopVerdict(input) : null;
}

/** The teacher judge's sorting of the same decision. */
export function preflopJudgementForDecision(
  payload: SavedHandPayload,
  actionSeq: number,
): PreflopJudgement | null {
  const input = inputForDecision(payload, actionSeq);
  return input ? judgePreflop(input) : null;
}
