import { encodeCard } from '../evaluator';

export const CFV_NUM_DECILES = 10;
export const CFV_FEATURE_DIM = 6 + CFV_NUM_DECILES * 2; // 26
export const CFV_OUTPUT_DIM = CFV_NUM_DECILES * 2; // 20 (10 OOP + 10 IP decile CFVs / pot)

export interface CfvLeafFeatureInput {
  readonly board: readonly string[];
  readonly potBb: number;
  readonly effectiveStackBb: number;
  /** Live combo showdown/strength scores sorted ascending (or arbitrary order). */
  readonly scores: ArrayLike<number>;
  readonly oopWeights: ArrayLike<number>;
  readonly ipWeights: ArrayLike<number>;
}

export interface CfvLeafFeatures {
  readonly features: Float32Array;
  readonly oopDecileMass: Float32Array;
  readonly ipDecileMass: Float32Array;
  /** Maps each live combo index i -> decile bucket 0..9 based on sorted score percentile. */
  readonly comboDecile: Uint8Array;
}

/**
 * Extracts a compact, permutation-invariant 26-dimensional feature vector from any
 * River (5-card) or Turn (4-card) subgame state:
 * - [0..5]: log(1+SPR), pot/(pot+stack), highRank/14, pairedFlag, flushFlag, connectedness
 * - [6..15]: OOP 10-decile normalized range mass across live combo showdown ranks
 * - [16..25]: IP 10-decile normalized range mass across live combo showdown ranks
 */
export function extractCfvLeafFeatures(input: CfvLeafFeatureInput): CfvLeafFeatures {
  const { board, potBb, effectiveStackBb, scores, oopWeights, ipWeights } = input;
  const n = scores.length;
  const features = new Float32Array(CFV_FEATURE_DIM);
  const oopDecileMass = new Float32Array(CFV_NUM_DECILES);
  const ipDecileMass = new Float32Array(CFV_NUM_DECILES);
  const comboDecile = new Uint8Array(n);

  const safePot = Math.max(0.5, potBb);
  const safeStack = Math.max(0, effectiveStackBb);
  const spr = safeStack / safePot;

  // Board texture scalars
  const ranks: number[] = [];
  const suitCounts = [0, 0, 0, 0];
  const rankCounts = new Map<number, number>();
  for (const c of board) {
    const code = encodeCard(c);
    const r = (code >> 2) + 2;
    const s = code & 3;
    ranks.push(r);
    suitCounts[s] = suitCounts[s]! + 1;
    rankCounts.set(r, (rankCounts.get(r) ?? 0) + 1);
  }
  ranks.sort((a, b) => a - b);
  const highRank = ranks.length > 0 ? ranks[ranks.length - 1]! : 10;
  let pairedFlag = 0;
  for (const cnt of rankCounts.values()) {
    if (cnt >= 2) pairedFlag = 1;
  }
  const maxSuit = Math.max(...suitCounts);
  const flushFlag = maxSuit >= 4 ? 1 : maxSuit === 3 ? 0.5 : 0;

  let closeGaps = 0;
  for (let i = 1; i < ranks.length; i += 1) {
    const gap = ranks[i]! - ranks[i - 1]!;
    if (gap > 0 && gap <= 2) closeGaps += 1;
  }
  const connectedness = ranks.length > 1 ? closeGaps / (ranks.length - 1) : 0;

  features[0] = Math.log1p(spr) / 3.0;
  features[1] = safePot / (safePot + safeStack);
  features[2] = highRank / 14.0;
  features[3] = pairedFlag;
  features[4] = flushFlag;
  features[5] = connectedness;

  if (n === 0) {
    return { features, oopDecileMass, ipDecileMass, comboDecile };
  }

  // Compute rank-order percentile for each combo (handles both pre-sorted and unsorted scores)
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => scores[a]! - scores[b]!);

  let oopTotal = 0;
  let ipTotal = 0;
  for (let pos = 0; pos < n; pos += 1) {
    const idx = order[pos]!;
    const dec = Math.min(CFV_NUM_DECILES - 1, Math.floor((pos * CFV_NUM_DECILES) / n));
    comboDecile[idx] = dec;
    const ow = Math.max(0, oopWeights[idx]!);
    const iw = Math.max(0, ipWeights[idx]!);
    oopDecileMass[dec] = oopDecileMass[dec]! + ow;
    ipDecileMass[dec] = ipDecileMass[dec]! + iw;
    oopTotal += ow;
    ipTotal += iw;
  }

  for (let d = 0; d < CFV_NUM_DECILES; d += 1) {
    const om = oopTotal > 0 ? oopDecileMass[d]! / oopTotal : 0;
    const im = ipTotal > 0 ? ipDecileMass[d]! / ipTotal : 0;
    oopDecileMass[d] = om;
    ipDecileMass[d] = im;
    features[6 + d] = om;
    features[6 + CFV_NUM_DECILES + d] = im;
  }

  return { features, oopDecileMass, ipDecileMass, comboDecile };
}
