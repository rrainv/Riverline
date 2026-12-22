/**
 * Asks the engine's teacher judge about a decision made in a drill or a duel. The sorting and every
 * number are the engine's; this only hands it the actions.
 */
import {
  judgePreflop,
  preflopActionsFromState,
  teacherText,
  type NarrativeLocale,
  type PokerState,
  type PreflopJudgement,
  type PreflopVerdictAction,
  type TrainingDrillExercise,
} from '../../engine-api';

export function drillJudgement(
  ex: TrainingDrillExercise,
  chosen: PreflopVerdictAction['type'],
): PreflopJudgement | null {
  if (ex.pokerState.street !== 'preflop') return null;
  const actions = preflopActionsFromState(ex.pokerState);
  actions.push({ positionLabel: ex.heroPosition, type: chosen });
  return judgePreflop({
    actions,
    decisionIndex: actions.length - 1,
    seatCount: ex.tableSize,
    stackBb: ex.stackDepthBb,
    heroCards: ex.heroCards,
    format: 'cash_norake',
  });
}

/**
 * What the teacher says after a duel hand, or null to stay quiet. Easy decisions say nothing. Among
 * your preflop decisions it speaks about the first one that left the baseline, else the first one
 * with something to add.
 */
export function duelNote(
  state: PokerState,
  heroCards: readonly [string, string],
  locale: NarrativeLocale,
): string | null {
  const hero = state.players.find((p) => p.playerId === 'hero');
  if (!hero) return null;
  const actions = preflopActionsFromState(state);
  const worthSaying: PreflopJudgement[] = [];
  for (let index = 0; index < actions.length; index += 1) {
    if (actions[index]!.positionLabel !== hero.position) continue;
    const j = judgePreflop({
      actions,
      decisionIndex: index,
      seatCount: 2,
      stackBb: hero.startingStackMilliBb / 1000,
      heroCards,
      format: 'cash_norake',
    });
    if (j && j.kind !== 'obvious_followed') worthSaying.push(j);
  }
  const pick = worthSaying.find((j) => j.verdict.played !== j.top) ?? worthSaying[0];
  return pick ? teacherText(pick, locale) : null;
}
