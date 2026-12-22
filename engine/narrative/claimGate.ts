import { deepFreeze } from '../freeze';
import type { DecisionFacts, GatedClaim } from './facts';

/**
 * NL-F2: Deterministic Claim Gate.
 *
 * Enforces SOLVER_AMBITIONS §2.10:
 * - Never claims a mistake, a preference or closeness when the actions were not compared.
 * - Never claims a mistake or directional preference when the tier is `unavailable`,
 *   when sample size is below `minSamples`, or when `|evGapBb|` is within `measuredErrorBb`.
 * - Maps EV gap (as % of pot) to an honest wording scale (`costly` / `clear` / `small` / `close`)
 *   and never fabricates "blunder" labels from uncalibrated estimates.
 */
export function evaluateClaimGate(facts: DecisionFacts): GatedClaim {
  const compared = facts.evGapBb !== undefined && Number.isFinite(facts.evGapBb) && facts.bestAction !== undefined;
  const evGap = compared ? Math.max(0, facts.evGapBb!) : 0;
  const err = Math.max(0, Number.isFinite(facts.measuredErrorBb) ? facts.measuredErrorBb : 0);
  const pot = Math.max(0.5, Number.isFinite(facts.potBb) ? facts.potBb : 1);

  if (facts.tier === 'unavailable') {
    return deepFreeze({
      strength: 'insufficient',
      allowedToStatePreference: false,
      evGapBb: evGap,
      measuredErrorBb: err,
      tier: facts.tier,
      reasonCode: 'unavailable_tier',
    });
  }

  if (facts.mix) {
    return deepFreeze({
      strength: 'mix',
      allowedToStatePreference: false,
      evGapBb: evGap,
      measuredErrorBb: err,
      tier: facts.tier,
      reasonCode: 'mix_band',
    });
  }

  if (!compared) {
    return deepFreeze({
      strength: 'insufficient',
      allowedToStatePreference: false,
      evGapBb: 0,
      measuredErrorBb: err,
      tier: facts.tier,
      reasonCode: 'no_comparison',
    });
  }

  const minN = facts.minSamples ?? 0;
  if (facts.sampleSize !== undefined && minN > 0 && facts.sampleSize < minN) {
    return deepFreeze({
      strength: 'insufficient',
      allowedToStatePreference: false,
      evGapBb: evGap,
      measuredErrorBb: err,
      tier: facts.tier,
      reasonCode: 'insufficient_samples',
    });
  }

  // Must clear measured solver/model error band before stating a directional preference
  if (evGap <= err + 1e-6) {
    return deepFreeze({
      strength: 'close',
      allowedToStatePreference: false,
      evGapBb: evGap,
      measuredErrorBb: err,
      tier: facts.tier,
      reasonCode: err > 0 ? 'within_error_band' : 'close_mix',
    });
  }

  const gapPctPot = (evGap / pot) * 100;
  if (gapPctPot < 1.5) {
    return deepFreeze({
      strength: 'close',
      allowedToStatePreference: false,
      evGapBb: evGap,
      measuredErrorBb: err,
      tier: facts.tier,
      reasonCode: 'close_mix',
    });
  }

  if (gapPctPot < 5.0) {
    return deepFreeze({
      strength: 'small',
      allowedToStatePreference: true,
      evGapBb: evGap,
      measuredErrorBb: err,
      tier: facts.tier,
      reasonCode: 'small_edge',
    });
  }

  if (gapPctPot < 12.0 || facts.tier === 'estimated') {
    return deepFreeze({
      strength: 'clear',
      allowedToStatePreference: true,
      evGapBb: evGap,
      measuredErrorBb: err,
      tier: facts.tier,
      reasonCode: 'clear_edge',
    });
  }

  return deepFreeze({
    strength: 'costly',
    allowedToStatePreference: true,
    evGapBb: evGap,
    measuredErrorBb: err,
    tier: facts.tier,
    reasonCode: 'costly_mistake',
  });
}
