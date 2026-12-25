import {
  CANONICAL_12_FLOPS,
  type CanonicalFlopSpec,
  type ComboRange,
  type FlopSubgameSpec,
  type RiverBetMenu,
} from '../../../engine';
import {
  FLOP_BASELINE_ITERATIONS,
  GOLDEN_V2_FLOP_MENU,
  type SolverClient,
} from '../../engine-api';

export interface AggregateFlopRow {
  readonly flop: CanonicalFlopSpec;
  readonly oopEvBb: number;
  readonly ipEvBb: number;
  readonly checkPct: number;
  readonly smallBetPct: number;
  readonly medBetPct: number;
  readonly overBetPct: number;
  readonly allInPct: number;
  readonly totalBetPct: number;
  readonly elapsedMs: number;
}

export interface AggregateFlopSummary {
  readonly count: number;
  readonly avgOopEvBb: number;
  readonly avgIpEvBb: number;
  readonly avgCheckPct: number;
  readonly avgSmallBetPct: number;
  readonly avgMedBetPct: number;
  readonly avgOverBetPct: number;
  readonly avgAllInPct: number;
  readonly avgTotalBetPct: number;
}

export interface RunAggregateFlopStudyInput {
  readonly client: SolverClient;
  readonly potBb: number;
  readonly effectiveStackBb: number;
  readonly rakePct: number;
  readonly rakeCapBb: number;
  readonly oopRange: ComboRange;
  readonly ipRange: ComboRange;
  readonly betMenu?: RiverBetMenu;
  readonly iterations?: number;
  readonly flops?: readonly CanonicalFlopSpec[];
  readonly isCancelled?: () => boolean;
  readonly onProgress?: (done: number, total: number, rows: readonly AggregateFlopRow[]) => void;
}

function stripBoard(range: ComboRange, board: readonly string[]): ComboRange {
  const blocked = new Set(board);
  const out: Record<string, number> = {};
  for (const [id, w] of Object.entries(range)) {
    if (w > 0 && !blocked.has(id.slice(0, 2)) && !blocked.has(id.slice(2, 4))) {
      out[id] = w;
    }
  }
  return out;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function summarizeAggregateFlopRows(rows: readonly AggregateFlopRow[]): AggregateFlopSummary | null {
  if (rows.length === 0) return null;
  const n = rows.length;
  const mean = (fn: (r: AggregateFlopRow) => number) => rows.reduce((s, r) => s + fn(r), 0) / n;
  return {
    count: n,
    avgOopEvBb: round2(mean((r) => r.oopEvBb)),
    avgIpEvBb: round2(mean((r) => r.ipEvBb)),
    avgCheckPct: round1(mean((r) => r.checkPct)),
    avgSmallBetPct: round1(mean((r) => r.smallBetPct)),
    avgMedBetPct: round1(mean((r) => r.medBetPct)),
    avgOverBetPct: round1(mean((r) => r.overBetPct)),
    avgAllInPct: round1(mean((r) => r.allInPct)),
    avgTotalBetPct: round1(mean((r) => r.totalBetPct)),
  };
}

/**
 * Solves hero's current OOP/IP ranges across the 12 canonical flop textures sequentially
 * using the active solver client, returning per-flop and aggregate OOP root action mixes.
 */
export async function runAggregateFlopStudy(
  input: RunAggregateFlopStudyInput,
): Promise<{ readonly rows: readonly AggregateFlopRow[]; readonly summary: AggregateFlopSummary | null; readonly cancelled: boolean }> {
  const flops = input.flops ?? CANONICAL_12_FLOPS;
  const menu = input.betMenu ?? GOLDEN_V2_FLOP_MENU;
  const iterations = input.iterations ?? FLOP_BASELINE_ITERATIONS;
  const rows: AggregateFlopRow[] = [];

  for (let i = 0; i < flops.length; i += 1) {
    if (input.isCancelled?.()) {
      return { rows, summary: summarizeAggregateFlopRows(rows), cancelled: true };
    }
    const flop = flops[i]!;
    const oop = stripBoard(input.oopRange, flop.cards);
    const ip = stripBoard(input.ipRange, flop.cards);
    if (Object.keys(oop).length === 0 || Object.keys(ip).length === 0) continue;

    const spec: FlopSubgameSpec = {
      spotId: `agg-${flop.id}-${Date.now()}`,
      flopBoard: [flop.cards[0], flop.cards[1], flop.cards[2]],
      potBb: input.potBb,
      effectiveStackBb: input.effectiveStackBb,
      rakePct: input.rakePct,
      rakeCapBb: input.rakeCapBb,
      oopRangeByCombo: oop,
      ipRangeByCombo: ip,
      flopBetMenu: menu,
    };
    const res = await input.client.startFlopSolve(spec, { params: { iterations }, targetExploitabilityPct: 0.5 });
    if (res.stopReason === 'cancelled' || input.isCancelled?.()) {
      return { rows, summary: summarizeAggregateFlopRows(rows), cancelled: true };
    }

    let checkPct = 0;
    let smallBetPct = 0;
    let medBetPct = 0;
    let overBetPct = 0;
    let allInPct = 0;
    for (const act of res.rootInspection?.actions ?? []) {
      const pct = act.frequency * 100;
      if (act.kind === 'check') {
        checkPct += pct;
      } else if (act.kind === 'all_in') {
        allInPct += pct;
      } else if (act.kind === 'bet' || act.kind === 'raise') {
        const ratio = (act.amountBb ?? 0) / Math.max(0.01, input.potBb);
        if (ratio <= 0.5) smallBetPct += pct;
        else if (ratio <= 0.95) medBetPct += pct;
        else overBetPct += pct;
      }
    }

    rows.push({
      flop,
      oopEvBb: round2(res.oopEvBb),
      ipEvBb: round2(res.ipEvBb),
      checkPct: round1(checkPct),
      smallBetPct: round1(smallBetPct),
      medBetPct: round1(medBetPct),
      overBetPct: round1(overBetPct),
      allInPct: round1(allInPct),
      totalBetPct: round1(smallBetPct + medBetPct + overBetPct + allInPct),
      elapsedMs: Math.round(res.elapsedMs),
    });
    input.onProgress?.(i + 1, flops.length, [...rows]);
  }

  return { rows, summary: summarizeAggregateFlopRows(rows), cancelled: false };
}
