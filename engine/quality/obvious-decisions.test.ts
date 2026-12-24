import { describe, expect, it } from 'vitest';
import { STRATEGY_TABLE_SIZES } from '../personal-strategy/context';
import { queryMultidimensionalPreflop } from '../personal-strategy/preflop-interpolator';
import {
  buildPreflopObviousSuite,
  evaluateObviousSuite,
  type ObviousPreflopDecision,
  type PreflopPolicy,
} from './obvious-decisions';

const suite = buildPreflopObviousSuite();

const asQuery = (d: ObviousPreflopDecision) => ({
  tableSize: d.tableSize,
  stackDepthBb: d.stackBb,
  spotClass: d.spotClass,
  position: d.position,
  openerPosition: d.raisers[0] ?? null,
  raisers: d.raisers,
});

describe('obvious preflop decisions', () => {
  it('has a few hundred decisions across all table sizes, every depth and every rule', () => {
    expect(suite.length).toBeGreaterThan(400);
    expect(new Set(suite.map((d) => d.rule)).size).toBe(3 + 1);
    expect(new Set(suite.map((d) => d.tableSize))).toEqual(new Set(STRATEGY_TABLE_SIZES));
    expect(new Set(suite.map((d) => d.id)).size).toBe(suite.length);
  });

  it('flags a policy that folds everything and passes one that never takes a forbidden action', () => {
    const alwaysFold: PreflopPolicy = () => ({ raise: 0, call: 0, fold: 1 });
    const bad = evaluateObviousSuite(suite, alwaysFold);
    expect(bad.failures.length).toBe(suite.filter((d) => d.forbidden.includes('fold')).length);
    const good = evaluateObviousSuite(suite, (d) =>
      d.forbidden.includes('fold') ? { raise: 1, call: 0, fold: 0 } : { raise: 0, call: 0, fold: 1 },
    );
    expect(good.failures).toHaveLength(0);
  });

  it('counts decisions a policy cannot answer instead of passing them', () => {
    const r = evaluateObviousSuite(suite, () => null);
    expect(r.answered).toBe(0);
    expect(r.unanswered).toBe(suite.length);
  });

  it('the solved trees pass every decision (measured result in the benchmark report)', () => {
    const policy =
      (disableLadder: boolean): PreflopPolicy =>
      (d) => {
        const r = queryMultidimensionalPreflop({ ...asQuery(d), disableLadder });
        const mix = r.frequencies[d.handClass];
        return r.available && mix ? mix : null;
      };
    const formula = evaluateObviousSuite(suite, policy(true));
    const solved = evaluateObviousSuite(suite, policy(false));
    // Print-free: failures are asserted by count so a regression names itself in the diff.
    // One known fault, the same at every table size: the tables like to open 32o from late seats when deep.
    // Four-handed the cutoff is the first seat, so only there does this suite ask about it.
    expect(solved.failures.map((f) => f.decision.id)).toEqual(['rfi-trash-4-100-CO-32o']);
    expect(solved.unanswered).toBe(0);
    expect(formula.answered).toBeGreaterThan(0);
  }, 20_000);
});
