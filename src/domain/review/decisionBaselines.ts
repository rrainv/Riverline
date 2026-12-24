import type { EngineClient, PreflopVerdict } from '../../engine-api';
import { buildMultiwaySpot, isMultiwayDecision, type MultiwaySpot, type OpponentType } from './multiwayBaseline';
import { preflopVerdictForDecision } from './preflopBaseline';
import { unwrap } from './reviewHelpers';
import type { HeroDecisionRecord, ReviewSessionSnapshot } from './types';

/** Which baselines answer one decision. A two-player street after the flop has neither of these. */
export interface DecisionBaselines {
  readonly preflopVerdict: PreflopVerdict | null;
  readonly multiwaySpot: MultiwaySpot | null;
  readonly showMultiway: boolean;
}

export const NO_BASELINES: DecisionBaselines = { preflopVerdict: null, multiwaySpot: null, showMultiway: false };

/** The one place that decides how a hero decision is answered, for Review and for the recorder. */
export function baselinesForDecision(
  engine: EngineClient,
  snap: ReviewSessionSnapshot,
  decision: HeroDecisionRecord,
  types?: Readonly<Record<string, OpponentType>>,
): DecisionBaselines {
  const { payload } = snap.record;
  const { seq } = decision.actionMeta;
  // Several players: the two-player solvers do not apply, so the options are priced against player types.
  const state = unwrap(
    engine.sync.projectReplayState(snap.replaySource, decision.preActionFrameIndex),
    'projectReplayState',
  );
  // Only what came before counts, so the answer is the same while the hand is still being entered.
  const before = payload.recordedActions.filter((a) => a.seq < seq);
  const multiwaySpot = isMultiwayDecision(state, before, payload.heroPlayerId)
    ? buildMultiwaySpot(payload, seq, state, types)
    : null;
  return {
    preflopVerdict: decision.street === 'preflop' ? preflopVerdictForDecision(payload, seq) : null,
    multiwaySpot,
    // A limped pot the sampler does not price keeps only the preflop baseline.
    showMultiway: Boolean(multiwaySpot && (decision.street !== 'preflop' || multiwaySpot.status === 'ready')),
  };
}
