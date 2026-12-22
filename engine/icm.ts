import { deepFreeze } from './freeze';

export interface IcmEquitiesResult {
  readonly exact: boolean;
  readonly tier: 'verified' | 'estimated';
  readonly method: 'malmuth_harville_exact' | 'malmuth_harville_mc';
  readonly totalChips: number;
  readonly totalPrizePool: number;
  readonly samples: number | null;
  readonly equities: readonly number[];
  readonly equityPctOfPool: readonly number[];
  readonly chipEvEquities: readonly number[];
}

export interface BubbleFactorInput {
  readonly stacks: readonly number[];
  readonly payouts: readonly number[];
  readonly heroIndex: number;
  readonly villainIndex: number;
  /** Total chips already in the pot before Hero's call/jam decision (blinds + antes + prior bets). */
  readonly potBeforeActionChips: number;
  /** Additional chips Hero must put in to call (or jam). */
  readonly callChips: number;
  /** Optional explicit villain risk chips if Villain covers or is covered differently than Hero. Defaults to min(heroStack, villainStack) capped by callChips. */
  readonly effectiveRiskChips?: number;
  readonly seed?: number;
  readonly samples?: number;
}

export interface BubbleFactorResult {
  readonly exact: boolean;
  readonly tier: 'verified' | 'estimated';
  readonly method: 'malmuth_harville_exact' | 'malmuth_harville_mc';
  readonly foldEquityValue: number;
  readonly winEquityValue: number;
  readonly loseEquityValue: number;
  readonly riskValue: number;
  readonly rewardValue: number;
  readonly bubbleFactor: number;
  readonly chipEvRequiredEquityPct: number;
  readonly icmRequiredEquityPct: number;
  readonly riskPremiumPct: number;
}

const MAX_EXACT_PERMUTATIONS = 65_000;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function estimatePermutations(n: number, k: number): number {
  let prod = 1;
  for (let i = 0; i < k; i += 1) {
    prod *= n - i;
    if (prod > MAX_EXACT_PERMUTATIONS) return prod;
  }
  return prod;
}

function normalizeInputs(
  stacks: readonly number[],
  payouts: readonly number[],
): {
  readonly cleanStacks: readonly number[];
  readonly cleanPayouts: readonly number[];
  readonly totalChips: number;
  readonly totalPrizePool: number;
} {
  if (stacks.length < 2) {
    throw new RangeError('ICM requires at least 2 players');
  }
  const cleanStacks = stacks.map((s) => {
    if (!Number.isFinite(s) || s < 0) throw new RangeError('ICM stacks must be finite non-negative numbers');
    return s;
  });
  const totalChips = cleanStacks.reduce((acc, s) => acc + s, 0);
  if (totalChips <= 0) {
    throw new RangeError('ICM total chips must be positive');
  }
  const cleanPayouts = payouts
    .map((p) => {
      if (!Number.isFinite(p) || p < 0) throw new RangeError('ICM payouts must be finite non-negative numbers');
      return p;
    })
    .filter((p) => p > 0);
  const totalPrizePool = cleanPayouts.reduce((acc, p) => acc + p, 0);
  if (totalPrizePool <= 0) {
    throw new RangeError('ICM requires at least one positive payout');
  }
  return { cleanStacks, cleanPayouts, totalChips, totalPrizePool };
}

/**
 * Pure Malmuth-Harville ICM equity calculator.
 * Uses exact recursive Malmuth-Harville when alive players <= 10 and paid places P(N, K) <= 65,000,
 * and deterministic seeded Monte Carlo sampling otherwise.
 *
 * A stack of exactly 0 means the player is already out of the tournament and receives nothing.
 * (The Rust push/fold solver differs on purpose: a seat at 0 there busted in the hand being
 * evaluated and takes the prize for its finishing place. `icm_fixtures.test.ts` and the Rust test
 * `a_player_who_busts_into_a_paid_place_gets_that_prize` share the hand-worked numbers for
 * players who all still have chips.)
 */
