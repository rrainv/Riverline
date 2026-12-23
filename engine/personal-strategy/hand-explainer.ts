import { deepFreeze } from '../freeze';

export type HandExplainerReasonId =
  | 'mixed_indifferent'
  | 'one_sided_close'
  | 'premium_value'
  | 'blocker_jam'
  | 'suited_playability'
  | 'pocket_pair_equity'
  | 'pocket_pair_postflop'
  | 'broadway_top_pair'
  | 'position_fold';

export interface HandExplainerInput {
  readonly handClass: string;
  readonly position: string;
  readonly stackBb: number;
  readonly dominantAction: string;
  readonly dominantPct: number;
  readonly isCloseCall?: boolean;
  readonly street?: 'preflop' | 'flop' | 'turn' | 'river';
}

export interface HandExplainerResult {
  readonly reasonId: HandExplainerReasonId;
  readonly params: Readonly<Record<string, string | number>>;
}

const PREMIUM_HANDS = new Set(['AA', 'KK', 'QQ', 'JJ', 'AKs', 'AKo']);
const BROADWAY_RANKS = new Set(['A', 'K', 'Q', 'J', 'T']);

/**
 * Deterministic 1-sentence plain-language explanation for why a hand class takes its dominant action.
 */
export function explainHandClassDecision(input: HandExplainerInput): HandExplainerResult {
  const hc = input.handClass.trim();
  const pos = input.position.trim() || 'BTN';
  const stackBb = Math.max(1, Math.round(input.stackBb));
  const act = input.dominantAction.toLowerCase();
  const pct = Math.round(input.dominantPct);
  const r1 = hc[0] ?? 'A';
  const r2 = hc[1] ?? 'K';
  const suited = hc[2] === 's';
  const isPair = hc.length === 2;

  // One action nearly always, yet some suits are close: not "either play", and maybe not every other action.
  if (input.isCloseCall && pct >= 90) {
    return deepFreeze({
      reasonId: 'one_sided_close',
      params: { hand: hc, pct, action: input.dominantAction },
    });
  }

  if (input.isCloseCall || (pct > 30 && pct < 68)) {
    return deepFreeze({
      reasonId: 'mixed_indifferent',
      params: { hand: hc, pct, action: input.dominantAction },
    });
  }

  if (PREMIUM_HANDS.has(hc) && act !== 'fold') {
    return deepFreeze({
      reasonId: 'premium_value',
      params: { hand: hc, pos, stackBb },
    });
  }

  if (act === 'fold') {
    return deepFreeze({
      reasonId: 'position_fold',
      params: { hand: hc, pos, stackBb },
    });
  }

  if (stackBb <= 22 && (r1 === 'A' || r1 === 'K') && (act === 'jam' || act === 'all_in' || act === 'raise')) {
    return deepFreeze({
      reasonId: 'blocker_jam',
      params: { hand: hc, stackBb, pos },
    });
  }

  if (isPair) {
    return deepFreeze({
      reasonId: input.street && input.street !== 'preflop' ? 'pocket_pair_postflop' : 'pocket_pair_equity',
      params: { hand: hc, stackBb, pos },
    });
  }

  if (suited && (r1 === 'A' || !BROADWAY_RANKS.has(r2))) {
    return deepFreeze({
      reasonId: 'suited_playability',
      params: { hand: hc, stackBb, pos },
    });
  }

  return deepFreeze({
    reasonId: 'broadway_top_pair',
    params: { hand: hc, stackBb, pos },
  });
}
