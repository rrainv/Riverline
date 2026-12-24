import {
  WEIGHTED_EQUITY_REQUEST_VERSION,
  type DispatchedEquityResult,
  type EngineChannel,
  type EngineClient,
} from '../../engine-api';
import { parsePlayerHandInput } from '../shorthand';
import { assumedRangeFromPlay, assumedRangeText, type AssumedRangeId } from './assumedRange';
import { buildCounterfactualRangeSpec, isWeightedResult, roundToTenth, unwrap } from './reviewHelpers';
import type { DecisionEquityEvaluation, HeroDecisionRecord, ReviewSessionSnapshot } from './types';

type EquityChannel = EngineChannel<DispatchedEquityResult>;

/**
 * Hero's equity at one decision against a range assumed for the opponent. `start` is what is known at
 * once; `finish` works out the equity, or is null when there is none to work out.
 */
export function assumedRangeEvaluation(
  engine: EngineClient,
  snap: ReviewSessionSnapshot,
  decision: HeroDecisionRecord,
  mode: AssumedRangeId,
): {
  readonly start: DecisionEquityEvaluation;
  readonly finish: ((channel: EquityChannel) => Promise<DecisionEquityEvaluation | null>) | null;
} {
  const { payload } = snap.record;
  const primaryVillainId =
    decision.villainIds.find((id) => Boolean(snap.revealedVillainCardsById[id])) ?? decision.villainIds[0] ?? null;
  const primaryVillainPlayer = payload.pokerState.players.find((p) => p.playerId === primaryVillainId);
  const rangeDeadCards = [...payload.heroCards, ...decision.boardAtDecision];
  const rangeText =
    primaryVillainId && primaryVillainPlayer
      ? assumedRangeFromPlay(
          mode,
          payload,
          { playerId: primaryVillainId, positionLabel: primaryVillainPlayer.position },
          decision.actionMeta.seq,
        )
      : assumedRangeText(mode);
  const parsedRange = parsePlayerHandInput(rangeText, {
    deadCards: rangeDeadCards,
    engine,
  });
  const spec = buildCounterfactualRangeSpec(engine, mode, rangeText, rangeDeadCards);
  // The word "mistake" is earned only by exact known-cards maths, never by an assumed range.
  const none: DecisionEquityEvaluation = {
    decisionIndex: decision.decisionIndex,
    mode,
    tier: 'unavailable',
    detailKey: 'unavailable',
    trials: null,
    heroEquityPct: null,
    villainEquityPct: null,
    requiredEquityPct: decision.requiredEquityPct,
    deltaVsRequiredPct: null,
    villainRangeSpec: spec,
    villainPositionLabel: primaryVillainPlayer?.position ?? null,
    villainRevealedCards: null,
    isMathMistake: false,
    isLoading: false,
  };
  if (!parsedRange.ok || parsedRange.kind !== 'range' || !spec || spec.eligibleCombos === 0 || !primaryVillainId) {
    return { start: none, finish: null };
  }

  const start: DecisionEquityEvaluation = {
    ...none,
    tier: 'estimated',
    detailKey: 'opponent_assumption',
    isLoading: true,
  };
  const range = parsedRange.weightedRange;

  const finish = async (channel: EquityChannel): Promise<DecisionEquityEvaluation | null> => {
    const resp = await channel.run((callOptions) =>
      engine.async.calculateEquity(
        {
          schemaVersion: WEIGHTED_EQUITY_REQUEST_VERSION,
          board: [...decision.boardAtDecision],
          deadCards: [],
          method: 'auto',
          samples: 6_000,
          players: [
            {
              id: payload.heroPlayerId,
              kind: 'exact',
              cards: [...payload.heroCards],
            },
            {
              id: primaryVillainId,
              kind: 'range',
              range,
              sourceRole: 'explicit_opponent_model',
              sourceId: `counterfactual:${mode}`,
              weightSemantics: 'relative_combo_likelihood',
            },
            ...decision.villainIds
              .filter((vid) => vid !== primaryVillainId)
              .map((vid) => ({ id: vid, kind: 'uniform_unknown' as const })),
          ],
        },
        callOptions,
      ),
    );

    if (!resp) return null;
    if (!resp.ok || !isWeightedResult(resp.data)) {
      return { ...start, tier: 'unavailable', detailKey: 'unavailable', isLoading: false };
    }

    const playersList = resp.data.players;
    const heroRes = playersList.find((p) => p.id === payload.heroPlayerId);
    const villainRes = playersList.find((p) => p.id === primaryVillainId);
    const villainPct = villainRes ? roundToTenth(villainRes.equity * 100) : null;
    const additionalVillains = decision.villainIds
      .filter((vid) => vid !== primaryVillainId)
      .map((vid) => {
        const pRes = playersList.find((p) => p.id === vid);
        const pPlayer = payload.pokerState.players.find((p) => p.playerId === vid);
        return {
          playerId: vid,
          positionLabel: pPlayer?.position ?? vid,
          equityPct: pRes ? roundToTenth(pRes.equity * 100) : 0,
          revealedCards: null,
        };
      });
    const isCallAction =
      decision.facingBet &&
      (decision.actionMeta.type === 'call' || decision.actionMeta.type === 'all_in');
    const priceCmp = unwrap(
      engine.sync.compareCallEquityToRequired({
        heroEquityFraction: heroRes ? heroRes.equity : null,
        requiredEquityFraction:
          decision.facingBet ? decision.callEconomics.requiredRawEquity : null,
        isCallAction,
        isExact: false,
      }),
      'compareCallEquityToRequired',
    );

    return {
      ...start,
      trials: resp.data.trials,
      heroEquityPct: priceCmp.heroEquityPct,
      villainEquityPct: villainPct,
      requiredEquityPct: priceCmp.requiredEquityPct ?? decision.requiredEquityPct,
      deltaVsRequiredPct: priceCmp.deltaVsRequiredPct,
      additionalVillains,
      rangeSampled: resp.data.method !== 'exact',
      isLoading: false,
    };
  };
  return { start, finish };
}
