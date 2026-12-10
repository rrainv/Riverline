import { calculateIcmEquities } from '../icm';
import {
  buildRiverComboContext,
  buildRiverTree,
  createTerminalScratch,
  type RiverComboContext,
  type RiverTreeNode,
} from './river-subgame';
import {
  DEFAULT_DCFR_PARAMS,
  type DcfrParams,
  type RiverSubgameSpec,
} from './types';

export interface RiverIcmTableContext {
  /** Starting stacks (in bb) for all players at the table BEFORE this river street (excluding the dead pot). */
  readonly stacksBb: readonly number[];
  readonly oopSeatIndex: number;
  readonly ipSeatIndex: number;
  /** Payouts vector (e.g. [50, 30, 20]). */
  readonly payouts: readonly number[];
}

export interface RiverIcmSolveResult {
  readonly oopEvPrize: number;
  readonly ipEvPrize: number;
  readonly oopBestResponsePrize: number;
  readonly ipBestResponsePrize: number;
  /** General-sum NashConv = (oopBR - oopEV) + (ipBR - ipEV). Zero at exact Nash equilibrium. */
  readonly nashConvPrize: number;
  readonly nashConvPctPrizePool: number;
  /** All-in $ swing (win - lose prize equity at effectiveStackBb all-in), field-size invariant denominator. */
  readonly allInSwingPrize: number;
  readonly nashConvPctAllInSwing: number;
  readonly rootActions: readonly { readonly label: string; readonly frequency: number }[];
  readonly iterations: number;
}

interface IcmTerminalPayoffs {
  readonly oopFold: number;
  readonly ipFold: number;
  readonly oopWin: number;
  readonly oopTie: number;
  readonly oopLose: number;
  readonly ipWin: number;
  readonly ipTie: number;
  readonly ipLose: number;
}

function icmPrizeForSeat(
  baseStacks: readonly number[],
  oopIdx: number,
  ipIdx: number,
  oopFinal: number,
  ipFinal: number,
  payouts: readonly number[],
): [number, number] {
  const next = [...baseStacks];
  next[oopIdx] = Math.max(0, oopFinal);
  next[ipIdx] = Math.max(0, ipFinal);
  const res = calculateIcmEquities(next, payouts);
  return [res.equities[oopIdx] ?? 0, res.equities[ipIdx] ?? 0];
}

/**
 * Solves a River subgame under exact Malmuth-Harville ICM terminal $EV utilities.
 * Because asymmetric ICM is general-sum, convergence is measured via `NashConv`
 * (sum of both players' exact pairwise best-response gains) rather than zero-sum exploitability.
 */
