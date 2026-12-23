import { deepFreeze } from '../freeze';
import { actsLaterAfterFlop } from '../personal-strategy/preflop-ranges';
import type { ParsedSpotIntent } from './facts';

const CARD_REGEX = /[2-9TJQKA][cdhs]/gi;
const HAND_CLASS_REGEX = /\b([2-9TJQKA]{2}[so]?)\b/i;

function normalizeBoard(raw: string): string[] {
  const matches = raw.match(CARD_REGEX) ?? [];
  return matches.slice(0, 5).map((c) => `${c[0]!.toUpperCase()}${c[1]!.toLowerCase()}`);
}

/**
 * NL §3.2 #5: Deterministic Spot-from-Text grammar parser for the Command Palette (Ctrl+K).
 * Zero LLM, instant local parsing in EN / RU / HE:
 * - "AK vs QQ on Qh7c2h" / "AK против QQ на Qh7c2h" / "AK מול QQ על Qh7c2h" -> equity_matchup
 * - "AhKh vs QsQd vs JcTc on Qh7h2c" -> multiway_spot (when 2+ villains & board >= 3)
 * - "push 10bb BTN K8s" / "пуш 12бб SB" / "פוש 10bb BTN" -> pushfold_spot
 * - "solve BTN vs BB on Ks7d2c 40bb" / "посчитай Ks7d2c 50bb" -> solver_spot
 */
export function parseSpotFromText(rawQuery: string): ParsedSpotIntent | null {
  const q = rawQuery.trim();
  if (q.length < 4) return null;

  // 1. Direct Solver intent: "solve BTN vs BB on Ks7d2c 40bb" / "посчитай Ks7d2c 40бб" / "פתור Ks7d2c"
  const solveMatch = /(?:^|\s)(solve|solver|dcfr|посчитай|солвер|פתור|סולבר)(?=\s|$)/i.test(q);
  if (solveMatch) {
    const board = normalizeBoard(q);
    if (board.length >= 3) {
      const posMatches = [...q.matchAll(/\b(UTG|LJ|HJ|CO|BTN|SB|BB)\b/gi)].map((m) =>
        m[1]!.toUpperCase(),
      );
      // The later seat after the flop is in position, whichever way round they were typed.
      const [first, second] = posMatches;
      const firstIsIp = Boolean(first && second && actsLaterAfterFlop(first, second));
      const potMatch = q.match(/(?:pot|банк|קופה)\s*(\d{1,3}(?:\.\d+)?)\s*(?:bb|бб)?/i);
      const stackMatch = q.match(/(\d{1,3}(?:\.\d+)?)\s*(?:bb|бб)(?!\s*(?:pot|банк|קופה)(?!\s*\d))/i);
      return deepFreeze({
        kind: 'solver_spot',
        board,
        oopPos: firstIsIp ? second : first,
        ipPos: firstIsIp ? first : second,
        potBb: potMatch ? Number(potMatch[1]) : undefined,
        stackBb: stackMatch ? Number(stackMatch[1]) : undefined,
        rawQuery: q,
      });
    }
  }

  // 2. Push/Fold intent (EN / RU / HE): "push 10bb BTN K8s" / "пуш 12бб SB" / "פוש 10bb BTN"
  const pushMatch = /(?:^|\s)(push|shove|jam|icm|пуш|оллин|олл-ин|פוש|אול-אין)(?=\s|$)/i.test(q);
  const stackMatch = q.match(/(\d{1,3}(?:\.\d+)?)\s*(?:bb|бб)(?=\s|$)/i);
  if (pushMatch && stackMatch) {
    const stackBb = Number(stackMatch[1]);
    if (Number.isFinite(stackBb) && stackBb >= 1 && stackBb <= 100) {
      const posMatch = q.match(/\b(UTG|LJ|HJ|CO|BTN|SB|BB)\b/i);
      const withoutKeywords = q
        .replace(/(?:^|\s)(push|shove|jam|icm|пуш|оллин|олл-ин|פוש|אול-אין)(?=\s|$)/gi, ' ')
        .replace(/\b(UTG|LJ|HJ|CO|BTN|SB|BB)\b/gi, ' ')
        .replace(/(\d{1,3}(?:\.\d+)?)\s*(?:bb|бб)(?=\s|$)/gi, ' ');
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

  // 3. Matchup intent (EN / RU / HE): "<hero> vs/против/מול <v1> [...] [on/на/על <board>]"
  const vsRegex = /\s+(?:vs|против|מול)\s+/i;
  if (vsRegex.test(q)) {
    const onSplit = q.split(/\s+(?:on|на|על)\s+/i);
    const handsPart = onSplit[0] ?? '';
    const boardPart = onSplit[1] ?? '';
    const board = normalizeBoard(boardPart);
    const sides = handsPart
      .split(vsRegex)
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
