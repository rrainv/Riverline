import { formatRangeText } from './formatRange';

/** A written exact combo, such as `AsKs`. */
const EXACT_CARDS = /[2-9TJQKA][shdc][2-9TJQKA][shdc]/;

/**
 * One click on a range grid: adds or removes a hand class in the range as written. Text that a
 * rewrite would change in meaning (shares or exact cards inside a group) is returned as it was.
 */
export function toggleRangeClass(text: string, handClass: string, inRange: ReadonlySet<string>): string {
  const tokens = text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const others = tokens.filter((t) => t !== handClass && !t.startsWith(`${handClass}:`));
  if (others.length < tokens.length) return others.join(', ');
  if (!inRange.has(handClass)) return [...tokens, handClass].join(', ');
  if (text.includes(':') || EXACT_CARDS.test(text)) return text;
  return formatRangeText(Object.fromEntries([...inRange].filter((c) => c !== handClass).map((c) => [c, 1])));
}
