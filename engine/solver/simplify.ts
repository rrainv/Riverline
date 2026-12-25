import { createRiverSolverSession } from './river-subgame';
import type { DcfrParams, RiverSubgameSpec } from './types';

const SIMPLIFY_DCFR: DcfrParams = { alpha: 1.5, beta: 0, gamma: 2, iterations: 200 };

export interface SingleSizeOptionResult {
  readonly betSizePctPot: number;
  readonly heroEvBb: number;
  readonly evLossBb: number;
  readonly evLossPctPot: number;
  readonly exploitabilityPctPot: number;
}

export interface SingleSizeSimplificationReport {
  readonly heroSide: 'oop' | 'ip';
  readonly baselineEvBb: number;
  readonly bestSingleSizePctPot: number;
  readonly options: readonly SingleSizeOptionResult[];
}

/**
 * Evaluates simplifying a multi-size river bet menu down to a single bet size (plus all-in).
 * Solves each candidate 1-size subgame cleanly and reports the exact EV cost in bb and % of pot
 * compared to the full multi-size equilibrium (`baselineEvBb`). Pure engine math, zero UI state.
 */
export function evaluateSingleSizeSimplification(
  spec: RiverSubgameSpec,
  heroSide: 'oop' | 'ip',
  baselineEvBb: number,
  candidateBetPcts: readonly number[] = [0.33, 0.5, 0.75, 1.25],
  params: Partial<DcfrParams> = { iterations: 200 },
): SingleSizeSimplificationReport {
  const iterations = Math.max(20, params.iterations ?? 200);
  const options: SingleSizeOptionResult[] = [];

  for (const betSizePctPot of candidateBetPcts) {
    const simplifiedSpec: RiverSubgameSpec = {
      ...spec,
      spotId: `${spec.spotId}-simplify-${Math.round(betSizePctPot * 100)}`,
      betMenu: {
        ...spec.betMenu,
        betPcts: [betSizePctPot],
      },
    };
    const session = createRiverSolverSession(simplifiedSpec, { ...SIMPLIFY_DCFR, ...params, iterations });
    session.stepIterations(iterations);
    const br = session.computeExploitability();
    const heroEvBb = heroSide === 'oop' ? br.oopEvBb : br.ipEvBb;
    const evLossBb = Math.max(0, baselineEvBb - heroEvBb);
    const evLossPctPot = spec.potBb > 0 ? (evLossBb / spec.potBb) * 100 : 0;
    options.push({
      betSizePctPot,
      heroEvBb,
      evLossBb,
      evLossPctPot,
      exploitabilityPctPot: br.exploitabilityPctPot,
    });
  }

  options.sort((a, b) => a.evLossBb - b.evLossBb);
  return {
    heroSide,
    baselineEvBb,
    bestSingleSizePctPot: options[0]?.betSizePctPot ?? candidateBetPcts[0] ?? 75,
    options,
  };
}
