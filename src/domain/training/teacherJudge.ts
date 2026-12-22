/**
 * Asks the engine's teacher judge about a decision made in a drill or a duel. The sorting and every
 * number are the engine's; this only hands it the actions.
 */
import {
  judgementLine,
  judgePreflop,
  preflopActionsFromState,
  realizeExplanationCard,
  type NarrativeLocale,
  type NarrativeVoice,
  type PokerState,
  type PreflopJudgement,
  type PreflopVerdictAction,
  type TrainingDrillExercise,
} from '../../engine-api';
import { mixFromPreflop } from '../review/explanationFacts';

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
 * What the teacher says after a duel hand, or null to stay quiet: the first preflop decision of
 * yours that is worth a word. Easy decisions, and ones that follow the baseline with nothing more
 * to add, say nothing.
 */
export function duelNote(
  state: PokerState,
  heroCards: readonly [string, string],
  locale: NarrativeLocale,
  voice: NarrativeVoice,
): string | null {
  const hero = state.players.find((p) => p.playerId === 'hero');
  if (!hero) return null;
  const actions = preflopActionsFromState(state);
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
    if (!j || j.kind === 'obvious_followed') continue;
    const line = judgementLine(j, locale);
    if (line) return line;
    if (j.verdict.played === j.top) continue;
    const mix = mixFromPreflop(j.verdict);
    if (!mix) continue;
    const card = realizeExplanationCard(
      {
        street: 'preflop',
        heroHand: j.handClass,
        potBb: state.potMilliBb / 1000,
        chosenAction: actions[index]!.type,
        measuredErrorBb: 0,
        tier: 'estimated',
        mix,
      },
      { locale, voice, depth: 'standard' },
    );
    return `\u2066${j.handClass}\u2069: ${[card.layer1Rule, card.layer2Why].filter(Boolean).join(' ')}`;
  }
  return null;
}
