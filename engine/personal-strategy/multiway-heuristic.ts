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
  /** True bluff:value ratio s/(1+s) scaled for multiway fold-equity decay. */
  readonly bluffToValueRatio: number;
  /** Bluff share of the total betting range s/(1+2s) scaled for multiway. */
  readonly bluffShareOfBetRange: number;
  /** Independent-simultaneous shared-MDF approximation per defender: 1 - (1 - P/(P+B))^(1/(k-1)). */
  readonly sharedMdfPct: number;
  readonly adjustedDefendFreqPct: number;
  readonly sandwichTaxApplied: boolean;
}

export interface MultiwayFixedResponseInput {
  readonly potBb: number;
  readonly betBb: number;
  readonly playersInPot: number;
  /** Hero's check-down equity against all k-1 defenders (from exact/MC equity engine). */
  readonly heroEquityVsAll: number;
  /** Hero's equity when 1 defender continues with their top shared-MDF continuing range. */
  readonly heroEquityVsOneCaller: number;
  /** Optional explicit equities for c = 1..(k-1) callers; falls back to harmonic multiway equity decay. */
  readonly heroEquityByCallerCount?: readonly number[];
  /** Equity realization factor when checking (e.g. 0.90 OOP, 1.05 IP). Defaults to 1.0. */
  readonly checkRealization?: number;
  /** Optional override for each defender's continue probability; defaults to shared-MDF. */
  readonly defenderContinueProb?: number;
}

