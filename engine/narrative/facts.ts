/**
 * NL-F1: Typed Fact layer for Riverline's deterministic Natural Language engine.
 * Contains zero user-facing prose strings — only structured math & evidence facts.
 */

import type { BaselineBand } from '../baseline-band';

export type NarrativeLocale = 'en' | 'ru' | 'he';
export type NarrativeVoice = 'blunt' | 'gentle';
export type NarrativeDepth = 'concise' | 'standard' | 'deep';
export type EvidenceTier = 'exact' | 'verified' | 'estimated' | 'unavailable';

export type ClaimStrength =
  | 'mix'
  | 'costly'
  | 'clear'
  | 'small'
  | 'close'
  | 'insufficient';

export interface BaselineActionFact {
  readonly kind: 'fold' | 'check' | 'call' | 'call_or_check' | 'bet' | 'raise' | 'all_in';
  /** The size, for a bet or a raise. */
  readonly amountBb?: number;
}

/** How often a solved baseline plays the action taken, with this hand. */
export interface BaselineMixFact {
  readonly played: BaselineActionFact;
  readonly playedPct: number;
  readonly band: BaselineBand;
  /** The baseline's most frequent action. */
  readonly top: BaselineActionFact;
  readonly topPct: number;
  readonly source: 'preflop_tables' | 'flop_model' | 'street_solve';
  /** The baseline would not hold this hand here; `since` is the street it parted ways, when known. */
  readonly outsideRange?: { readonly since?: 'preflop' | 'flop' | 'turn' | 'river' };
  /** The size played was not in the tree and was read as the nearest one. */
  readonly sizeRead?: { readonly observedBb: number; readonly treeBb: number };
  /** Preflop callers the tables do not model. */
  readonly callersIgnored?: number;
  /** The judge's facts about this hand, for decisions that are not easy. */
  readonly insight?: {
    readonly handClass: string;
    readonly line?: {
      readonly kind: 'pair' | 'suited' | 'offsuit';
      readonly high: string;
      readonly lowest: string | null;
    };
    readonly opensFrom?: string | null;
  };
}

export interface DecisionFacts {
  readonly street: 'preflop' | 'flop' | 'turn' | 'river';
  readonly heroHand: string;
  readonly heroPosition?: string;
  readonly villainPosition?: string;
  readonly board?: readonly string[];
  readonly potBb: number;
  readonly spr?: number;
  readonly chosenAction: string;
  /** The baseline's preferred action. Absent when nothing was solved for this decision. */
  readonly bestAction?: string;
  /**
   * Positive = Hero lost this much EV (in BB) vs bestAction. 0 = matched bestAction. Absent when the
   * two actions were never compared: then no verdict may be given, only facts.
   */
  readonly evGapBb?: number;
  /** Measured error floor (in BB) for this spot class (0 for exact river/pushfold, ~0.01*pot for verified turn/flop). */
  readonly measuredErrorBb: number;
  readonly tier: EvidenceTier;
  /** Sample size (for personal leak / coach memory claims). Optional for single-spot solver facts. */
  readonly sampleSize?: number;
  readonly minSamples?: number;
  /** A frequency comparison. When present it is the verdict, and no preference is claimed. */
  readonly mix?: BaselineMixFact;
  readonly heroEquityPct?: number;
  readonly requiredEquityPct?: number;
  readonly bestActionFreqPct?: number;
  readonly rangeAdvantageNote?: 'hero' | 'villain' | 'even';
  readonly nutAdvantageNote?: 'hero' | 'villain' | 'even';
  readonly blockerExample?: string;
}

export interface GatedClaim {
  readonly strength: ClaimStrength;
  readonly allowedToStatePreference: boolean;
  readonly evGapBb: number;
  readonly measuredErrorBb: number;
  readonly tier: EvidenceTier;
  readonly reasonCode:
    | 'unavailable_tier'
    | 'no_comparison'
    | 'mix_band'
    | 'insufficient_samples'
    | 'within_error_band'
    | 'close_mix'
    | 'small_edge'
    | 'clear_edge'
    | 'costly_mistake';
}

export interface ExplanationCardModel {
  readonly strength: ClaimStrength;
  readonly tier: EvidenceTier;
  /** Layer 1: Direct verdict / rule in plain language. */
  readonly layer1Rule: string;
  /** Layer 2: Why (range/nut/equity/price driver). Present in standard & deep depths. */
  readonly layer2Why: string | null;
  /** Layer 3: Concrete blocker or combo example. Present in deep depth (or expandable). */
  readonly layer3Example: string | null;
}

export interface HandStoryActionFact {
  readonly street: 'preflop' | 'flop' | 'turn' | 'river';
  readonly actor: string;
  readonly isHero: boolean;
  readonly action: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in';
  readonly amountBb?: number;
}

export interface HandStoryFacts {
  readonly heroPosition: string;
  readonly heroCards: readonly [string, string];
  readonly board: readonly string[];
  readonly actions: readonly HandStoryActionFact[];
  readonly potBb: number;
  readonly netBb?: number;
}

export type ParsedSpotIntent =
  | {
      readonly kind: 'equity_matchup';
      readonly hero: string;
      readonly villains: readonly string[];
      readonly board: readonly string[];
      readonly rawQuery: string;
    }
  | {
      readonly kind: 'pushfold_spot';
      readonly stackBb: number;
      readonly position?: string;
      readonly hand?: string;
      readonly rawQuery: string;
    }
  | {
      readonly kind: 'multiway_spot';
      readonly hero: string;
      readonly opponents: readonly string[];
      readonly board: readonly string[];
      readonly rawQuery: string;
    }
  | {
      readonly kind: 'solver_spot';
      readonly board: readonly string[];
      readonly oopPos?: string;
      readonly ipPos?: string;
      readonly potBb?: number;
      readonly stackBb?: number;
      readonly rawQuery: string;
    };
