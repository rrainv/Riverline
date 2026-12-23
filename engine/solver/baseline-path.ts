import { baselineBandFor, type BaselineBand } from '../baseline-band';
import type { RiverTreeNode } from './river-subgame';

/** One recorded action on the street being judged, in table order. */
export interface ObservedStreetAction {
  readonly type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'all_in';
  /** Street total the actor put in after this action, in bb ("bet to" / "raise to"). */
  readonly amountToBb?: number;
  /** Player 0 in a solved tree is out of position. */
  readonly actorIsOop: boolean;
}

export type TreeWalkFailure = 'wrong_actor' | 'action_not_in_tree' | 'tree_ended';

export interface TreeWalkStep {
  readonly nodeId: number;
  readonly actionIndex: number;
  readonly label: string;
  /** Set when the recorded size is not a size in the tree; the nearest one was used. */
  readonly sizeMatch: { readonly observedBb: number; readonly treeBb: number } | null;
}

export type TreeWalkResult =
  | { readonly ok: true; readonly steps: readonly TreeWalkStep[]; readonly endNodeId: number }
  | { readonly ok: false; readonly reason: TreeWalkFailure; readonly steps: readonly TreeWalkStep[] };

/** Within this many bb a recorded size counts as the tree's size, with no note. */
const SIZE_TOLERANCE_BB = 0.26;

/**
 * Follows recorded actions down a solved betting tree. Sizes the tree does not have are mapped
 * to the nearest size it has, and the step says so, so the screen can show both.
 */
export function walkObservedActions(
  tree: readonly RiverTreeNode[],
  actions: readonly ObservedStreetAction[],
): TreeWalkResult {
  const steps: TreeWalkStep[] = [];
  let nodeId = 0;
  for (const observed of actions) {
    const node = tree[nodeId];
    if (!node || node.terminal) return { ok: false, reason: 'tree_ended', steps };
    if ((node.player === 0) !== observed.actorIsOop) return { ok: false, reason: 'wrong_actor', steps };

    let pick = -1;
    let sizeMatch: TreeWalkStep['sizeMatch'] = null;
    if (observed.type === 'fold' || observed.type === 'check' || observed.type === 'call') {
      pick = node.actions.findIndex((a) => a.kind === observed.type);
    } else {
      const sized = node.actions
        .map((a, i) => ({ a, i }))
        .filter(({ a }) => (observed.type === 'all_in' ? a.kind === 'all_in' : a.kind === 'bet' || a.kind === 'raise' || a.kind === 'all_in'));
      const target = observed.amountToBb;
      if (observed.type === 'all_in' || target === undefined) {
        pick = sized.find(({ a }) => a.kind === 'all_in')?.i ?? -1;
      } else {
        let best = -1;
        let bestDiff = Number.POSITIVE_INFINITY;
        for (const { a, i } of sized) {
          const diff = Math.abs((a.amountBb ?? 0) - target);
          if (diff < bestDiff) {
            bestDiff = diff;
            best = i;
          }
        }
        pick = best;
        if (best >= 0 && bestDiff > SIZE_TOLERANCE_BB) {
          sizeMatch = { observedBb: target, treeBb: node.actions[best]!.amountBb ?? 0 };
        }
      }
    }
    if (pick < 0) return { ok: false, reason: 'action_not_in_tree', steps };
    const edge = node.actions[pick]!;
    steps.push({ nodeId, actionIndex: pick, label: edge.label, sizeMatch });
    nodeId = edge.nextNodeId;
  }
  return { ok: true, steps, endNodeId: nodeId };
}

export interface StreetActionOption {
  readonly label: string;
  readonly kind: string;
  /** Street total in bb for bets, raises and all-ins; null for check, call and fold. */
  readonly amountBb: number | null;
  readonly freqPct: number;
  /** Expected value of this action for the hand, in bb, when the solver reports it. */
  readonly evBb?: number;
}

export interface StreetBaselineVerdict {
  readonly options: readonly StreetActionOption[];
  readonly playedIndex: number;
  readonly playedPct: number;
  /** What the played action gives up against the best one, in bb (zero or more), when EVs exist. */
  readonly evGapBb?: number;
  readonly band: BaselineBand;
  readonly sizeMatch: TreeWalkStep['sizeMatch'];
}

/** A difference below this is noise on any street. */
const COST_FLOOR_BB = 0.1;
const SOLVED_COST_FLOOR_POT_SHARE = 0.01;
/**
 * The flop network's action values are rough: against exact solves of ten flops C3_split was off by 1.5%
 * of the pot in the middle case and 11% in the worst tenth. Asking for this much cost and a rarely
 * played action, 4% of the flagged actions were fine after all and 86% of the real errors were flagged.
 */
const FLOP_COST_FLOOR_POT_SHARE = 0.05;

/** Whether what a decision gives up is larger than what the solve behind it can be off by. */
export function costStandsOut(d: {
  readonly street: 'flop' | 'turn' | 'river';
  readonly band: BaselineBand;
  readonly evGapBb?: number;
  readonly potBb: number;
}): boolean {
  if (d.evGapBb === undefined) return false;
  if (d.street === 'flop' && d.band !== 'far') return false;
  const share = d.street === 'flop' ? FLOP_COST_FLOOR_POT_SHARE : SOLVED_COST_FLOOR_POT_SHARE;
  return d.evGapBb >= Math.max(COST_FLOOR_BB, share * d.potBb);
}

/**
 * Reads the baseline mix for one combo at a decision node and bands the action played.
 * `strategy` is the node's flat average strategy, laid out as action times combo count
 * (`strategy[a * comboCount + i]`), as the native solver returns it.
 */
export function buildStreetBaselineVerdict(params: {
  readonly node: RiverTreeNode;
  readonly strategy: readonly number[];
  readonly comboCount: number;
  readonly comboIndex: number;
  readonly playedActionIndex: number;
  readonly sizeMatch: TreeWalkStep['sizeMatch'];
  /** Per-action EV for this hand, aligned with the node's actions, when known. */
  readonly evsBb?: readonly (number | undefined)[];
}): StreetBaselineVerdict | null {
  const { node, strategy, comboCount, comboIndex } = params;
  if (node.terminal) return null;
  const na = node.actions.length;
  if (strategy.length !== na * comboCount || comboIndex < 0 || comboIndex >= comboCount) return null;
  const options: StreetActionOption[] = node.actions.map((a, i) => {
    const ev = params.evsBb?.[i];
    return {
      label: a.label,
      kind: a.kind,
      amountBb: a.amountBb,
      freqPct: Math.round((strategy[i * comboCount + comboIndex] ?? 0) * 1000) / 10,
      ...(ev !== undefined && Number.isFinite(ev) ? { evBb: ev } : {}),
    };
  });
  const evs = options.map((o) => o.evBb).filter((v): v is number => v !== undefined);
  const playedEv = options[params.playedActionIndex]?.evBb;
  const evGapBb =
    playedEv !== undefined && evs.length === options.length ? Math.max(0, Math.max(...evs) - playedEv) : undefined;
  const played = options[params.playedActionIndex];
  if (!played) return null;
  return {
    options,
    playedIndex: params.playedActionIndex,
    playedPct: played.freqPct,
    ...(evGapBb !== undefined ? { evGapBb } : {}),
    band: baselineBandFor(played.freqPct),
    sizeMatch: params.sizeMatch,
  };
}
