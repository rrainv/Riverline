import { HOLDEM_COMBOS, holdemComboIdForCards, type ComboRange } from '../../engine';
import { isTauriDesktop, tauriInvoke } from '../domain/desktop/desktopBridge';

const RANKS = '23456789TJQKA';
const SUITS = 'cdhs';

function cardToCode(card: string): number {
  const r = RANKS.indexOf(card[0] ?? '');
  const s = SUITS.indexOf(card[1] ?? '');
  if (r < 0 || s < 0) throw new RangeError(`Invalid card: ${card}`);
  return r * 4 + s;
}

function codeToCard(code: number): string {
  const r = Math.floor(code / 4);
  const s = code % 4;
  return `${RANKS[r]!}${SUITS[s]!}`;
}

const CARDS_OF = new Map(HOLDEM_COMBOS.map((c) => [c.id, c.cards] as const));

export interface RiverThreeSolveInput {
  readonly board: readonly [string, string, string, string, string];
  readonly potBb: number;
  readonly stacksBb: readonly [number, number, number];
  readonly stillIn?: readonly [boolean, boolean, boolean];
  /** Acting order: player 0 acts first, player 2 acts last. */
  readonly ranges: readonly [ComboRange, ComboRange, ComboRange];
  readonly rakePct?: number;
  readonly rakeCapBb?: number;
  readonly bets?: readonly number[];
  readonly raises?: readonly number[];
  readonly raiseCap?: number;
  readonly allIn?: boolean;
  readonly maxIterations?: number;
  readonly targetGainPct?: number;
}

export interface RiverThreeNodeInfo {
  readonly id: number;
  readonly player: number;
  readonly invested: readonly [number, number, number];
  readonly folded: readonly [boolean, boolean, boolean];
  readonly kids: readonly number[];
  readonly actionLabels: readonly string[];
}

export interface RiverThreeNodeStrategy {
  readonly player: number;
  readonly reachShare: number;
  readonly actionFreqs: readonly number[];
  /** Per-combo strategy map for the acting player at this node (`comboId -> action frequencies`). */
  readonly byCombo: ReadonlyMap<string, readonly number[]>;
}

export interface RiverThreeSolveResult {
  readonly stopReason: string;
  readonly passes: number;
  readonly elapsedMs: number;
  readonly valuesBb: readonly [number, number, number];
  readonly gainsBb: readonly [number, number, number];
  readonly worstGainPctPot: number;
  readonly nodes: readonly RiverThreeNodeInfo[];
  readonly handsByPlayer: readonly [readonly string[], readonly string[], readonly string[]];
  readonly rootStrategy: RiverThreeNodeStrategy;
  inspectNode(nodeId: number): Promise<RiverThreeNodeStrategy | null>;
}

interface RawRiverThreeSolveResponse {
  readonly stopReason: string;
  readonly passes: number;
  readonly elapsedMs: number;
  readonly valuesBb: [number, number, number];
  readonly gainsBb: [number, number, number];
  readonly worstGainPctPot: number;
  readonly nodes: RiverThreeNodeInfo[];
  readonly handsByPlayer: [[number, number][], [number, number][], [number, number][]];
  readonly rootStrategy: number[];
  readonly rootReachShare: number;
  readonly rootActionFreqs: number[];
}

interface RawRiverThreeNodeStrategy {
  readonly player: number;
  readonly reachShare: number;
  readonly actionFreqs: number[];
  readonly strategy: number[];
}

function encodeRange(range: ComboRange): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const [id, weight] of Object.entries(range)) {
    if (!(weight > 0)) continue;
    const cards = CARDS_OF.get(id);
    if (!cards) continue;
    out.push([cardToCode(cards[0]), cardToCode(cards[1]), weight]);
  }
  return out;
}

function unpackStrategy(
  flat: readonly number[],
  hands: readonly string[],
  numActions: number,
): ReadonlyMap<string, readonly number[]> {
  const map = new Map<string, readonly number[]>();
  const r = hands.length;
  if (r === 0 || numActions === 0 || flat.length < r * numActions) return map;
  for (let i = 0; i < r; i += 1) {
    const freqs: number[] = [];
    for (let a = 0; a < numActions; a += 1) {
      freqs.push(flat[a * r + i]!);
    }
    map.set(hands[i]!, freqs);
  }
  return map;
}

/**
 * Solves an exact 3-player river spot natively on desktop using `river_multiway::RiverThreeSolver`.
 * With three players there is no unique Nash proof; `worstGainPctPot` measures the maximum any
 * single player could gain by deviating while the other two stay fixed.
 */
export async function solveRiverThreeNative(input: RiverThreeSolveInput): Promise<RiverThreeSolveResult> {
  if (!isTauriDesktop()) {
    throw new Error('3-player exact river solving requires Riverline Desktop.');
  }
  const request = {
    board: input.board.map(cardToCode),
    potBb: input.potBb,
    stacks: [...input.stacksBb],
    stillIn: input.stillIn ? [...input.stillIn] : [true, true, true],
    ranges: [encodeRange(input.ranges[0]), encodeRange(input.ranges[1]), encodeRange(input.ranges[2])],
    rakePct: input.rakePct ?? 0,
    rakeCapBb: input.rakeCapBb ?? 0,
    bets: input.bets ? [...input.bets] : [0.33, 0.75],
    raises: input.raises ? [...input.raises] : [1.0],
    raiseCap: input.raiseCap ?? 1,
    allIn: input.allIn ?? true,
    maxIterations: input.maxIterations ?? 250,
    targetGainPct: input.targetGainPct ?? 0.5,
  };
  const raw = await tauriInvoke<RawRiverThreeSolveResponse>('solve_river_three_native', { request });
  const handsByPlayer: [readonly string[], readonly string[], readonly string[]] = [
    raw.handsByPlayer[0].map(([a, b]) => holdemComboIdForCards([codeToCard(a), codeToCard(b)])),
    raw.handsByPlayer[1].map(([a, b]) => holdemComboIdForCards([codeToCard(a), codeToCard(b)])),
    raw.handsByPlayer[2].map(([a, b]) => holdemComboIdForCards([codeToCard(a), codeToCard(b)])),
  ];
  const rootNode = raw.nodes[0];
  const rootPlayer = rootNode?.player ?? 0;
  const rootActions = rootNode?.kids.length ?? 0;
  const rootStrategy: RiverThreeNodeStrategy = {
    player: rootPlayer,
    reachShare: raw.rootReachShare,
    actionFreqs: raw.rootActionFreqs,
    byCombo: unpackStrategy(raw.rootStrategy, handsByPlayer[rootPlayer]!, rootActions),
  };

  return {
    stopReason: raw.stopReason,
    passes: raw.passes,
    elapsedMs: raw.elapsedMs,
    valuesBb: raw.valuesBb,
    gainsBb: raw.gainsBb,
    worstGainPctPot: raw.worstGainPctPot,
    nodes: raw.nodes,
    handsByPlayer,
    rootStrategy,
    async inspectNode(nodeId: number): Promise<RiverThreeNodeStrategy | null> {
      if (nodeId === 0) return rootStrategy;
      const node = raw.nodes[nodeId];
      if (!node || node.kids.length === 0) return null;
      const inspected = await tauriInvoke<RawRiverThreeNodeStrategy | null>('inspect_native_river_three_node', {
        nodeId,
      });
      if (!inspected) return null;
      return {
        player: inspected.player,
        reachShare: inspected.reachShare,
        actionFreqs: inspected.actionFreqs,
        byCombo: unpackStrategy(inspected.strategy, handsByPlayer[inspected.player]!, node.kids.length),
      };
    },
  };
}
