import { deepFreeze } from '../freeze';
import type { ParsedSpotIntent } from './facts';

const CARD_REGEX = /[2-9TJQKA][cdhs]/gi;
const HAND_CLASS_REGEX = /\b([2-9TJQKA]{2}[so]?)\b/i;

function normalizeBoard(raw: string): string[] {
  const matches = raw.match(CARD_REGEX) ?? [];
  return matches.slice(0, 5).map((c) => `${c[0]!.toUpperCase()}${c[1]!.toLowerCase()}`);
}

/**
 * NL §3.2 #5: Deterministic Spot-from-Text grammar parser for the Command Palette (Ctrl+K).
 * Zero LLM, instant local parsing:
 * - "AK vs QQ on Qh7c2h" -> equity_matchup
 * - "AhKh vs QsQd vs JcTc on Qh7h2c" -> multiway_spot (when 2+ villains & board >= 3)
 * - "push 10bb BTN K8s" / "shove 12bb SB" -> pushfold_spot
 */
export function parseSpotFromText(rawQuery: string): ParsedSpotIntent | null {
  const q = rawQuery.trim();
  if (q.length < 4) return null;

  // 1. Push/Fold intent: "push 10bb BTN K8s" or "10bb push BTN" or "shove 12 bb"
  const pushMatch = q.match(/\b(push|shove|jam|icm)\b/i);
  const stackMatch = q.match(/\b(\d{1,3}(?:\.\d+)?)\s*bb\b/i);
  if (pushMatch && stackMatch) {
    const stackBb = Number(stackMatch[1]);
    if (Number.isFinite(stackBb) && stackBb >= 1 && stackBb <= 100) {
      const posMatch = q.match(/\b(UTG|LJ|HJ|CO|BTN|SB|BB)\b/i);
      const withoutKeywords = q
        .replace(/\b(push|shove|jam|icm|UTG|LJ|HJ|CO|BTN|SB|BB)\b/gi, '')
        .replace(/\b\d{1,3}(?:\.\d+)?\s*bb\b/gi, '');
      const handMatch = withoutKeywords.match(HAND_CLASS_REGEX);
      return deepFreeze({
        kind: 'pushfold_spot',
        stackBb,
        position: posMatch ? posMatch[1]!.toUpperCase() : undefined,
        hand: handMatch ? handMatch[1]! : undefined,
        rawQuery: q,
      });
    }
  }

  // 2. Matchup intent: "<hero> vs <v1> [vs <v2> ...] [on <board>]"
  if (/\bvs\b/i.test(q)) {
    const onSplit = q.split(/\bon\b/i);
    const handsPart = onSplit[0] ?? '';
    const boardPart = onSplit[1] ?? '';
    const board = normalizeBoard(boardPart);
    const sides = handsPart
      .split(/\bvs\b/i)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);

    if (sides.length >= 2) {
      const hero = sides[0]!;
      const villains = sides.slice(1, 6);
      if (villains.length >= 2 && board.length >= 3) {
        return deepFreeze({
          kind: 'multiway_spot',
          hero,
          opponents: villains,
          board,
          rawQuery: q,
        });
      }
      return deepFreeze({
        kind: 'equity_matchup',
        hero,
        villains,
        board,
        rawQuery: q,
      });
    }
  }

  return null;
}
