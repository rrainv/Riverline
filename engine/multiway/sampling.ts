import { encodeCard } from '../evaluator';
import { HOLDEM_COMBOS } from '../holdem-combos';
import { contributionLayers } from '../pot-layers';

/** Shared pieces of the multiway samplers. */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ComboCodes {
  readonly id: string;
  readonly handClass: string;
  readonly c0: number;
  readonly c1: number;
}

export const ALL_COMBOS: readonly ComboCodes[] = HOLDEM_COMBOS.map((c) => ({
  id: c.id,
  handClass: c.handClass,
  c0: encodeCard(c.cards[0]),
  c1: encodeCard(c.cards[1]),
}));

/** Running mean and variance of a sampled quantity. */
export class RunningStat {
  n = 0;
  mean = 0;
  private m2 = 0;
  push(x: number): void {
    this.n += 1;
    const d = x - this.mean;
    this.mean += d / this.n;
    this.m2 += d * (x - this.mean);
  }
  get standardError(): number {
    return this.n > 1 ? Math.sqrt(this.m2 / (this.n - 1) / this.n) : 0;
  }
}

export interface PotEntry {
  /** Chips put in (on the street being priced, or in total before the flop). */
  readonly putIn: number;
  /** Still in the hand, so able to win. */
  readonly live: boolean;
  /** Showdown score, higher is better. Ignored unless live. */
  readonly score: number;
}

/**
 * Chips `entries[hero]` collects when the pots are settled. `dead` is money already in the middle that
 * every live player can win. An amount nobody matched goes back to whoever put it in.
 */
export function potShare(entries: readonly PotEntry[], dead: number, hero: number): number {
  const me = entries[hero]!;
  const award = (amount: number, eligible: readonly PotEntry[]): number => {
    if (!eligible.includes(me)) return 0;
    let best = -Infinity;
    for (const e of eligible) best = Math.max(best, e.score);
    if (me.score < best) return 0;
    return amount / eligible.filter((e) => e.score === best).length;
  };
  let pendingDead = dead;
  let total = 0;
  for (const layer of contributionLayers(entries, (e) => e.putIn)) {
    const amount = (layer.ceiling - layer.floor) * layer.contributors.length;
    if (layer.contributors.length === 1) {
      total += layer.contributors[0] === me ? amount : 0;
      continue;
    }
    total += award(amount + pendingDead, layer.contributors.filter((e) => e.live));
    pendingDead = 0;
  }
  if (pendingDead > 0) total += award(pendingDead, entries.filter((e) => e.live));
  return total;
}
