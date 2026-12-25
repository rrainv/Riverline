import { encodeCard, evaluateSevenCodesUnchecked } from '../evaluator';
import { HOLDEM_DECK } from '../holdem-combos';
import type { TurnRiverRunoutImpact } from './turn-subgame';

export type RunoutHeatTone = 'okHigh' | 'okLow' | 'neutral' | 'overLow' | 'overHigh';

export interface RunoutHeatmapEntry {
  readonly card: string;
  readonly oopEvBb: number;
  readonly oopDeltaBb: number;
  readonly oopDeltaPctPot: number;
  readonly tone: RunoutHeatTone;
}

export interface RunoutHeatmapReport {
  readonly source: 'equilibrium' | 'showdown_equity';
  readonly baselineOopEvBb: number;
  readonly entriesByCard: Readonly<Record<string, RunoutHeatmapEntry>>;
  readonly bestForOop: readonly RunoutHeatmapEntry[];
  readonly bestForIp: readonly RunoutHeatmapEntry[];
}

export interface ComputeTurnRunoutHeatmapInput {
  readonly turnBoard: readonly [string, string, string, string];
  readonly deadCards?: readonly string[];
  readonly potBb: number;
  readonly oopRange: Readonly<Record<string, number>>;
  readonly ipRange: Readonly<Record<string, number>>;
  readonly solverRunouts?: readonly TurnRiverRunoutImpact[];
}

