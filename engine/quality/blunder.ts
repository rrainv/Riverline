import { baselineBandFor, type BaselineBand } from '../baseline-band';

/** Raise, call (or check) and fold shares of one decision, summing to 1. */
export interface ActionMix {
  readonly raise: number;
  readonly call: number;
  readonly fold: number;
}

export type MixAction = keyof ActionMix;

/** One decision for one hand, judged against a reference mix. */
export interface BlunderCase {
  /** How much this case counts, for example the number of combos of the hand class. */
  readonly weight: number;
  /** What the policy under test says to do. */
  readonly policy: ActionMix;
  /** What the reference (a solved tree, or an exact solve) does. */
  readonly reference: ActionMix;
  /** Groups the case in a report, for example `rfi|BTN|100`. */
  readonly group?: string;
}

export interface BlunderSummary {
  readonly cases: number;
  readonly weight: number;
  /** Share of weight where the policy's recommended action is "far" from the reference (the blunder rate). */
  readonly farRate: number;
  readonly differsRate: number;
  readonly closeRate: number;
  /** Mean total variation distance between policy and reference mixes, 0 to 1. */
  readonly meanTotalVariation: number;
  /** Share of weight where the recommended action is also the reference's most frequent action. */
  readonly topActionAgreement: number;
}

const ORDER: readonly MixAction[] = ['raise', 'call', 'fold'];

/** The action with the largest share; on a tie the more aggressive one. */
export function recommendedAction(mix: ActionMix): MixAction {
  let best: MixAction = 'raise';
  for (const a of ORDER) {
    if (mix[a] > mix[best] + 1e-12) best = a;
  }
  return best;
}

/**
 * How far the action a policy recommends is from the reference, using the same bands as the Review
 * screens: close at 25% or more of the reference's own play, far below 8%.
 */
export function bandOfRecommendation(policy: ActionMix, reference: ActionMix): BaselineBand {
  return baselineBandFor(100 * reference[recommendedAction(policy)]);
}

export function totalVariation(a: ActionMix, b: ActionMix): number {
  return 0.5 * (Math.abs(a.raise - b.raise) + Math.abs(a.call - b.call) + Math.abs(a.fold - b.fold));
}

export function summarizeBlunders(cases: readonly BlunderCase[]): BlunderSummary {
  let weight = 0;
  let far = 0;
  let differs = 0;
  let close = 0;
  let tv = 0;
  let agree = 0;
  for (const c of cases) {
    if (!(c.weight > 0)) continue;
    weight += c.weight;
    const band = bandOfRecommendation(c.policy, c.reference);
    if (band === 'far') far += c.weight;
    else if (band === 'differs') differs += c.weight;
    else close += c.weight;
    tv += c.weight * totalVariation(c.policy, c.reference);
    if (recommendedAction(c.policy) === recommendedAction(c.reference)) agree += c.weight;
  }
  const d = weight > 0 ? weight : 1;
  return {
    cases: cases.length,
    weight,
    farRate: far / d,
    differsRate: differs / d,
    closeRate: close / d,
    meanTotalVariation: tv / d,
    topActionAgreement: agree / d,
  };
}

/** Summaries per `group`, in first-seen order. Cases without a group go under `all`. */
export function summarizeByGroup(cases: readonly BlunderCase[]): ReadonlyMap<string, BlunderSummary> {
  const groups = new Map<string, BlunderCase[]>();
  for (const c of cases) {
    const key = c.group ?? 'all';
    const list = groups.get(key) ?? [];
    list.push(c);
    groups.set(key, list);
  }
  return new Map([...groups].map(([k, v]) => [k, summarizeBlunders(v)] as const));
}
