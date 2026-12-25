import type { SolvedNodeInspection } from '../../engine-api';
import { classifyComboAgainstBoard } from '../equity/rangeBreakdown';

export type NodeCompositionBucketId =
  | 'sets_plus'
  | 'two_pair'
  | 'top_overpair'
  | 'mid_weak_pair'
  | 'draws'
  | 'air';

export interface NodeCompositionBucket {
  readonly id: NodeCompositionBucketId;
  /** Share of the acting player's live range at this node (0..100). */
  readonly sharePct: number;
  /** Weighted bet/raise/all-in frequency for combos in this bucket (0..100). */
  readonly betRaisePct: number;
  /** Weighted check/call frequency for combos in this bucket (0..100). */
  readonly checkCallPct: number;
  /** Weighted fold frequency for combos in this bucket (0..100). */
  readonly foldPct: number;
}

const ORDER: readonly NodeCompositionBucketId[] = [
  'sets_plus',
  'two_pair',
  'top_overpair',
  'mid_weak_pair',
  'draws',
  'air',
];

function mapBucket(raw: ReturnType<typeof classifyComboAgainstBoard>): NodeCompositionBucketId {
  if (raw === 'sets_plus' || raw === 'two_pair' || raw === 'top_overpair' || raw === 'mid_weak_pair' || raw === 'air') {
    return raw;
  }
  return 'draws';
}

/**
 * Summarizes the acting player's live range composition and action mix by hand category
 * at a solved postflop node, so users can see how ranges polarize or cap along a line.
 */
export function summarizeNodeRangeComposition(
  inspection: SolvedNodeInspection,
  board: readonly string[],
): readonly NodeCompositionBucket[] {
  if (board.length < 3 || !inspection.combosByHandClass) return [];

  const betRaiseLabels = new Set<string>();
  const checkCallLabels = new Set<string>();
  const foldLabels = new Set<string>();
  for (const act of inspection.actions) {
    if (act.kind === 'bet' || act.kind === 'raise' || act.kind === 'all_in') betRaiseLabels.add(act.label);
    else if (act.kind === 'check' || act.kind === 'call') checkCallLabels.add(act.label);
    else if (act.kind === 'fold') foldLabels.add(act.label);
  }

  const acc = new Map<NodeCompositionBucketId, { w: number; bet: number; cc: number; fold: number }>();
  for (const id of ORDER) acc.set(id, { w: 0, bet: 0, cc: 0, fold: 0 });

  let totalW = 0;
  for (const list of Object.values(inspection.combosByHandClass)) {
    for (const combo of list) {
      if (!(combo.weight > 0)) continue;
      const bucket = mapBucket(classifyComboAgainstBoard(combo.cards, board));
      const slot = acc.get(bucket)!;
      let betF = 0;
      let ccF = 0;
      let foldF = 0;
      for (const [label, freq] of Object.entries(combo.actionFrequencies)) {
        if (betRaiseLabels.has(label)) betF += freq;
        else if (checkCallLabels.has(label)) ccF += freq;
        else if (foldLabels.has(label)) foldF += freq;
      }
      slot.w += combo.weight;
      slot.bet += combo.weight * betF;
      slot.cc += combo.weight * ccF;
      slot.fold += combo.weight * foldF;
      totalW += combo.weight;
    }
  }

  if (totalW <= 1e-12) return [];

  const out: NodeCompositionBucket[] = [];
  for (const id of ORDER) {
    const slot = acc.get(id)!;
    const sharePct = (slot.w / totalW) * 100;
    if (sharePct < 0.5) continue;
    out.push({
      id,
      sharePct: Math.round(sharePct * 10) / 10,
      betRaisePct: Math.round((slot.bet / slot.w) * 100),
      checkCallPct: Math.round((slot.cc / slot.w) * 100),
      foldPct: Math.round((slot.fold / slot.w) * 100),
    });
  }
  return out;
}
