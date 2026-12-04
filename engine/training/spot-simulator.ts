import { encodeCard, evaluateSevenCodesUnchecked } from '../evaluator';
import { deepFreeze } from '../freeze';
import { HOLDEM_COMBOS, HOLDEM_DECK } from '../holdem-combos';
import type { PreflopPoolStyle } from '../personal-strategy/preflop-pack';

export type SpotSimHeroLineId = 'check_call' | 'bet_33' | 'bet_75';

export interface SpotSimulationInput {
  readonly heroCards: readonly [string, string];
  readonly board: readonly string[];
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly poolStyle: PreflopPoolStyle;
  readonly trials?: number;
  readonly seed?: number;
  readonly villainCombos?: readonly (readonly [string, string])[];
}

export interface SpotSimLineOutcome {
  readonly lineId: SpotSimHeroLineId;
  readonly betSizeBb: number;
  readonly foldOutPct: number;
  readonly showdownWinPct: number;
  readonly tiePct: number;
  readonly lossPct: number;
  readonly simulatedNetBb: number;
}

export interface SpotSimulationResult {
  readonly tier: 'estimated';
  readonly exact: false;
  readonly trials: number;
  readonly poolStyle: PreflopPoolStyle;
  readonly disclaimer: string;
  readonly lines: readonly SpotSimLineOutcome[];
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Seeded Monte Carlo Spot Line Simulator (`engine/training/spot-simulator.ts`).
 * Evaluates 3 hero postflop lines (`check_call`, `bet_33`, `bet_75`) across randomized runouts
 * against a scripted opponent-pool fold/continue response model.
 * Strictly badged `Estimated · vs. selected opponent model` (never claims exact GTO EV loss or mistakes).
 */
export function simulateSpotLines(input: SpotSimulationInput): SpotSimulationResult {
  const trials = Math.max(200, Math.min(10_000, Math.round(input.trials ?? 1_500)));
  const seed = Number.isInteger(input.seed) ? (input.seed as number) : 42;
  const potBb = Math.max(1, input.potBb);
  const stackBb = Math.max(1, input.effectiveStackBb);
  const board = input.board.slice(0, 5);
  if (board.length < 3) {
    throw new RangeError('Spot simulator requires at least a 3-card flop');
  }

  const h0 = encodeCard(input.heroCards[0]);
  const h1 = encodeCard(input.heroCards[1]);
  const bCodes = board.map(encodeCard);
  const dead = new Set<number>([h0, h1, ...bCodes]);

  const rawVillain: Array<[number, number]> = [];
  if (input.villainCombos && input.villainCombos.length > 0) {
    for (const c of input.villainCombos) {
      const v0 = encodeCard(c[0]);
      const v1 = encodeCard(c[1]);
      if (v0 === v1 || dead.has(v0) || dead.has(v1)) continue;
      rawVillain.push([v0, v1]);
    }
  } else {
    for (const c of HOLDEM_COMBOS) {
      const v0 = encodeCard(c.cards[0]);
      const v1 = encodeCard(c.cards[1]);
      if (dead.has(v0) || dead.has(v1)) continue;
      rawVillain.push([v0, v1]);
    }
  }
  if (rawVillain.length === 0) {
    throw new RangeError('No live villain combos for spot simulation');
  }

  const deckRemaining = HOLDEM_DECK.map(encodeCard).filter((c) => !dead.has(c));
  const cardsNeeded = 5 - bCodes.length;

  // Pool-specific villain base fold probability vs 33% and 75% pot bets (adjusted by villain hand strength)
  const poolFoldMod =
    input.poolStyle === 'loose_calling' ? -0.18 : input.poolStyle === 'tight_passive' ? 0.16 : 0;

  const lineConfigs: readonly { id: SpotSimHeroLineId; betFrac: number; baseFold: number }[] = [
    { id: 'check_call', betFrac: 0, baseFold: 0 },
    { id: 'bet_33', betFrac: 0.33, baseFold: Math.max(0.05, Math.min(0.85, 0.34 + poolFoldMod)) },
    { id: 'bet_75', betFrac: 0.75, baseFold: Math.max(0.1, Math.min(0.9, 0.5 + poolFoldMod)) },
  ];

  const rand = mulberry32(seed);
  const acc = lineConfigs.map((cfg) => ({
    id: cfg.id,
    betBb: Math.min(stackBb, round2(potBb * cfg.betFrac)),
    baseFold: cfg.baseFold,
    folds: 0,
    wins: 0,
    ties: 0,
    losses: 0,
    netBbSum: 0,
  }));

  const workBoard = new Int32Array(5);
  for (let i = 0; i < bCodes.length; i += 1) workBoard[i] = bCodes[i]!;

  for (let t = 0; t < trials; t += 1) {
    const [v0, v1] = rawVillain[Math.floor(rand() * rawVillain.length)]!;

    // Sample missing runout cards without collision with v0, v1
    let drawn = 0;
    let firstDraw = -1;
    while (drawn < cardsNeeded) {
      const cand = deckRemaining[Math.floor(rand() * deckRemaining.length)]!;
      if (cand === v0 || cand === v1 || cand === firstDraw) continue;
      workBoard[bCodes.length + drawn] = cand;
      if (drawn === 0) firstDraw = cand;
      drawn += 1;
    }

    const heroScore = evaluateSevenCodesUnchecked(
      h0,
      h1,
      workBoard[0]!,
      workBoard[1]!,
      workBoard[2]!,
      workBoard[3]!,
      workBoard[4]!,
    );
    const villainScore = evaluateSevenCodesUnchecked(
      v0,
      v1,
      workBoard[0]!,
      workBoard[1]!,
      workBoard[2]!,
      workBoard[3]!,
      workBoard[4]!,
    );

    // Villain hand-strength proxy (category high bits of evaluator score) modulates whether villain folds to a bet
    const villainCat = Math.floor(villainScore / 1_000_000);
    const villainStrengthFoldAdj =
      villainCat >= 2 ? -0.35 : villainCat === 1 ? -0.1 : 0.2;

    for (const line of acc) {
      if (line.betBb <= 0) {
        // Check down line: realize showdown equity on current pot
        if (heroScore > villainScore) {
          line.wins += 1;
          line.netBbSum += potBb;
        } else if (heroScore === villainScore) {
          line.ties += 1;
          line.netBbSum += potBb * 0.5;
        } else {
          line.losses += 1;
        }
        continue;
      }

      const foldProb = Math.max(0.02, Math.min(0.92, line.baseFold + villainStrengthFoldAdj));
      if (rand() < foldProb) {
        line.folds += 1;
        line.netBbSum += potBb;
      } else if (heroScore > villainScore) {
        line.wins += 1;
        line.netBbSum += potBb + line.betBb;
      } else if (heroScore === villainScore) {
        line.ties += 1;
        line.netBbSum += potBb * 0.5;
      } else {
        line.losses += 1;
        line.netBbSum -= line.betBb;
      }
    }
  }

  const lines: SpotSimLineOutcome[] = acc.map((line) => ({
    lineId: line.id,
    betSizeBb: line.betBb,
    foldOutPct: round1((line.folds / trials) * 100),
    showdownWinPct: round1((line.wins / trials) * 100),
    tiePct: round1((line.ties / trials) * 100),
    lossPct: round1((line.losses / trials) * 100),
    simulatedNetBb: round2(line.netBbSum / trials),
  }));

  return deepFreeze({
    tier: 'estimated',
    exact: false,
    trials,
    poolStyle: input.poolStyle,
    disclaimer: `Estimated · vs. ${input.poolStyle} opponent model (n = ${trials})`,
    lines,
  });
}
