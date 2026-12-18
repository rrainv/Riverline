import {
  calculateEquityExact,
  calculateEquityMonteCarlo,
  EQUITY_ERROR_CODES,
  EQUITY_REQUEST_SCHEMA_VERSION,
  type EquityPlayerInput,
  type EquityResult,
} from '../equity';
import { deepFreeze } from '../freeze';

export interface HonestMultiwayInput {
  /** Hero's exact 2 hole cards (e.g. ['Ah', 'Kh']). */
  readonly heroCards: readonly [string, string];
  /**
   * 2 to 5 opponents (so 3 to 6 players total in the pot).
   * Pass `null` for an opponent whose cards are unknown ("any two cards").
   */
  readonly opponents: readonly (readonly [string, string] | null)[];
  /** 3 (Flop), 4 (Turn), or 5 (River) board cards. */
  readonly board: readonly string[];
  /** Current pot size in BB before the bet. */
  readonly potBb: number;
  /** Bet size in BB (for bluff break-even, MDF, and call pot odds). */
  readonly betBb: number;
  /** Number of players who already called the bet before Hero acts (0 if Hero is first to respond). */
  readonly priorCallers?: number;
  /** Deterministic MC sample count if exact enumeration exceeds the limit. */
  readonly mcSamples?: number;
  readonly seed?: number;
}

export interface HonestMultiwayPlayerEquity {
  readonly id: string;
  readonly isHero: boolean;
  readonly cards: readonly [string, string] | null;
  readonly equityPct: number;
  readonly winPct: number;
  readonly tiePct: number;
}

export interface HonestMultiwayResult {
  readonly provenanceId: 'multiway-honest-v1';
  readonly playersInPot: number;
  readonly opponentCount: number;
  readonly street: 'flop' | 'turn' | 'river';
  /** Equity calculation tier: 'exact' when fully enumerated, 'estimated' when Monte Carlo sampled. */
  readonly equityTier: 'exact' | 'estimated';
  readonly equitySamples: number | null;
  readonly playerEquities: readonly HonestMultiwayPlayerEquity[];
  readonly heroEquityPct: number;
  /** Exact equal-share benchmark (100 / playersInPot). */
  readonly fairSharePct: number;
  /** Hero equity minus equal share (percentage points). */
  readonly equityVsFairSharePct: number;
  /** Exact pot odds required for Hero to call: bet / (pot + (1 + priorCallers) * bet + bet). */
  readonly exactPotOddsPct: number;
  /** Exact collective bluff break-even fold frequency across all opponents: bet / (pot + bet). */
  readonly exactCollectiveBluffBreakevenPct: number;
  /** Exact collective minimum defense frequency across all opponents: pot / (pot + bet). */
  readonly exactCollectiveMdfPct: number;
  /**
   * Estimated per-opponent defense frequency assuming independent symmetric sharing:
   * 1 - (1 - collectiveMdf)^(1 / opponentCount).
   */
  readonly estimatedPerOpponentDefendPct: number;
  /**
   * Estimated per-opponent fold frequency needed for a zero-equity bluff to break even
   * assuming independent symmetric folding: (bet / (pot + bet))^(1 / opponentCount).
   */
  readonly estimatedPerOpponentFoldNeededPct: number;
  readonly assumptions: readonly string[];
}