export function solveRiverSubgameExactIcm(
  spec: RiverSubgameSpec,
  icm: RiverIcmTableContext,
  params: DcfrParams = DEFAULT_DCFR_PARAMS,
): RiverIcmSolveResult {
  const combos: RiverComboContext = buildRiverComboContext(spec);
  const R = combos.count;
  const nodes = buildRiverTree(spec.potBb, spec.effectiveStackBb, spec.betMenu);
  const sc = createTerminalScratch(R);
  const prizePool = icm.payouts.reduce((s, p) => s + p, 0) || 100;

  const baseOopStack = icm.stacksBb[icm.oopSeatIndex]!;
  const baseIpStack = icm.stacksBb[icm.ipSeatIndex]!;
  // C6 fix: prevent impossible stack configurations from silently creating chips via Math.max(0, ...)
  const minActiveStack = Math.min(baseOopStack, baseIpStack);
  if (spec.effectiveStackBb > minActiveStack + 1e-9) {
    throw new RangeError(
      `ICM river subgame effectiveStackBb (${spec.effectiveStackBb}) exceeds minimum active stack (${minActiveStack})`,
    );
  }
  if ((spec.rakePct ?? 0) > 0) {
    throw new RangeError('ICM tournament river subgame does not support cash-game rakePct');
  }

  // Compute field-size-invariant all-in $ swing (win - lose) for NashConv normalization
  const allInPot = spec.potBb + spec.effectiveStackBb * 2;
  const [oopAllInWin, ipAllInLose] = icmPrizeForSeat(
    icm.stacksBb,
    icm.oopSeatIndex,
    icm.ipSeatIndex,
    baseOopStack - spec.effectiveStackBb + allInPot,
    baseIpStack - spec.effectiveStackBb,
    icm.payouts,
  );
  const [oopAllInLose, ipAllInWin] = icmPrizeForSeat(
    icm.stacksBb,
    icm.oopSeatIndex,
    icm.ipSeatIndex,
    baseOopStack - spec.effectiveStackBb,
    baseIpStack - spec.effectiveStackBb + allInPot,
    icm.payouts,
  );
  const allInSwingPrize = Math.max(1e-9, ((oopAllInWin - oopAllInLose) + (ipAllInWin - ipAllInLose)) * 0.5);

  // Precompute exact Malmuth-Harville $EV at every terminal outcome (only a few dozen distinct terminals!)
  const termPayoffs = new Map<number, IcmTerminalPayoffs>();
  for (const node of nodes) {
    if (!node.terminal) continue;
    const totalPot = spec.potBb + node.invest0 + node.invest1;
    if (node.reason === 'fold') {
      const oopFinal =
        node.folder === 0
          ? baseOopStack - node.invest0
          : baseOopStack - node.invest0 + totalPot;
      const ipFinal =
        node.folder === 1
          ? baseIpStack - node.invest1
          : baseIpStack - node.invest1 + totalPot;
      const [oopP, ipP] = icmPrizeForSeat(
        icm.stacksBb,
        icm.oopSeatIndex,
        icm.ipSeatIndex,
        oopFinal,
        ipFinal,
        icm.payouts,
      );
      termPayoffs.set(node.id, {
        oopFold: oopP,
        ipFold: ipP,
        oopWin: 0,
        oopTie: 0,
        oopLose: 0,
        ipWin: 0,
        ipTie: 0,
        ipLose: 0,
      });
    } else {
      const commit = node.invest0;
      const [oopWin, ipLose] = icmPrizeForSeat(
        icm.stacksBb,
        icm.oopSeatIndex,
        icm.ipSeatIndex,
        baseOopStack - commit + totalPot,
        baseIpStack - commit,
        icm.payouts,
      );
      const [oopLose, ipWin] = icmPrizeForSeat(
        icm.stacksBb,
        icm.oopSeatIndex,
        icm.ipSeatIndex,
        baseOopStack - commit,
        baseIpStack - commit + totalPot,
        icm.payouts,
      );
      const [oopTie, ipTie] = icmPrizeForSeat(
        icm.stacksBb,
        icm.oopSeatIndex,
        icm.ipSeatIndex,
        baseOopStack - commit + totalPot / 2,
        baseIpStack - commit + totalPot / 2,
        icm.payouts,
      );
      termPayoffs.set(node.id, {
        oopFold: 0,
        ipFold: 0,
        oopWin,
        oopTie,
        oopLose,
        ipWin,
        ipTie,
        ipLose,
      });
    }
  }

  function evalIcmTerminal(
    node: Extract<RiverTreeNode, { terminal: true }>,
    traverser: 0 | 1,
    oppReach: Float64Array,
    outCfv: Float64Array,
  ): void {
    const p = termPayoffs.get(node.id)!;
    const { cardSum, byLiveIdx, lowerCard, bucketCard, bucketByLiveIdx } = sc;
    cardSum.fill(0);
    let totalX = 0;
    for (let j = 0; j < R; j += 1) {
      const x = oppReach[j]!;
      byLiveIdx[j] = x;
      if (x === 0) continue;
      totalX += x;
      cardSum[combos.card0[j]!] = cardSum[combos.card0[j]!]! + x;
      cardSum[combos.card1[j]!] = cardSum[combos.card1[j]!]! + x;
    }

    if (node.reason === 'fold') {
      const payoff = traverser === 0 ? p.oopFold : p.ipFold;
      for (let i = 0; i < R; i += 1) {
        const validOpp =
          totalX - cardSum[combos.card0[i]!]! - cardSum[combos.card1[i]!]! + byLiveIdx[i]!;
        outCfv[i] = payoff * validOpp;
      }
      return;
    }

    const winP = traverser === 0 ? p.oopWin : p.ipWin;
    const tieP = traverser === 0 ? p.oopTie : p.ipTie;
    const loseP = traverser === 0 ? p.oopLose : p.ipLose;
    lowerCard.fill(0);
    let lowerTotal = 0;
    for (let b = 0; b < combos.bucketStarts.length; b += 1) {
      const start = combos.bucketStarts[b]!;
      const end = combos.bucketEnds[b]!;
      let bucketTotal = 0;
      bucketCard.fill(0);
      for (let j = start; j < end; j += 1) {
        const x = oppReach[j]!;
        bucketByLiveIdx[j] = x;
        if (x === 0) continue;
        bucketTotal += x;
        bucketCard[combos.card0[j]!] = bucketCard[combos.card0[j]!]! + x;
        bucketCard[combos.card1[j]!] = bucketCard[combos.card1[j]!]! + x;
      }
      for (let i = start; i < end; i += 1) {
        const c0 = combos.card0[i]!;
        const c1 = combos.card1[i]!;
        const validOpp = totalX - cardSum[c0]! - cardSum[c1]! + byLiveIdx[i]!;
        const winReach = lowerTotal - lowerCard[c0]! - lowerCard[c1]!;
        const tieReach = bucketTotal - bucketCard[c0]! - bucketCard[c1]! + bucketByLiveIdx[i]!;
        const loseReach = validOpp - winReach - tieReach;
        outCfv[i] = winReach * winP + tieReach * tieP + loseReach * loseP;
      }
      if (bucketTotal !== 0) {
        lowerTotal += bucketTotal;
        for (let c = 0; c < 52; c += 1) lowerCard[c] = lowerCard[c]! + bucketCard[c]!;
      }
    }
  }

  const regretsByNode = new Map<number, Float64Array>();
  const cumStratByNode = new Map<number, Float64Array>();
  const sigmaByNode = new Map<number, Float64Array>();
  for (const n of nodes) {
    if (!n.terminal) {
      const len = n.actions.length * R;
      regretsByNode.set(n.id, new Float64Array(len));
      cumStratByNode.set(n.id, new Float64Array(len));
      sigmaByNode.set(n.id, new Float64Array(len));
    }
  }

  function currentStrategy(reg: Float64Array, na: number, sig: Float64Array): void {
    const u = 1 / na;
    for (let i = 0; i < R; i += 1) {
      let s = 0;
      for (let a = 0; a < na; a += 1) if (reg[a * R + i]! > 0) s += reg[a * R + i]!;
      if (s <= 0) {
        for (let a = 0; a < na; a += 1) sig[a * R + i] = u;
      } else {
        for (let a = 0; a < na; a += 1) sig[a * R + i] = reg[a * R + i]! > 0 ? reg[a * R + i]! / s : 0;
      }
    }
  }

  function traverse(
    nodeId: number,
    traverser: 0 | 1,
    ownReach: Float64Array,
    oppReach: Float64Array,
    posDisc: number,
    negDisc: number,
    stratW: number,
    outCfv: Float64Array,
  ): void {
    const node = nodes[nodeId]!;
    if (node.terminal) {
      evalIcmTerminal(node, traverser, oppReach, outCfv);
      return;
    }
    const na = node.actions.length;
    const reg = regretsByNode.get(nodeId)!;
    const cum = cumStratByNode.get(nodeId)!;
    const sig = sigmaByNode.get(nodeId)!;
    currentStrategy(reg, na, sig);

    if (node.player === traverser) {
      const actionCfvs = Array.from({ length: na }, () => new Float64Array(R));
      const nextOwn = new Float64Array(R);
      outCfv.fill(0);
      for (let a = 0; a < na; a += 1) {
        for (let i = 0; i < R; i += 1) {
          const s = sig[a * R + i]!;
          nextOwn[i] = ownReach[i]! * s;
          cum[a * R + i] = cum[a * R + i]! + stratW * nextOwn[i]!;
        }
        traverse(node.actions[a]!.nextNodeId, traverser, nextOwn, oppReach, posDisc, negDisc, stratW, actionCfvs[a]!);
        for (let i = 0; i < R; i += 1) outCfv[i] = outCfv[i]! + sig[a * R + i]! * actionCfvs[a]![i]!;
      }
      for (let a = 0; a < na; a += 1) {
        const base = a * R;
        for (let i = 0; i < R; i += 1) {
          const prev = reg[base + i]!;
          reg[base + i] = (prev >= 0 ? prev * posDisc : prev * negDisc) + (actionCfvs[a]![i]! - outCfv[i]!);
        }
      }
    } else {
      outCfv.fill(0);
      const nextOpp = new Float64Array(R);
      const childCfv = new Float64Array(R);
      for (let a = 0; a < na; a += 1) {
        for (let j = 0; j < R; j += 1) nextOpp[j] = oppReach[j]! * sig[a * R + j]!;
        traverse(node.actions[a]!.nextNodeId, traverser, ownReach, nextOpp, posDisc, negDisc, stratW, childCfv);
        for (let i = 0; i < R; i += 1) outCfv[i] = outCfv[i]! + childCfv[i]!;
      }
    }
  }

  const ones = new Float64Array(R).fill(1);
  const scratchCfv = new Float64Array(R);
  for (let t = 1; t <= params.iterations; t += 1) {
    const posDisc = t === 1 ? 1 : Math.pow(t - 1, params.alpha) / (Math.pow(t - 1, params.alpha) + 1);
    const negDisc = t === 1 ? 1 : params.beta === 0 ? 0.5 : Math.pow(t - 1, params.beta) / (Math.pow(t - 1, params.beta) + 1);
    const stratW = Math.pow(t / (t + 1), params.gamma);
    traverse(0, 0, ones, combos.ipPrior, posDisc, negDisc, stratW, scratchCfv);
    traverse(0, 1, ones, combos.oopPrior, posDisc, negDisc, stratW, scratchCfv);
  }

  const avgByNode = new Map<number, Float64Array>();
  for (const n of nodes) {
    if (n.terminal) continue;
    const na = n.actions.length;
    const cum = cumStratByNode.get(n.id)!;
    const avg = new Float64Array(na * R);
    for (let i = 0; i < R; i += 1) {
      let s = 0;
      for (let a = 0; a < na; a += 1) s += cum[a * R + i]!;
      for (let a = 0; a < na; a += 1) avg[a * R + i] = s <= 0 ? 1 / na : cum[a * R + i]! / s;
    }
    avgByNode.set(n.id, avg);
  }

  function evalAvg(nodeId: number, traverser: 0 | 1, oppReach: Float64Array): Float64Array {
    const node = nodes[nodeId]!;
    const out = new Float64Array(R);
    if (node.terminal) {
      evalIcmTerminal(node, traverser, oppReach, out);
      return out;
    }
    const avg = avgByNode.get(nodeId)!;
    const na = node.actions.length;
    if (node.player === traverser) {
      for (let a = 0; a < na; a += 1) {
        const ch = evalAvg(node.actions[a]!.nextNodeId, traverser, oppReach);
        for (let i = 0; i < R; i += 1) out[i] = out[i]! + avg[a * R + i]! * ch[i]!;
      }
    } else {
      for (let a = 0; a < na; a += 1) {
        const nextOpp = new Float64Array(R);
        for (let j = 0; j < R; j += 1) nextOpp[j] = oppReach[j]! * avg[a * R + j]!;
        const ch = evalAvg(node.actions[a]!.nextNodeId, traverser, nextOpp);
        for (let i = 0; i < R; i += 1) out[i] = out[i]! + ch[i]!;
      }
    }
    return out;
  }

  function bestResponse(nodeId: number, brPlayer: 0 | 1, oppReach: Float64Array): Float64Array {
    const node = nodes[nodeId]!;
    if (node.terminal) {
      const out = new Float64Array(R);
      evalIcmTerminal(node, brPlayer, oppReach, out);
      return out;
    }
    const na = node.actions.length;
    if (node.player === brPlayer) {
      const best = new Float64Array(R).fill(Number.NEGATIVE_INFINITY);
      for (let a = 0; a < na; a += 1) {
        const ch = bestResponse(node.actions[a]!.nextNodeId, brPlayer, oppReach);
        for (let i = 0; i < R; i += 1) if (ch[i]! > best[i]!) best[i] = ch[i]!;
      }
      return best;
    }
    const avg = avgByNode.get(nodeId)!;
    const out = new Float64Array(R);
    for (let a = 0; a < na; a += 1) {
      const nextOpp = new Float64Array(R);
      for (let j = 0; j < R; j += 1) nextOpp[j] = oppReach[j]! * avg[a * R + j]!;
      const ch = bestResponse(node.actions[a]!.nextNodeId, brPlayer, nextOpp);
      for (let i = 0; i < R; i += 1) out[i] = out[i]! + ch[i]!;
    }
    return out;
  }

  const oopAvgCfv = evalAvg(0, 0, combos.ipPrior);
  const ipAvgCfv = evalAvg(0, 1, combos.oopPrior);
  const oopBrCfv = bestResponse(0, 0, combos.ipPrior);
  const ipBrCfv = bestResponse(0, 1, combos.oopPrior);

  let oopEvSum = 0;
  let ipEvSum = 0;
  let oopBrSum = 0;
  let ipBrSum = 0;
  for (let i = 0; i < R; i += 1) {
    oopEvSum += combos.oopPrior[i]! * oopAvgCfv[i]!;
    ipEvSum += combos.ipPrior[i]! * ipAvgCfv[i]!;
    oopBrSum += combos.oopPrior[i]! * oopBrCfv[i]!;
    ipBrSum += combos.ipPrior[i]! * ipBrCfv[i]!;
  }

  const oopEvPrize = oopEvSum / combos.normalizationZ;
  const ipEvPrize = ipEvSum / combos.normalizationZ;
  const oopBestResponsePrize = oopBrSum / combos.normalizationZ;
  const ipBestResponsePrize = ipBrSum / combos.normalizationZ;
  // C6 fix: assert raw BR gains >= -1e-9 instead of hiding bugs with Math.max(0, ...)
  const oopGain = oopBestResponsePrize - oopEvPrize;
  const ipGain = ipBestResponsePrize - ipEvPrize;
  if (oopGain < -1e-9 || ipGain < -1e-9) {
    throw new RangeError(
      `ICM best-response invariant violated: oopGain=${oopGain}, ipGain=${ipGain}`,
    );
  }
  const nashConvPrize = oopGain + ipGain;

  const rootNode = nodes[0]!;
  const rootAvg = avgByNode.get(0)!;
  const rootActions = !rootNode.terminal
    ? rootNode.actions.map((act, a) => {
        let num = 0;
        let den = 0;
        for (let i = 0; i < R; i += 1) {
          num += combos.oopPrior[i]! * rootAvg[a * R + i]!;
          den += combos.oopPrior[i]!;
        }
        return { label: act.label, frequency: den > 0 ? num / den : 0 };
      })
    : [];

  return {
    oopEvPrize,
    ipEvPrize,
    oopBestResponsePrize,
    ipBestResponsePrize,
    nashConvPrize,
    nashConvPctPrizePool: (nashConvPrize / prizePool) * 100,
    allInSwingPrize,
    nashConvPctAllInSwing: (nashConvPrize / allInSwingPrize) * 100,
    rootActions,
    iterations: params.iterations,
  };
}
