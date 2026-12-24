import type { PokerState } from '../../../engine';
import type { TrainingDrillTarget } from '../../engine-api';
import type { SavedHandPayload } from '../storage/types';
import type { ExternalSandboxSpotInput } from '../training';
import type { HeroDecisionRecord } from './types';

/** Differences below this are rounding, not chips owed. */
const OWED_EPSILON_BB = 0.05;

const isRaise = (type: string) => type === 'bet' || type === 'raise' || type === 'all_in';

/**
 * The preflop drill that asks the question of this decision, or null when no drill does: after the flop
 * the drills deal other hands and boards, and none covers the big blind option.
 */
export function drillTargetForDecision(
  payload: SavedHandPayload,
  decision: HeroDecisionRecord,
): TrainingDrillTarget | null {
  if (decision.street !== 'preflop') return null;
  const raises = payload.recordedActions.filter(
    (a) => a.street === 'preflop' && a.seq < decision.actionMeta.seq && isRaise(a.type),
  ).length;
  if (raises === 0) return decision.actionMeta.positionLabel === 'BB' ? null : 'preflop_rfi';
  if (raises === 1) return 'preflop_facing_open';
  return raises === 2 ? 'preflop_facing_3bet' : null;
}

/**
 * One recorded decision as a sandbox spot: hero's cards, the board, the pot, the bet to answer and the
 * stacks as they were before hero acted. `before` is the table at that moment.
 */
export function sandboxSpotForDecision(
  payload: SavedHandPayload,
  decision: HeroDecisionRecord,
  before: PokerState,
): ExternalSandboxSpotInput {
  const stackOf = (playerId: string) =>
    (before.players.find((p) => p.playerId === playerId)?.currentStackMilliBb ?? 0) / 1000;
  // Blinds and preflop raises are not bets the sandbox can stage; there the pot says it all.
  const owed = decision.street === 'preflop' ? 0 : decision.callEconomics.callCommitmentMilliBb / 1000;
  const toCallBb = owed > OWED_EPSILON_BB ? owed : 0;
  // The sandbox gives both players one stack, measured before the bet: the shorter one decides.
  const villainStackBb = toCallBb + Math.max(0, ...decision.villainIds.map(stackOf));
  return {
    heroCards: payload.heroCards,
    board: decision.boardAtDecision,
    // Facing a bet bigger than hero's stack, only the part hero can match is in play.
    potBb:
      toCallBb > 0
        ? decision.callEconomics.actorContestablePotAfterCallMilliBb / 1000 - toCallBb
        : decision.potBeforeDecisionMilliBb / 1000,
    stackBb: Math.min(stackOf(payload.heroPlayerId), villainStackBb),
    ...(toCallBb > 0 ? { toCallBb } : {}),
    position: decision.actionMeta.positionLabel,
    playersInPot: decision.livePlayerIds.length,
  };
}