export function computeHonestMultiwayPostflop(
  input: HonestMultiwayInput,
): HonestMultiwayResult {
  const oppCount = input.opponents.length;
  if (oppCount < 2 || oppCount > 5) {
    throw new RangeError(`Honest multiway analysis requires 2 to 5 opponents (3 to 6 players), got ${oppCount}`);
  }
  if (input.board.length < 3 || input.board.length > 5) {
    throw new RangeError(`Postflop board must have 3, 4, or 5 cards, got ${input.board.length}`);
  }
  if (!Number.isFinite(input.potBb) || input.potBb <= 0) {
    throw new RangeError('Pot size must be a finite positive number');
  }
  if (!Number.isFinite(input.betBb) || input.betBb <= 0) {
    throw new RangeError('Bet size must be a finite positive number');
  }

  const playersInPot = oppCount + 1;
  const priorCallers = Math.max(0, Math.min(oppCount - 1, Math.round(input.priorCallers ?? 0)));
  const street: 'flop' | 'turn' | 'river' =
    input.board.length === 3 ? 'flop' : input.board.length === 4 ? 'turn' : 'river';

  const players: EquityPlayerInput[] = [
    { id: 'hero', cards: [input.heroCards[0], input.heroCards[1]] },
    ...input.opponents.map((cards, idx) => ({
      id: `opp_${idx + 1}`,
      cards: cards ? [cards[0], cards[1]] : null,
    })),
  ];

  const reqBase = {
    schemaVersion: EQUITY_REQUEST_SCHEMA_VERSION,
    players,
    board: [...input.board],
    samples: input.mcSamples ?? 15_000,
    seed: input.seed ?? 0x51a7c0de,
  };

  let outcome = calculateEquityExact(reqBase);
  let equityTier: 'exact' | 'estimated' = 'exact';
  let equitySamples: number | null = null;

  if ('error' in outcome) {
    if (outcome.error.code === EQUITY_ERROR_CODES.EXACT_LIMIT_EXCEEDED) {
      outcome = calculateEquityMonteCarlo(reqBase);
      if ('error' in outcome) {
        throw new Error(outcome.error.message);
      }
      equityTier = 'estimated';
      equitySamples = outcome.trials;
    } else {
      throw new Error(outcome.error.message);
    }
  }

  const resolved: EquityResult = outcome;
  const playerEquities: HonestMultiwayPlayerEquity[] = resolved.players.map((p, idx) => ({
    id: p.id,
    isHero: idx === 0,
    cards: idx === 0 ? input.heroCards : (input.opponents[idx - 1] ?? null),
    equityPct: p.equity * 100,
    winPct: p.winProbability * 100,
    tiePct: p.tieProbability * 100,
  }));

  const heroEquityPct = playerEquities[0]?.equityPct ?? 0;
  const fairSharePct = 100 / playersInPot;
  const equityVsFairSharePct = heroEquityPct - fairSharePct;

  const pot = input.potBb;
  const bet = input.betBb;
  // Exact pot odds for Hero to call `bet` into `pot + bet (bettor) + priorCallers * bet`
  const potBeforeHeroCall = pot + (1 + priorCallers) * bet;
  const exactPotOddsPct = (bet / (potBeforeHeroCall + bet)) * 100;

  // Exact collective bluff break-even and collective MDF
  const alpha = bet / (pot + bet);
  const collectiveMdf = pot / (pot + bet);
  const exactCollectiveBluffBreakevenPct = alpha * 100;
  const exactCollectiveMdfPct = collectiveMdf * 100;

  // Estimated symmetric independent per-opponent split
  const estimatedPerOpponentDefendPct = (1 - Math.pow(1 - collectiveMdf, 1 / oppCount)) * 100;
  const estimatedPerOpponentFoldNeededPct = Math.pow(alpha, 1 / oppCount) * 100;

  const assumptions = [
    `Per-opponent defense (${estimatedPerOpponentDefendPct.toFixed(1)}%) and fold (${estimatedPerOpponentFoldNeededPct.toFixed(1)}%) assume ${oppCount} independent opponents sharing defense equally; in real multiway pots, middle players fold more often while the player closing action defends wider.`,
    'Multiway Nash equilibrium is not unique and no 3+ player postflop solver is run here; no invented EQR multipliers or fabricated mixed bet frequencies are shown.',
  ];

  return deepFreeze({
    provenanceId: 'multiway-honest-v1',
    playersInPot,
    opponentCount: oppCount,
    street,
    equityTier,
    equitySamples,
    playerEquities,
    heroEquityPct,
    fairSharePct,
    equityVsFairSharePct,
    exactPotOddsPct,
    exactCollectiveBluffBreakevenPct,
    exactCollectiveMdfPct,
    estimatedPerOpponentDefendPct,
    estimatedPerOpponentFoldNeededPct,
    assumptions,
  });
}
