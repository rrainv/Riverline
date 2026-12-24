import type { ComponentChildren } from 'preact';
import styles from './PokerNotation.module.css';

export interface PokerNotationProps {
  children: ComponentChildren;
  className?: string;
}

const INLINE_CARD_RE = /(?:10|[AKQJT2-9])([♠♥♦♣]\uFE0E?)/g;

/**
 * Splits a string and wraps inline card tokens (e.g. `K♠`, `Q♦`, `7♣`, `2♥`)
 * in deck-aware suit-colored spans while preserving exact textContent.
 */
export function renderColorizedCards(text: string): ComponentChildren {
  if (!/[♠♥♦♣]/.test(text)) return text;
  const parts: ComponentChildren[] = [];
  let lastIndex = 0;
  INLINE_CARD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;
  while ((match = INLINE_CARD_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const suitChar = match[1]?.[0];
    const suitClass =
      suitChar === '♥'
        ? styles.suitHeart
        : suitChar === '♦'
          ? styles.suitDiamond
          : suitChar === '♣'
            ? styles.suitClub
            : '';
    parts.push(
      <bdi key={`c-${keyIdx++}`} dir="ltr" className={suitClass ? `${styles.cardToken} ${suitClass}` : styles.cardToken}>
        {token}
      </bdi>,
    );
    lastIndex = match.index + token.length;
  }
  if (lastIndex === 0) return text;
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

const HEBREW_RE = /[\u0590-\u05FF]/;
/**
 * A stretch without Hebrew letters, such as "13.5 bb" or "A♥ K♥ 7♣": from its first letter, digit or
 * signed number to its last, so brackets and dashes around it still belong to the Hebrew sentence.
 */
const NOTATION_RUN_RE =
  /(?:[+\-\u2212](?=[$€₪]?\d))?[$€₪A-Za-z0-9](?:[^\u0590-\u05FF]*(?:[A-Za-z0-9%+$€₪]|[♠♥♦♣]\uFE0E?))?/g;

/** Keeps each piece of notation left-to-right inside a Hebrew phrase. */
function isolateNotation(text: string): ComponentChildren {
  const parts: ComponentChildren[] = [];
  let last = 0;
  for (const match of text.matchAll(NOTATION_RUN_RE)) {
    parts.push(
      text.slice(last, match.index),
      <bdi key={`n-${match.index}`} dir="ltr">
        {renderColorizedCards(match[0])}
      </bdi>,
    );
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return parts;
}

/** Coloured cards for a sentence in the reading font; in Hebrew, notation also stays left-to-right. */
export function renderSentence(text: string): ComponentChildren {
  return HEBREW_RE.test(text) ? isolateNotation(text) : renderColorizedCards(text);
}

function mapStrings(children: ComponentChildren, render: (text: string) => ComponentChildren): ComponentChildren {
  if (typeof children === 'string') return render(children);
  if (Array.isArray(children)) return children.map((child) => (typeof child === 'string' ? render(child) : child));
  return children;
}

function hasHebrew(children: ComponentChildren): boolean {
  if (typeof children === 'string') return HEBREW_RE.test(children);
  return Array.isArray(children) && children.some((child) => typeof child === 'string' && HEBREW_RE.test(child));
}

/**
 * Isolates poker cards, ranges, amounts, and position codes left-to-right
 * inside right-to-left (Hebrew) sentences, with tabular numerals and
 * deck-aware suit coloring (2-color and 4-color deck). A phrase with Hebrew words in it reads
 * right-to-left, with only the notation inside it kept left-to-right.
 */
export function PokerNotation({ children, className }: PokerNotationProps) {
  const cls = className ? `${styles.notation} ${className}` : styles.notation;
  const hebrew = hasHebrew(children);
  return (
    <bdi dir={hebrew ? 'rtl' : 'ltr'} className={cls}>
      {mapStrings(children, hebrew ? isolateNotation : renderColorizedCards)}
    </bdi>
  );
}