export interface MultiwayFixedResponseResult {
  readonly provenanceId: 'multiway-fixed-response-br-v1';
  readonly tier: 'estimated';
  readonly recommendedAction: 'bet' | 'check';
  readonly evBetBb: number;
  readonly evCheckBb: number;
  readonly evDeltaBb: number;
  readonly foldAllProb: number;
  readonly sharedMdfPerDefender: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function nChooseK(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let res = 1;
  for (let i = 1; i <= Math.min(k, n - k); i += 1) {
    res = (res * (n - i + 1)) / i;
  }
  return res;
}

/**
 * Computes a one-street fixed-response best response for multiway betting using real equities:
 * models each of the (k-1) defenders as continuing with probability q (defaulting to shared-MDF),
 * and evaluates exact binomial caller-count EV(bet) vs EV(check) with zero magic texture multipliers.
 */
export function computeMultiwayFixedResponseBetEv(
  input: MultiwayFixedResponseInput,
): MultiwayFixedResponseResult {
  const k = Math.max(2, Math.min(9, Math.round(input.playersInPot)));
  const defenders = k - 1;
  const pot = Math.max(0.01, input.potBb);
  const bet = Math.max(0.01, input.betBb);
  const huMdf = pot / (pot + bet);
  const sharedMdfPerDefender = 1 - Math.pow(1 - huMdf, 1 / defenders);
  const q = clamp(input.defenderContinueProb ?? sharedMdfPerDefender, 0, 1);
  const eqAll = clamp(input.heroEquityVsAll, 0, 1);
  const eq1 = clamp(input.heroEquityVsOneCaller, 0, 1);
  const realization = Math.max(0.2, Math.min(1.5, input.checkRealization ?? 1.0));

  const foldAllProb = Math.pow(1 - q, defenders);
  let evBetBb = foldAllProb * pot;

  for (let c = 1; c <= defenders; c += 1) {
    const probC = nChooseK(defenders, c) * Math.pow(q, c) * Math.pow(1 - q, defenders - c);
    const explicitEq = input.heroEquityByCallerCount?.[c - 1];
    // Harmonic multiway equity dilution when c > 1 strong defenders continue
    const eqC =
      explicitEq !== undefined
        ? clamp(explicitEq, 0, 1)
        : clamp(eq1 / (1 + (c - 1) * (1 - eq1)), 0, 1);
    const potIfCalled = pot + (c + 1) * bet;
    evBetBb += probC * (eqC * potIfCalled - bet);
  }

  const evCheckBb = eqAll * pot * realization;
  const evDeltaBb = evBetBb - evCheckBb;

  return {
    provenanceId: 'multiway-fixed-response-br-v1',
    tier: 'estimated',
    recommendedAction: evDeltaBb >= 0 ? 'bet' : 'check',
    evBetBb,
    evCheckBb,
    evDeltaBb,
    foldAllProb,
    sharedMdfPerDefender,
  };
}

/**
 * Computes lightweight math-grounded multiway postflop guidance when full ranges are unavailable:
 * - Independent-simultaneous shared-MDF per defender: `1 - (1 - pot/(pot+bet))^(1 / (playersInPot - 1))`
 * - Position-relative-to-aggressor "sandwich tax" when uncapped players remain behind
 * - Neutral (0) default range/nut advantage so callers never silently assume Hero leads
 */
export function computeMultiwayPostflopGuidance(
  input: MultiwayPostflopInput,
): MultiwayPostflopGuidance {
  const k = Math.max(2, Math.min(9, Math.round(input.playersInPot)));
  const spr = Math.max(0.5, input.spr);
  // C7 fix: neutral 0 defaults (never silently assume Hero has range/nut advantage)
  const rangeAdv = clamp(input.rangeAdvantage ?? 0, -1, 1);
  const nutAdv = clamp(input.nutAdvantage ?? 0, -1, 1);
  const facingPct = Math.max(10, input.facingBetPctPot ?? 50);
  const role: MultiwayDefenderRole =
    k === 2 ? 'heads_up' : (input.defenderRole ?? 'closing_action');

  // 1. Independent-simultaneous shared-MDF per defender against a bet of `facingPct` % of pot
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
  const multiwayDecay = Math.pow(0.76, k - 2);
  const advShift = rangeAdv * 0.32 + nutAdv * 0.18;
  const sprFactor = spr <= 1.2 ? 1.1 : spr < 3 ? 1.05 : spr > 10 ? 0.94 : 1.0;
  const cbetFreq = clamp((baseHuCbet + advShift) * multiwayDecay * sprFactor, 0.08, 0.9);

  // 3. C-Bet sizing: at SPR <= 1 move toward jam (100% pot); otherwise size by texture & nut advantage
  let sizePct = 50;
  if (spr <= 1.05) {
    sizePct = 100;
  } else if (input.texture === 'dry' || input.texture === 'paired') {
    sizePct = k === 2 && rangeAdv >= 0.05 ? 33 : 50;
  } else if (input.texture === 'wet') {
    sizePct = nutAdv >= 0.1 || k >= 3 ? 75 : 50;
  } else {
    sizePct = k >= 3 ? 50 : 33;
  }
  if (spr > 1.05 && spr <= 2.5 && sizePct > 50) sizePct = 50;

  // 4. C7 fix: true bluff:value ratio s/(1+s) AND bluff share of betting range s/(1+2s)
  const s = sizePct / 100;
  const mwBluffDecay = Math.pow(0.62, k - 2);
  const bluffToValueRatio = round1(clamp((s / (1 + s)) * mwBluffDecay, 0.05, 0.65) * 100) / 100;
  const bluffShareOfBetRange = round1(clamp((s / (1 + 2 * s)) * mwBluffDecay, 0.05, 0.5) * 100) / 100;

  return {
    provenanceId: 'multiway-mdf-eqr-v1',
    tier: 'estimated',
    playersInPot: k,
    recommendedCbetFreqPct: Math.round(cbetFreq * 100),
    recommendedCbetSizePctPot: sizePct,
    bluffToValueRatio,
    bluffShareOfBetRange,
    sharedMdfPct: round1(sharedMdf * 100),
    adjustedDefendFreqPct: round1(adjustedDefend * 100),
    sandwichTaxApplied: role === 'trapped_middle',
  };
}