export function calculateIcmEquities(
  stacks: readonly number[],
  payouts: readonly number[],
  options: { readonly seed?: number; readonly samples?: number } = {},
): IcmEquitiesResult {
  const { cleanStacks, cleanPayouts, totalChips } = normalizeInputs(stacks, payouts);
  const n = cleanStacks.length;
  const aliveIndices: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (cleanStacks[i]! > 0) aliveIndices.push(i);
  }
  const aliveCount = aliveIndices.length;
  const paidCount = Math.min(cleanPayouts.length, aliveCount);
  const effectivePayouts = cleanPayouts.slice(0, paidCount);
  // If fewer players remain than paid places, surviving players still split only top paidCount prizes;
  // callers normally pass payouts trimmed to <= aliveCount, so use effectivePayouts sum for exact conservation.
  const effectivePool = effectivePayouts.reduce((acc, p) => acc + p, 0);

  const chipEvEquities = cleanStacks.map((s) => (s / totalChips) * effectivePool);

  if (aliveCount === 1) {
    const eq = cleanStacks.map((s) => (s > 0 ? effectivePayouts[0] ?? 0 : 0));
    return deepFreeze({
      exact: true,
      tier: 'verified',
      method: 'malmuth_harville_exact',
      totalChips,
      totalPrizePool: effectivePool,
      samples: null,
      equities: eq,
      equityPctOfPool: eq.map((v) => (effectivePool > 0 ? (v / effectivePool) * 100 : 0)),
      chipEvEquities,
    });
  }

  const canExact = aliveCount <= 10 && estimatePermutations(aliveCount, paidCount) <= MAX_EXACT_PERMUTATIONS;

  if (canExact) {
    const eq = new Float64Array(n);
    const activeStacks = aliveIndices.map((idx) => cleanStacks[idx]!);
    const used = new Uint8Array(aliveCount);

    function recurse(placeIdx: number, remainingTotal: number, probSoFar: number): void {
      if (placeIdx >= paidCount || remainingTotal <= 0) return;
      const prize = effectivePayouts[placeIdx]!;
      const isLast = placeIdx === paidCount - 1;
      for (let i = 0; i < aliveCount; i += 1) {
        if (used[i]) continue;
        const s = activeStacks[i]!;
        const p = probSoFar * (s / remainingTotal);
        eq[aliveIndices[i]!] = eq[aliveIndices[i]!]! + p * prize;
        if (!isLast) {
          used[i] = 1;
          recurse(placeIdx + 1, remainingTotal - s, p);
          used[i] = 0;
        }
      }
    }

    recurse(0, totalChips, 1);

    const equities = Array.from(eq);
    return deepFreeze({
      exact: true,
      tier: 'verified',
      method: 'malmuth_harville_exact',
      totalChips,
      totalPrizePool: effectivePool,
      samples: null,
      equities,
      equityPctOfPool: equities.map((v) => (effectivePool > 0 ? (v / effectivePool) * 100 : 0)),
      chipEvEquities,
    });
  }

  // Deterministic Malmuth-Harville Monte Carlo for large fields
  const samples = Math.max(2_000, Math.min(100_000, Math.round(options.samples ?? 25_000)));
  const rand = mulberry32(options.seed ?? 1337);
  const eq = new Float64Array(n);
  const workStacks = new Float64Array(aliveCount);

  for (let t = 0; t < samples; t += 1) {
    for (let i = 0; i < aliveCount; i += 1) workStacks[i] = cleanStacks[aliveIndices[i]!]!;
    let remTotal = totalChips;
    for (let place = 0; place < paidCount; place += 1) {
      let r = rand() * remTotal;
      let picked = aliveCount - 1;
      for (let i = 0; i < aliveCount; i += 1) {
        const w = workStacks[i]!;
        if (w <= 0) continue;
        r -= w;
        if (r <= 0) {
          picked = i;
          break;
        }
      }
      eq[aliveIndices[picked]!] = eq[aliveIndices[picked]!]! + effectivePayouts[place]!;
      remTotal -= workStacks[picked]!;
      workStacks[picked] = 0;
    }
  }

  const equities = Array.from(eq, (v) => v / samples);
  return deepFreeze({
    exact: false,
    tier: 'estimated',
    method: 'malmuth_harville_mc',
    totalChips,
    totalPrizePool: effectivePool,
    samples,
    equities,
    equityPctOfPool: equities.map((v) => (effectivePool > 0 ? (v / effectivePool) * 100 : 0)),
    chipEvEquities,
  });
}

