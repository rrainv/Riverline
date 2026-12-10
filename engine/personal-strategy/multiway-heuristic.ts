export type MultiwayTextureId = 'dry' | 'wet' | 'paired' | 'monotone';
export type MultiwayDefenderRole = 'heads_up' | 'closing_action' | 'trapped_middle';

export interface MultiwayPostflopInput {
  readonly playersInPot: number;
  readonly texture: MultiwayTextureId;
  /** Stack-to-pot ratio on the current street. */
  readonly spr: number;
  /** Range equity advantage in [-1, +1] (0 = even, +0.2 = +10% raw equity lead). */
  readonly rangeAdvantage?: number;
  /** Nut advantage in [-1, +1] (positive = Hero holds more two-pair+/sets/flushes). */
  readonly nutAdvantage?: number;
  /** Optional facing bet size as % of pot (e.g. 50 for half-pot). */
  readonly facingBetPctPot?: number;
  readonly defenderRole?: MultiwayDefenderRole;
}

export interface MultiwayPostflopGuidance {
  readonly provenanceId: 'multiway-mdf-eqr-v1';
  readonly tier: 'estimated';
  readonly playersInPot: number;
  readonly recommendedCbetFreqPct: number;
  readonly recommendedCbetSizePctPot: number;
  readonly bluffToValueRatio: number;
  readonly sharedMdfPct: number;
  readonly adjustedDefendFreqPct: number;
  readonly sandwichTaxApplied: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Computes math-grounded multiway postflop guidance replacing static texture tables:
 * - Exact shared-MDF per defender: `1 - (1 - pot/(pot+bet))^(1 / (playersInPot - 1))`
 * - Position-relative-to-aggressor "sandwich tax" when uncapped players remain behind
 * - Range/nut-advantage + SPR + multiway fold-equity decay c-bet frequency & sizing
 */
export function computeMultiwayPostflopGuidance(
  input: MultiwayPostflopInput,
): MultiwayPostflopGuidance {
  const k = Math.max(2, Math.min(9, Math.round(input.playersInPot)));
  const spr = Math.max(0.5, input.spr);
  const rangeAdv = clamp(input.rangeAdvantage ?? 0.1, -1, 1);
  const nutAdv = clamp(input.nutAdvantage ?? 0.05, -1, 1);
  const facingPct = Math.max(10, input.facingBetPctPot ?? 50);
  const role: MultiwayDefenderRole =
    k === 2 ? 'heads_up' : (input.defenderRole ?? 'closing_action');

  // 1. Exact shared-MDF per defender against a bet of `facingPct` % of pot
  const betFrac = facingPct / 100;
  const huMdf = 1 / (1 + betFrac);
  const defenders = k - 1;
  const sharedMdf = 1 - Math.pow(1 - huMdf, 1 / defenders);
  const sandwichMult = role === 'trapped_middle' ? 0.8 : 1.0;
  const textureDefendMult =
    input.texture === 'monotone' ? 0.9 : input.texture === 'wet' ? 0.94 : 1.0;
  const adjustedDefend = clamp(sharedMdf * sandwichMult * textureDefendMult, 0.05, 0.92);

  // 2. Multiway C-Bet frequency: decays sharply with extra defenders, rises with range/nut advantage
  const baseHuCbet =
    input.texture === 'dry'
      ? 0.68
      : input.texture === 'paired'
        ? 0.72
        : input.texture === 'wet'
          ? 0.46
          : 0.34;
  // Fold equity decays geometrically per extra opponent in pot
  const multiwayDecay = Math.pow(0.76, k - 2);
  const advShift = rangeAdv * 0.32 + nutAdv * 0.18;
  const sprFactor = spr < 3 ? 1.06 : spr > 10 ? 0.94 : 1.0;
  const cbetFreq = clamp((baseHuCbet + advShift) * multiwayDecay * sprFactor, 0.08, 0.9);

  // 3. C-Bet sizing: polarized larger when nut advantage is high or board is wet/multiway; small range-bet on dry/paired HU
  let sizePct = 50;
  if (input.texture === 'dry' || input.texture === 'paired') {
    sizePct = k === 2 && rangeAdv >= 0.05 ? 33 : 50;
  } else if (input.texture === 'wet') {
    sizePct = nutAdv >= 0.1 || k >= 3 ? 75 : 50;
  } else {
    // monotone
    sizePct = k >= 3 ? 50 : 33;
  }
  if (spr <= 2.5 && sizePct > 50) sizePct = 50;

  // 4. Bluff-to-value ratio: drops steeply as multiway count rises (bluffs get called down far more often)
  const alpha = (sizePct / 100) / (1 + 2 * (sizePct / 100));
  const bluffToValue = round1(clamp(alpha * Math.pow(0.62, k - 2), 0.05, 0.5) * 100) / 100;

  return {
    provenanceId: 'multiway-mdf-eqr-v1',
    tier: 'estimated',
    playersInPot: k,
    recommendedCbetFreqPct: Math.round(cbetFreq * 100),
    recommendedCbetSizePctPot: sizePct,
    bluffToValueRatio: bluffToValue,
    sharedMdfPct: round1(sharedMdf * 100),
    adjustedDefendFreqPct: round1(adjustedDefend * 100),
    sandwichTaxApplied: role === 'trapped_middle',
  };
}
