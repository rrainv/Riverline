import { evaluateSevenScore } from '../evaluator';
import { HOLDEM_COMBOS } from '../holdem-combos';
import type { ComboRange } from '../range-tracker';

const CARDS_OF = new Map(HOLDEM_COMBOS.map((c) => [c.id, c.cards] as const));

export interface BlockerImpactBreakdown {
  readonly heroCards: readonly [string, string];
  /** Share of opponent's top-20% (value) combo weight blocked by hero's two cards (0..100). */
  readonly valueRemovedPct: number;
  /** Share of opponent's bottom-40% (bluff/weak) combo weight blocked by hero's two cards (0..100). */
  readonly bluffRemovedPct: number;
  readonly netTilt: 'blocks_value' | 'blocks_bluffs' | 'neutral';
}

export interface RangeAdvantageBreakdown {
  readonly oopRangeEquityPct: number;
  readonly ipRangeEquityPct: number;
  readonly rangeLeader: 'oop' | 'ip' | 'even';
  /** Share of top-10% hand-strength weight held by OOP vs IP (0..100, sums to 100). */
  readonly oopNutSharePct: number;
  readonly ipNutSharePct: number;
  readonly nutLeader: 'oop' | 'ip' | 'even';
  readonly blockerImpact?: BlockerImpactBreakdown;
}

export interface RangeAdvantageInput {
  readonly board: readonly [string, string, string, string, string];
  readonly oopRange: ComboRange;
  readonly ipRange: ComboRange;
  readonly heroCards?: readonly [string, string];
  readonly heroSide?: 'oop' | 'ip';
}

interface ScoredCombo {
  readonly id: string;
  readonly c0: string;
  readonly c1: string;
  readonly weight: number;
  readonly score: number;
}

function scoreLiveRange(range: ComboRange, board: readonly string[]): ScoredCombo[] {
  const out: ScoredCombo[] = [];
  for (const [id, weight] of Object.entries(range)) {
    if (!(weight > 0)) continue;
    const cards = CARDS_OF.get(id);
    if (!cards) continue;
    if (board.includes(cards[0]) || board.includes(cards[1])) continue;
    const score = evaluateSevenScore([cards[0], cards[1], ...board]);
    out.push({ id, c0: cards[0], c1: cards[1], weight, score });
  }
  return out;
}

/**
 * Exact river range advantage (mean equity), nut advantage (top-10% strength share),
 * and optional hero card-removal blocker impact on villain's value vs bluff combos.
 */
export function computeRangeAdvantageBreakdown(input: RangeAdvantageInput): RangeAdvantageBreakdown | null {
  const oop = scoreLiveRange(input.oopRange, input.board);
  const ip = scoreLiveRange(input.ipRange, input.board);
  if (oop.length === 0 || ip.length === 0) return null;

  // 1. Exact pairwise range-vs-range equity with card removal.
  let oopWins = 0;
  let totalPairs = 0;
  for (const a of oop) {
    for (const b of ip) {
      if (a.c0 === b.c0 || a.c0 === b.c1 || a.c1 === b.c0 || a.c1 === b.c1) continue;
      const w = a.weight * b.weight;
      totalPairs += w;
      if (a.score > b.score) oopWins += w;
      else if (a.score === b.score) oopWins += 0.5 * w;
    }
  }
  if (totalPairs <= 0) return null;
  const oopRangeEquityPct = (oopWins / totalPairs) * 100;
  const ipRangeEquityPct = 100 - oopRangeEquityPct;
  const rangeLeader =
    oopRangeEquityPct - ipRangeEquityPct >= 3 ? 'oop' : ipRangeEquityPct - oopRangeEquityPct >= 3 ? 'ip' : 'even';

  // 2. Nut advantage: normalized top-10% score threshold over both ranges combined.
  const oopTotal = oop.reduce((s, c) => s + c.weight, 0);
  const ipTotal = ip.reduce((s, c) => s + c.weight, 0);
  const combined = [
    ...oop.map((c) => ({ side: 'oop' as const, normW: c.weight / oopTotal, score: c.score })),
    ...ip.map((c) => ({ side: 'ip' as const, normW: c.weight / ipTotal, score: c.score })),
  ].sort((a, b) => b.score - a.score);

  let seen = 0;
  const nutBudget = 0.2; // top 10% of combined normalized mass (total mass = 2.0)
  let oopNut = 0;
  let ipNut = 0;
  for (const item of combined) {
    if (seen >= nutBudget) break;
    const take = Math.min(item.normW, nutBudget - seen);
    if (item.side === 'oop') oopNut += take;
    else ipNut += take;
    seen += take;
  }
  const nutTotal = oopNut + ipNut;
  const oopNutSharePct = nutTotal > 0 ? (oopNut / nutTotal) * 100 : 50;
  const ipNutSharePct = 100 - oopNutSharePct;
  const nutLeader =
    oopNutSharePct - ipNutSharePct >= 6 ? 'oop' : ipNutSharePct - oopNutSharePct >= 6 ? 'ip' : 'even';

  // 3. Optional hero blocker impact against opponent's value (top 20%) vs bluff/weak (bottom 40%).
  let blockerImpact: BlockerImpactBreakdown | undefined;
  if (input.heroCards && input.heroSide) {
    const opp = (input.heroSide === 'oop' ? ip : oop).slice().sort((a, b) => b.score - a.score);
    const oppTotal = opp.reduce((s, c) => s + c.weight, 0);
    const valueCut = oppTotal * 0.2;
    const bluffStart = oppTotal * 0.6;
    const [h0, h1] = input.heroCards;
    let acc = 0;
    let valueMass = 0;
    let valueBlocked = 0;
    let bluffMass = 0;
    let bluffBlocked = 0;
    for (const c of opp) {
      const prev = acc;
      acc += c.weight;
      const blocked = c.c0 === h0 || c.c0 === h1 || c.c1 === h0 || c.c1 === h1;
      const inValue = Math.max(0, Math.min(acc, valueCut) - prev);
      if (inValue > 0) {
        valueMass += inValue;
        if (blocked) valueBlocked += inValue;
      }
      const inBluff = Math.max(0, acc - Math.max(prev, bluffStart));
      if (inBluff > 0) {
        bluffMass += inBluff;
        if (blocked) bluffBlocked += inBluff;
      }
    }
    const valueRemovedPct = valueMass > 0 ? (valueBlocked / valueMass) * 100 : 0;
    const bluffRemovedPct = bluffMass > 0 ? (bluffBlocked / bluffMass) * 100 : 0;
    const netTilt =
      valueRemovedPct - bluffRemovedPct >= 3
        ? 'blocks_value'
        : bluffRemovedPct - valueRemovedPct >= 3
          ? 'blocks_bluffs'
          : 'neutral';
    blockerImpact = {
      heroCards: input.heroCards,
      valueRemovedPct,
      bluffRemovedPct,
      netTilt,
    };
  }

  return {
    oopRangeEquityPct,
    ipRangeEquityPct,
    rangeLeader,
    oopNutSharePct,
    ipNutSharePct,
    nutLeader,
    ...(blockerImpact ? { blockerImpact } : {}),
  };
}