/**
 * Computes ICM Bubble Factor and ICM-adjusted required equity for a hero call/all-in confrontation
 * against a specific villain stack.
 *
 * `stacks` represent players' stacks BEFORE calling `callChips` (i.e. Hero still holds `stacks[heroIndex]`
 * behind, and `potBeforeActionChips` is already in the middle; if Hero folds, Villain wins `potBeforeActionChips`).
 */
export function calculateBubbleFactor(input: BubbleFactorInput): BubbleFactorResult {
  const { stacks, payouts, heroIndex, villainIndex, potBeforeActionChips, callChips } = input;
  if (
    heroIndex < 0 ||
    heroIndex >= stacks.length ||
    villainIndex < 0 ||
    villainIndex >= stacks.length ||
    heroIndex === villainIndex
  ) {
    throw new RangeError('Hero and villain indices must be distinct valid seats');
  }
  const heroStack = stacks[heroIndex]!;
  const villainStack = stacks[villainIndex]!;
  const riskChips = Math.max(
    0,
    Math.min(heroStack, input.effectiveRiskChips ?? callChips),
  );
  const potChips = Math.max(0, potBeforeActionChips);
  const villainExtraMatch = Math.max(0, riskChips - Math.min(riskChips, callChips));
  const winGainChips = potChips + villainExtraMatch;

  // Scenario 1: Hero folds -> Villain collects potBeforeActionChips
  const foldStacks = [...stacks];
  foldStacks[villainIndex] = villainStack + potChips;

  // Scenario 2: Hero calls and wins -> Hero wins potBeforeActionChips + any extra matched chips
  const winStacks = [...stacks];
  winStacks[heroIndex] = heroStack + winGainChips;
  winStacks[villainIndex] = Math.max(0, villainStack - villainExtraMatch);

  // Scenario 3: Hero calls and loses -> Hero loses riskChips, Villain collects pot + riskChips
  const loseStacks = [...stacks];
  loseStacks[heroIndex] = Math.max(0, heroStack - riskChips);
  loseStacks[villainIndex] = villainStack + potChips + riskChips;

  const opts = { seed: input.seed, samples: input.samples };
  const foldIcm = calculateIcmEquities(foldStacks, payouts, opts);
  const winIcm = calculateIcmEquities(winStacks, payouts, opts);
  const loseIcm = calculateIcmEquities(loseStacks, payouts, opts);

  const foldVal = foldIcm.equities[heroIndex]!;
  const winVal = winIcm.equities[heroIndex]!;
  const loseVal = loseIcm.equities[heroIndex]!;

  const riskValue = Math.max(0, foldVal - loseVal);
  const rewardValue = Math.max(0, winVal - foldVal);
  const chipEvRequired =
    riskChips + winGainChips > 0 ? riskChips / (riskChips + winGainChips) : 0;
  const icmRequired =
    riskValue + rewardValue > 0 ? riskValue / (riskValue + rewardValue) : 0;
  const bubbleFactor =
    rewardValue > 0 && chipEvRequired > 0 && chipEvRequired < 1
      ? (riskValue / rewardValue) / (riskChips / Math.max(1e-9, winGainChips))
      : rewardValue > 0
        ? riskValue / rewardValue
        : 1;

  const exact = foldIcm.exact && winIcm.exact && loseIcm.exact;

  return deepFreeze({
    exact,
    tier: exact ? 'verified' : 'estimated',
    method: exact ? 'malmuth_harville_exact' : 'malmuth_harville_mc',
    foldEquityValue: foldVal,
    winEquityValue: winVal,
    loseEquityValue: loseVal,
    riskValue,
    rewardValue,
    bubbleFactor: Math.round(bubbleFactor * 1000) / 1000,
    chipEvRequiredEquityPct: Math.round(chipEvRequired * 1000) / 10,
    icmRequiredEquityPct: Math.round(icmRequired * 1000) / 10,
    riskPremiumPct: Math.round((icmRequired - chipEvRequired) * 1000) / 10,
  });
}
