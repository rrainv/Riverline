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

function colorizeChildren(children: ComponentChildren): ComponentChildren {
  if (typeof children === 'string') return renderColorizedCards(children);
  if (Array.isArray(children)) {
    return children.map((child) =>
      typeof child === 'string' ? renderColorizedCards(child) : child,
    );
  }
  return children;
}

/**
 * Isolates poker cards, ranges, amounts, and position codes left-to-right
 * inside right-to-left (Hebrew) sentences, with tabular numerals and
 * deck-aware suit coloring (2-color and 4-color deck).
 */
export function PokerNotation({ children, className }: PokerNotationProps) {
  const cls = className ? `${styles.notation} ${className}` : styles.notation;
  return (
    <bdi dir="ltr" className={cls}>
      {colorizeChildren(children)}
    </bdi>
  );
}
