import { HOLDEM_COMBOS, holdemComboIdForCards } from './holdem-combos';

/** Combo id to weight. A weight is reach (0..1), not a count. */
export type ComboRange = Readonly<Record<string, number>>;

/**
 * Spreads hand-class frequencies evenly over each class's suit combinations, dropping any
 * combo that uses a dead card. Even spreading is right before any board exists, because
 * the suits of a class are interchangeable until the board breaks the symmetry.
 */
export function comboRangeFromClassFrequencies(
  frequencyByClass: Readonly<Record<string, number>>,
  deadCards: readonly string[],
): ComboRange {
  const dead = new Set(deadCards);
  const out: Record<string, number> = {};
  for (const combo of HOLDEM_COMBOS) {
    const freq = frequencyByClass[combo.handClass] ?? 0;
    if (freq <= 0) continue;
    if (dead.has(combo.cards[0]) || dead.has(combo.cards[1])) continue;
    out[combo.id] = freq;
  }
  return out;
}

/**
 * Bayes step: multiplies each combo's reach by the probability that a player holding it
 * takes the observed action. `probabilityOfAction` is the strategy's frequency for that action.
 */
export function narrowRange(
  range: ComboRange,
  probabilityOfAction: (comboId: string) => number,
): ComboRange {
  const out: Record<string, number> = {};
  for (const [comboId, weight] of Object.entries(range)) {
    const p = probabilityOfAction(comboId);
    const next = weight * Math.min(1, Math.max(0, p));
    if (next > 0) out[comboId] = next;
  }
  return out;
}

/** Removes every combo that uses one of `deadCards` (a board card, or a player's known hole card). */
export function removeDeadCards(range: ComboRange, deadCards: readonly string[]): ComboRange {
  const dead = new Set(deadCards);
  const comboCards = new Map(HOLDEM_COMBOS.map((c) => [c.id, c.cards] as const));
  const out: Record<string, number> = {};
  for (const [comboId, weight] of Object.entries(range)) {
    const cards = comboCards.get(comboId);
    if (!cards || dead.has(cards[0]) || dead.has(cards[1])) continue;
    out[comboId] = weight;
  }
  return out;
}

/** Sum of reach, in combos. A flat 1.0 range over all 1,326 combos reports 1,326. */
export function rangeWeight(range: ComboRange): number {
  let sum = 0;
  for (const weight of Object.values(range)) sum += weight;
  return sum;
}

/**
 * Makes sure one combo is present, so a solver can report a strategy for it. Returns the range
 * and whether the combo had to be added (it then lay outside the baseline range).
 */
export function includeCombo(
  range: ComboRange,
  cards: readonly [string, string],
  minWeight: number,
): { readonly range: ComboRange; readonly added: boolean } {
  const id = holdemComboIdForCards(cards);
  if ((range[id] ?? 0) > 0) return { range, added: false };
  return { range: { ...range, [id]: minWeight }, added: true };
}
