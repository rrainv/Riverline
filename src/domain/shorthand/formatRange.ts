import { PREFLOP_MATRIX_RANKS } from '../../engine-api';

/** Shares this close to never or always are noise from mixing, and are written as never or always. */
const NOISE = 0.015;

/**
 * Writes hand-class shares (0 to 1) as range text that `parsePlayerHandInput` reads back, joining
 * neighbours with the same share: `{AA: 1, KK: 1, A5s: 0.4, A4s: 0.4}` gives `AA-KK, A5s-A4s:40%`.
 */
export function formatRangeText(shares: Readonly<Record<string, number>>): string {
  const ranks = PREFLOP_MATRIX_RANKS;
  const lines: string[][] = [ranks.map((r) => `${r}${r}`)];
  for (const suffix of ['s', 'o']) {
    ranks.forEach((high, i) => lines.push(ranks.slice(i + 1).map((low) => `${high}${low}${suffix}`)));
  }
  const percentOf = (cls: string) => {
    const share = shares[cls] ?? 0;
    if (share < NOISE) return 0;
    return share > 1 - NOISE ? 100 : Math.round(share * 100);
  };
  const clauses: string[] = [];
  for (const line of lines) {
    let start = 0;
    while (start < line.length) {
      const pct = percentOf(line[start]!);
      let end = start;
      while (end + 1 < line.length && percentOf(line[end + 1]!) === pct) end += 1;
      if (pct > 0) {
        const hands = end === start ? line[start]! : `${line[start]}-${line[end]}`;
        clauses.push(pct === 100 ? hands : `${hands}:${pct}%`);
      }
      start = end + 1;
    }
  }
  return clauses.join(', ');
}