function classifyTone(deltaPctPot: number): RunoutHeatTone {
  if (deltaPctPot >= 4.0) return 'okHigh';
  if (deltaPctPot >= 1.2) return 'okLow';
  if (deltaPctPot <= -4.0) return 'overHigh';
  if (deltaPctPot <= -1.2) return 'overLow';
  return 'neutral';
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

interface ActiveCombo {
  readonly c0: number;
  readonly c1: number;
  readonly weight: number;
}

function parseActiveCombos(
  range: Readonly<Record<string, number>>,
  blockedMask: bigint,
): ActiveCombo[] {
  const out: ActiveCombo[] = [];
  for (const [id, w] of Object.entries(range)) {
    if (!Number.isFinite(w) || w <= 1e-9 || id.length !== 4) continue;
    const c0 = encodeCard(id.slice(0, 2));
    const c1 = encodeCard(id.slice(2, 4));
    if (c0 === c1) continue;
    const bit0 = 1n << BigInt(c0);
    const bit1 = 1n << BigInt(c1);
    if ((blockedMask & (bit0 | bit1)) !== 0n) continue;
    out.push({ c0, c1, weight: w });
  }
  return out;
}

/**
 * Computes a 4x13 river runout heatmap for a solved turn spot.
 * Uses exact equilibrium per-river EVs when supplied by the turn solver; otherwise computes
 * exact pairwise card-removal showdown equity across every live river card.
 */
export function computeTurnRunoutHeatmap(input: ComputeTurnRunoutHeatmapInput): RunoutHeatmapReport {
  const potBb = Math.max(0.01, input.potBb);
  const blocked = new Set<string>([...input.turnBoard, ...(input.deadCards ?? [])]);

  if (input.solverRunouts && input.solverRunouts.length > 0) {
    let totalW = 0;
    let sumEv = 0;
    for (const r of input.solverRunouts) {
      if (blocked.has(r.riverCard)) continue;
      const w = Math.max(1e-9, r.weight);
      totalW += w;
      sumEv += w * r.oopEvBb;
    }
    const baseline = totalW > 0 ? sumEv / totalW : potBb * 0.5;
    const entries: RunoutHeatmapEntry[] = [];
    const byCard: Record<string, RunoutHeatmapEntry> = {};

    for (const r of input.solverRunouts) {
      if (blocked.has(r.riverCard)) continue;
      const deltaBb = r.oopEvBb - baseline;
      const deltaPctPot = (deltaBb / potBb) * 100;
      const entry: RunoutHeatmapEntry = {
        card: r.riverCard,
        oopEvBb: round2(r.oopEvBb),
        oopDeltaBb: round2(deltaBb),
        oopDeltaPctPot: round1(deltaPctPot),
        tone: classifyTone(deltaPctPot),
      };
      entries.push(entry);
      byCard[r.riverCard] = entry;
    }

    const sortedDesc = [...entries].sort((a, b) => b.oopDeltaBb - a.oopDeltaBb);
    return {
      source: 'equilibrium',
      baselineOopEvBb: round2(baseline),
      entriesByCard: byCard,
      bestForOop: sortedDesc.slice(0, 3),
      bestForIp: sortedDesc.slice(-3).reverse(),
    };
  }

  const b0 = encodeCard(input.turnBoard[0]);
  const b1 = encodeCard(input.turnBoard[1]);
  const b2 = encodeCard(input.turnBoard[2]);
  const b3 = encodeCard(input.turnBoard[3]);
  let blockedMask = (1n << BigInt(b0)) | (1n << BigInt(b1)) | (1n << BigInt(b2)) | (1n << BigInt(b3));
  for (const d of input.deadCards ?? []) {
    blockedMask |= 1n << BigInt(encodeCard(d));
  }

  const oop = parseActiveCombos(input.oopRange, blockedMask);
  const ip = parseActiveCombos(input.ipRange, blockedMask);

  const rawEvs: Array<{ card: string; oopEvBb: number }> = [];
  const oopScores = new Float64Array(oop.length);
  const ipScores = new Float64Array(ip.length);
  const oopAlive = new Uint8Array(oop.length);
  const ipAlive = new Uint8Array(ip.length);

  for (const card of HOLDEM_DECK) {
    if (blocked.has(card)) continue;
    const rCode = encodeCard(card);

    for (let i = 0; i < oop.length; i += 1) {
      const c = oop[i]!;
      if (c.c0 === rCode || c.c1 === rCode) {
        oopAlive[i] = 0;
      } else {
        oopAlive[i] = 1;
        oopScores[i] = evaluateSevenCodesUnchecked(c.c0, c.c1, b0, b1, b2, b3, rCode);
      }
    }
    for (let j = 0; j < ip.length; j += 1) {
      const c = ip[j]!;
      if (c.c0 === rCode || c.c1 === rCode) {
        ipAlive[j] = 0;
      } else {
        ipAlive[j] = 1;
        ipScores[j] = evaluateSevenCodesUnchecked(c.c0, c.c1, b0, b1, b2, b3, rCode);
      }
    }

    let totalPairW = 0;
    let oopWinShare = 0;
    for (let i = 0; i < oop.length; i += 1) {
      if (oopAlive[i] === 0) continue;
      const oc = oop[i]!;
      const os = oopScores[i]!;
      for (let j = 0; j < ip.length; j += 1) {
        if (ipAlive[j] === 0) continue;
        const ic = ip[j]!;
        if (oc.c0 === ic.c0 || oc.c0 === ic.c1 || oc.c1 === ic.c0 || oc.c1 === ic.c1) continue;
        const w = oc.weight * ic.weight;
        totalPairW += w;
        const is = ipScores[j]!;
        if (os > is) {
          oopWinShare += w;
        } else if (os === is) {
          oopWinShare += 0.5 * w;
        }
      }
    }

    const eq = totalPairW > 0 ? oopWinShare / totalPairW : 0.5;
    rawEvs.push({ card, oopEvBb: eq * potBb });
  }

  const baseline =
    rawEvs.length > 0 ? rawEvs.reduce((s, x) => s + x.oopEvBb, 0) / rawEvs.length : potBb * 0.5;

  const entries: RunoutHeatmapEntry[] = [];
  const byCard: Record<string, RunoutHeatmapEntry> = {};
  for (const r of rawEvs) {
    const deltaBb = r.oopEvBb - baseline;
    const deltaPctPot = (deltaBb / potBb) * 100;
    const entry: RunoutHeatmapEntry = {
      card: r.card,
      oopEvBb: round2(r.oopEvBb),
      oopDeltaBb: round2(deltaBb),
      oopDeltaPctPot: round1(deltaPctPot),
      tone: classifyTone(deltaPctPot),
    };
    entries.push(entry);
    byCard[r.card] = entry;
  }

  const sortedDesc = [...entries].sort((a, b) => b.oopDeltaBb - a.oopDeltaBb);
  return {
    source: 'showdown_equity',
    baselineOopEvBb: round2(baseline),
    entriesByCard: byCard,
    bestForOop: sortedDesc.slice(0, 3),
    bestForIp: sortedDesc.slice(-3).reverse(),
  };
}
